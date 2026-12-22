//! Live conversations with the agent CLIs (FR-AG-2, FR-CH-1).
mod acp;
mod adapter;
mod claude;
mod codex;
mod diff;
mod event;
mod host;
pub mod snapshot;
mod text;
mod undo;

use super::{ProviderId, environment, locate::locate};
use crate::cli::environment::Environment;
use base64::Engine;
use event::{Answer, Attachment, Event, Settings, Turn};
use host::{Input, Launch};
use snapshot::Snapshots;
use std::{
    collections::HashMap,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, atomic::AtomicBool, mpsc},
};
use tauri::{AppHandle, Manager, State, ipc};

/// Past this, an image goes to the agent as a file instead of in the message.
const MAX_IMAGE_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Default)]
pub struct SessionState(Mutex<HashMap<String, mpsc::Sender<Input>>>);

impl SessionState {
    fn send(&self, chat: &str, input: Input) -> Result<(), String> {
        let sessions = self.0.lock().unwrap();
        sessions
            .get(chat)
            .and_then(|session| session.send(input).ok())
            .ok_or_else(|| "This chat isn't connected to its agent.".to_owned())
    }

    fn stop(&self, chat: &str) {
        if let Some(session) = self.0.lock().unwrap().remove(chat) {
            let _ = session.send(Input::Stop);
        }
    }

    /// A session holds its own sender, so dropping ours wouldn't end it.
    fn insert(&self, chat: String, session: mpsc::Sender<Input>) {
        if let Some(replaced) = self.0.lock().unwrap().insert(chat, session) {
            let _ = replaced.send(Input::Stop);
        }
    }

    fn stop_all(&self) {
        for (_, session) in self.0.lock().unwrap().drain() {
            let _ = session.send(Input::Stop);
        }
    }
}

/// Connects a chat to an agent, replacing the agent it had. The process starts
/// in the background, and any failure is reported with the first message.
#[tauri::command]
pub async fn open_session(
    app: AppHandle,
    state: State<'_, SessionState>,
    chat_id: String,
    provider: ProviderId,
    folder: Option<String>,
    settings: Settings,
    events: ipc::Channel<Vec<Event>>,
) -> Result<(), String> {
    let uploads = chat_dir(&app, "attachments", &chat_id)?;
    let cwd = work_folder(&app, folder, &chat_id)?;
    let snapshots = Snapshots::new(cwd.clone());
    let launch: Launch = Box::new(move |settings, resume| {
        prepare(
            provider,
            &cwd,
            &uploads,
            settings,
            resume,
            &environment::get(false),
        )
    });
    let sink = Box::new(move |batch| {
        let _ = events.send(batch);
    });
    state.stop(&chat_id);
    let session = host::start(launch, settings, None, Some(snapshots), sink);
    state.insert(chat_id, session);
    Ok(())
}

#[tauri::command]
pub async fn send_turn(
    app: AppHandle,
    state: State<'_, SessionState>,
    chat_id: String,
    text: String,
    attachments: Vec<String>,
    settings: Settings,
) -> Result<(), String> {
    let uploads = chat_dir(&app, "attachments", &chat_id)?;
    let attachments = attachments
        .iter()
        .map(|name| attachment(&uploads, name))
        .collect::<Result<_, _>>()?;
    let turn = Turn {
        text,
        attachments,
        settings,
    };
    state.send(&chat_id, Input::Turn(turn))
}

#[tauri::command]
pub fn interrupt_turn(state: State<'_, SessionState>, chat_id: String) -> Result<(), String> {
    state.send(&chat_id, Input::Interrupt)
}

#[tauri::command]
pub fn answer_request(
    state: State<'_, SessionState>,
    chat_id: String,
    request_id: String,
    answer: Answer,
) -> Result<(), String> {
    let input = Input::Respond {
        id: request_id,
        answer,
    };
    state.send(&chat_id, input)
}

#[tauri::command]
pub fn close_session(state: State<'_, SessionState>, chat_id: String) {
    state.stop(&chat_id);
}

/// Ends the sessions of a page that is gone, such as after a reload.
#[tauri::command]
pub fn close_all_sessions(state: State<'_, SessionState>) {
    state.stop_all();
}

/// Saves a file sent with a message and returns the name to send it by. The
/// body is the file itself, and the headers say which chat and what name.
#[tauri::command]
pub async fn save_attachment(app: AppHandle, request: ipc::Request<'_>) -> Result<String, String> {
    let header = |name: &str| {
        let value = request.headers().get(name)?.to_str().ok()?;
        percent_decode(value)
    };
    let (Some(chat), Some(name)) = (header("chat-id"), header("file-name")) else {
        return Err("The file has no name.".into());
    };
    let ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("The file couldn't be read.".into());
    };
    let folder = chat_dir(&app, "attachments", &chat)?;
    save_new(&folder, &name, bytes).map_err(|error| format!("The file couldn't be saved. {error}"))
}

fn percent_decode(value: &str) -> Option<String> {
    let mut bytes = Vec::new();
    let mut rest = value.bytes();
    while let Some(byte) = rest.next() {
        bytes.push(if byte == b'%' {
            let digits = [rest.next()?, rest.next()?];
            u8::from_str_radix(std::str::from_utf8(&digits).ok()?, 16).ok()?
        } else {
            byte
        });
    }
    String::from_utf8(bytes).ok()
}

