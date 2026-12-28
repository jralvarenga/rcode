//! Private, local Graphify maps built from the committed history snapshot.
use crate::app::{AppHandle, State};
use crate::cli::{environment, process};
use serde::Serialize;
use serde_json::Value;
use std::{
    fs,
    path::PathBuf,
    sync::{Mutex, atomic::AtomicBool},
    thread,
    time::Duration,
};

#[derive(Default)]
pub struct ContextMaps(Mutex<Work>);

#[derive(Default)]
struct Work {
    running: bool,
    dirty: bool,
    error: Option<String>,
}

/// Whether a map is being built, or is about to be.
pub fn is_running(app: &AppHandle) -> bool {
    app.state::<ContextMaps>().0.lock().unwrap().running
}

/// Coalesce saves, and rerun after a save that landed during a build.
pub fn schedule(app: &AppHandle) {
    let state = app.state::<ContextMaps>();
    let mut work = state.0.lock().unwrap();
    work.dirty = true;
    if work.running {
        return;
    }
    work.running = true;
    let app = app.clone();
    thread::spawn(move || {
        let state = app.state::<ContextMaps>();
        loop {
            thread::sleep(Duration::from_secs(2));
            state.0.lock().unwrap().dirty = false;
            let result = build(&app);
            let mut work = state.0.lock().unwrap();
            let more = matches!(result, Ok(true));
            work.error = result.err();
            if !work.dirty && !more {
                work.running = false;
                return;
            }
        }
    });
}

fn directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|error| error.to_string())
}

fn build(app: &AppHandle) -> Result<bool, String> {
    let directory = directory(app)?;
    let name = if cfg!(windows) {
        "rcode-graphify.exe"
    } else {
        "rcode-graphify"
    };
    let resource = PathBuf::from("graphify").join(name);
    let packaged = app.path().resources.join(&resource);
    let executable = if cfg!(debug_assertions) && !packaged.is_file() {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(resource)
    } else {
        packaged
    };
    if !executable.is_file() {
        return Err("The bundled Graphify executable is missing.".into());
    }
    let mut command = environment::get(false).command(&executable);
    command
        .current_dir(&directory)
        .arg(&directory)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GRAPHIFY_BACKEND", "none")
        .env("GRAPHIFY_QUERY_LOG_DISABLE", "1");
    let result = process::run(
        command,
        Duration::from_secs(600),
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    );
    match result.and_then(|result| result.status?.code()) {
        Some(0) => Ok(false),
        Some(2) => Ok(true),
        _ => Err("Graphify could not finish refreshing the context maps.".into()),
    }
}

#[derive(Serialize)]
pub struct ContextIndex {
    maps: Vec<Value>,
    running: bool,
    error: Option<String>,
}

fn read_index(app: &AppHandle) -> Result<Vec<Value>, String> {
    match fs::read(directory(app)?.join("context/index.json")) {
        Ok(data) => serde_json::from_slice(&data).map_err(|error| error.to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn context_index(
    app: AppHandle,
    state: State<'_, ContextMaps>,
) -> Result<ContextIndex, String> {
    let maps = read_index(&app)?;
    let work = state.0.lock().unwrap();
    Ok(ContextIndex {
        maps,
        running: work.running,
        error: work.error.clone(),
    })
}

/// Deletes every map and builds them again, unless a build is running.
pub fn clear(app: &AppHandle, folder: &std::path::Path) -> Result<(), String> {
    {
        let state = app.state::<ContextMaps>();
        let work = state.0.lock().unwrap();
        if work.running {
            return Err("Context maps are being built. Try again in a moment.".into());
        }
        // Held until the folder is gone, so no build starts meanwhile.
        crate::storage::remove(folder)?;
    }
    crate::history::ensure_open(app)?;
    schedule(app);
    Ok(())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn refresh_context(app: AppHandle) -> Result<(), String> {
    // A refresh from Docs can be the first command from the window.
    crate::history::ensure_open(&app)?;
    schedule(&app);
    Ok(())
}

fn map_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    if id.len() != 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Unknown context map.".into());
    }
    Ok(directory(app)?.join("context").join(id).join("CONTEXT.md"))
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn context_for_folder(app: AppHandle, folder: String) -> Result<Option<String>, String> {
    for map in read_index(&app)? {
        let contains = map["folders"].as_array().is_some_and(|folders| {
            folders
                .iter()
                .any(|value| value.as_str() == Some(folder.as_str()))
        });
        if contains
            && map.get("error").is_none()
            && let Some(id) = map["id"].as_str()
        {
            let path = map_path(&app, id)?;
            return Ok(path.is_file().then(|| path.to_string_lossy().into_owned()));
        }
    }
    Ok(None)
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub fn reveal_context(app: AppHandle, id: String) -> Result<(), String> {
    let path = known_map_path(&app, &id)?;
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|error| error.to_string())
}

#[derive(serde::Deserialize, Serialize)]
pub struct GraphNode {
    id: String,
    label: Option<String>,
    community: Option<i64>,
    community_name: Option<String>,
    kind: Option<String>,
    summary: Option<String>,
}

#[derive(serde::Deserialize, Serialize)]
pub struct GraphLink {
    source: String,
    target: String,
    relation: Option<String>,
    confidence: Option<String>,
}

#[derive(serde::Deserialize, Serialize)]
pub struct ContextGraph {
    nodes: Vec<GraphNode>,
    links: Vec<GraphLink>,
}

fn known_map_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let path = map_path(app, id)?;
    if read_index(app)?
        .iter()
        .any(|map| map["id"].as_str() == Some(id))
    {
        Ok(path)
    } else {
        Err("Unknown context map.".into())
    }
}

fn read_map_file(path: &std::path::Path, limit: u64) -> Result<String, String> {
    use std::io::Read;
    let file = fs::File::open(path).map_err(|_| "This context file is unavailable.")?;
    let mut text = String::new();
    file.take(limit + 1)
        .read_to_string(&mut text)
        .map_err(|_| "Could not read this context file.")?;
    if text.len() as u64 > limit {
        return Err("This context file is too large to display. Open it from Show files.".into());
    }
    Ok(text)
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn context_graph(app: AppHandle, id: String) -> Result<ContextGraph, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        let path = known_map_path(&app, &id)?.with_file_name("graph.json");
        let text = read_map_file(&path, 48 * 1024 * 1024)?;
        serde_json::from_str(&text).map_err(|_| "Could not read the Graphify graph.".into())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn context_note(app: AppHandle, id: String, node_id: String) -> Result<String, String> {
    if node_id.len() != 64 || !node_id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Unknown context note.".into());
    }
    crate::app::async_runtime::spawn_blocking(move || {
        let path = known_map_path(&app, &id)?
            .with_file_name("notes")
            .join(format!("{node_id}.md"));
        read_map_file(&path, 64 * 1024)
    })
    .await
    .map_err(|error| error.to_string())?
}