/// Saves a file under a name no other file of the chat has, without any folder
/// in it. The files of a message are saved at the same time and pasted images
/// share one name, so the name is claimed by creating it.
fn save_new(folder: &Path, name: &str, bytes: &[u8]) -> io::Result<String> {
    let name: String = name
        .chars()
        .map(|ch| {
            // What no system's file names can have. Windows refuses the most.
            if matches!(ch, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*') || ch.is_control()
            {
                '-'
            } else {
                ch
            }
        })
        .collect();
    let name = name.trim_start_matches('.');
    let name = if name.is_empty() { "file" } else { name };
    let mut index = 1;
    loop {
        let name = if index == 1 {
            name.to_owned()
        } else {
            format!("{index}-{name}")
        };
        match fs::File::create_new(folder.join(&name)) {
            Ok(mut file) => return file.write_all(bytes).map(|()| name),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => index += 1,
            Err(error) => return Err(error),
        }
    }
}

fn attachment(uploads: &Path, name: &str) -> Result<Attachment, String> {
    let path = uploads.join(name);
    // Only files saved for this chat, never a path from the webview.
    if Path::new(name).components().count() != 1 || !path.is_file() {
        return Err(format!("{name} is no longer available."));
    }
    let extension = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase());
    let mime = match extension.as_deref() {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("webp") => Some("image/webp"),
        _ => None,
    };
    let small = path
        .metadata()
        .is_ok_and(|data| data.len() <= MAX_IMAGE_BYTES);
    let image = mime.filter(|_| small).and_then(|mime| {
        let data = base64::engine::general_purpose::STANDARD.encode(fs::read(&path).ok()?);
        Some((mime.to_owned(), data))
    });
    Ok(Attachment {
        path: path.to_string_lossy().into_owned(),
        image,
    })
}

/// Takes back the edits of a reply, all or none. A file that has changed since
/// stays as it is, and the reason is returned.
#[tauri::command]
pub async fn undo_changes(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    diffs: Vec<diff::FileDiff>,
) -> Result<(), String> {
    let folder = work_folder(&app, folder, &chat_id)?;
    tauri::async_runtime::spawn_blocking(move || undo::undo(&folder, &diffs))
        .await
        .map_err(|_| "The changes couldn't be undone. Try again.".to_owned())?
}

/// Shows a file an agent mentions in the system's file manager. It isn't
/// opened, since opening a script would run it.
#[tauri::command]
pub async fn show_file(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    path: String,
) -> Result<(), String> {
    let path = inside(&work_folder(&app, folder, &chat_id)?, &path)?;
    tauri_plugin_opener::reveal_item_in_dir(path)
        .map_err(|error| format!("The file couldn't be shown. {error}"))
}

fn inside(folder: &Path, path: &str) -> Result<PathBuf, String> {
    let name = Path::new(path)
        .file_name()
        .map_or(path.into(), std::ffi::OsStr::to_string_lossy);
    let found = folder
        .join(path)
        .canonicalize()
        .map_err(|_| format!("{name} isn't there anymore."))?;
    let folder = folder.canonicalize().map_err(|error| error.to_string())?;
    if found.starts_with(folder) {
        Ok(found)
    } else {
        Err(format!("{name} is outside the chat's folder."))
    }
}

/// Where a chat's agent works. One without a project still needs somewhere
/// (FR-CH-1).
fn work_folder(app: &AppHandle, folder: Option<String>, chat: &str) -> Result<PathBuf, String> {
    match folder {
        Some(folder) => existing_folder(&folder),
        None => chat_dir(app, "chats", chat),
    }
}

fn chat_dir(app: &AppHandle, kind: &str, chat: &str) -> Result<PathBuf, String> {
    let valid = |ch: char| ch.is_ascii_alphanumeric() || ch == '-';
    if chat.is_empty() || !chat.chars().all(valid) {
        return Err("This chat can't be opened.".into());
    }
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(kind)
        .join(chat);
    fs::create_dir_all(&folder)
        .map_err(|error| format!("The chat's folder couldn't be created. {error}"))?;
    Ok(folder)
}

fn existing_folder(folder: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(folder);
    if path.is_absolute() && path.is_dir() {
        Ok(path)
    } else {
        Err(format!("{folder} doesn't exist anymore."))
    }
}

fn prepare(
    provider: ProviderId,
    cwd: &Path,
    uploads: &Path,
    settings: &Settings,
    resume: Option<String>,
    env: &Environment,
) -> Result<(Command, Box<dyn adapter::Adapter>), String> {
    let cli = locate(provider, env, &AtomicBool::new(false))
        .ok_or("Its CLI isn't installed. Install it from Settings, then try again.")?;
    let folder = cwd.to_string_lossy().into_owned();
    let mut command = env.command(&cli.path);
    command.current_dir(cwd);
    let adapter: Box<dyn adapter::Adapter> = match provider {
        ProviderId::Openai => {
            command.args(cli.handshake(provider));
            Box::new(codex::Codex::new(folder, resume))
        }
        ProviderId::Claude => {
            command.args(claude::arguments(settings, resume.as_deref()));
            // Lets it open what was attached without asking.
            command.arg("--add-dir").arg(uploads);
            Box::new(claude::Claude::new(settings.clone(), resume))
        }
        ProviderId::Grok | ProviderId::Antigravity | ProviderId::Gemini => {
            command.args(acp::arguments(
                cli.flavor,
                cli.handshake(provider),
                settings,
            ));
            Box::new(acp::Acp::new(
                provider,
                cli.flavor,
                folder,
                settings.clone(),
                resume,
            ))
        }
    };
    Ok((command, adapter))
}

#[cfg(test)]
mod tests;
