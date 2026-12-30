//! The built-in browser (FR-CH-1, FR-PR-3), after T3 Code's: a headless
//! Chromium that agents and the person share.
//!
//! This only runs it and carries things. The window owns the tabs and knows
//! how to act in them, the way it owns the chats: see `src/lib/browser`.
mod connection;
mod frames;
pub mod import;
mod install;
pub mod popout;
mod recording;

use crate::agents::sessions;
use base64::{Engine, engine::general_purpose::STANDARD};
use connection::{Connection, lock};
use recording::Encoder;
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager, State, ipc::Channel};

/// Longest one command may take. The window gives up on most far sooner.
const PATIENCE: Duration = Duration::from_secs(90);
/// How the small window is known among those who show a tab.
const POPOUT_VIEWER: &str = "popout";

#[derive(Default)]
pub struct BrowserState {
    running: Mutex<Option<Arc<Connection>>>,
    /// Held while it starts, so two starts can't download it twice.
    starting: Arc<Mutex<()>>,
}

impl BrowserState {
    fn get(&self) -> Result<Arc<Connection>, String> {
        lock(&self.running)
            .clone()
            .ok_or_else(|| "The browser isn't running.".into())
    }

    fn leave(&self, viewer: &str) {
        if let Ok(browser) = self.get() {
            browser.frames.leave(viewer);
        }
    }

    /// Lets go of a browser that ended by itself, or its process would stay in
    /// the system's list until the next start.
    fn forget_ended(&self) {
        // After a start in progress, which may be of the one that ended.
        let _turn = lock(&self.starting);
        let ended = lock(&self.running).take_if(|browser| browser.has_ended());
        drop(ended);
    }

    /// Ends the browser, giving it a moment to save its sign-ins.
    fn stop(&self) {
        let running = lock(&self.running).take();
        if let Some(browser) = running {
            browser.quit();
        }
    }
}

pub fn shutdown(app: &AppHandle) {
    app.state::<BrowserState>().stop();
}

/// Starts the browser, downloading it the first time, in place of the one that
/// runs. `events` hears what happens in it, `rcode.installing` while it's
/// downloaded and `rcode.closed` when it ends.
#[tauri::command]
pub async fn start_browser(
    app: AppHandle,
    state: State<'_, BrowserState>,
    events: Channel<Value>,
) -> Result<(), String> {
    let starting = Arc::clone(&state.starting);
    tauri::async_runtime::spawn_blocking(move || {
        let _turn = lock(&starting);
        let data = app
            .path()
            .app_data_dir()
            .map_err(|error| error.to_string())?
            .join("browser");
        let state = app.state::<BrowserState>();
        state.stop();
        let program = install::ensure(&data.join("chrome"), |received, total| {
            let params = json!({ "received": received, "total": total });
            let _ = events.send(json!({ "method": "rcode.installing", "params": params }));
        })?;
        let handle = app.clone();
        let browser = Connection::open(&program, &data.join("profile"), move |event| {
            if let Some(event) = event {
                let _ = events.send(event);
                return;
            }
            let _ = events.send(json!({ "method": "rcode.closed" }));
            // On a thread of its own, since whoever starts waits for this one.
            let app = handle.clone();
            std::thread::spawn(move || app.state::<BrowserState>().forget_ended());
        })?;
        *lock(&state.running) = Some(Arc::new(browser));
        Ok(())
    })
    .await
    .map_err(|_| "The browser couldn't start.".to_owned())?
}

/// Sends a command of the DevTools protocol, to a tab when there is a session.
#[tauri::command]
pub async fn browser_call(
    state: State<'_, BrowserState>,
    session: Option<String>,
    method: String,
    params: Value,
) -> Result<Value, String> {
    let browser = state.get()?;
    if let (Some(session), "Page.captureScreenshot") = (&session, method.as_str()) {
        return browser.frames.capture(session, params).await;
    }
    browser
        .call(session.as_deref(), &method, params, PATIENCE)
        .await
}

/// Sends the pictures of a tab to `frames` until the viewer leaves. Each comes
/// after the viewer said it drew the one before.
#[tauri::command]
pub fn watch_browser(
    state: State<'_, BrowserState>,
    session: String,
    viewer: String,
    frames: frames::Picture,
) -> Result<(), String> {
    state.get()?.frames.watch(&session, viewer, frames);
    Ok(())
}

#[tauri::command]
pub fn drew_browser_frame(state: State<'_, BrowserState>, viewer: String) {
    if let Ok(browser) = state.get() {
        browser.frames.drawn(&viewer);
    }
}

#[tauri::command]
pub fn leave_browser(state: State<'_, BrowserState>, viewer: String) {
    state.leave(&viewer);
}

#[tauri::command]
pub async fn start_browser_recording(
    state: State<'_, BrowserState>,
    session: String,
) -> Result<Encoder, String> {
    recording::start(&state.get()?, &session).await
}

#[derive(Serialize)]
pub struct RecordingFile {
    path: String,
    bytes: usize,
}

/// Ends a recording and returns where its video is, among the chat's files.
#[tauri::command]
pub async fn stop_browser_recording(
    app: AppHandle,
    state: State<'_, BrowserState>,
    chat_id: String,
    session: String,
    encoder_session: String,
    encoder_target: String,
) -> Result<RecordingFile, String> {
    let encoder = Encoder {
        session: encoder_session,
        target: encoder_target,
    };
    let video = recording::stop(&state.get()?, &session, &encoder)
        .await?
        .ok_or("Nothing was recorded.")?;
    let name = format!("browser-recording.{}", video.extension);
    let path = sessions::save_chat_file(&crate::app::of(&app), &chat_id, &name, &video.bytes)?;
    Ok(RecordingFile {
        path: as_text(path),
        bytes: video.bytes.len(),
    })
}

/// Saves a picture of a page among the chat's files and returns where it is.
#[tauri::command]
pub async fn save_browser_picture(
    app: AppHandle,
    chat_id: String,
    data: String,
) -> Result<String, String> {
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| "The picture couldn't be read.")?;
    sessions::save_chat_file(&crate::app::of(&app), &chat_id, "browser-screenshot.png", &bytes).map(as_text)
}

/// Checks the files an agent wants to upload. They must be in the folders its
/// chat works in, or among the files of the chat itself.
#[tauri::command]
pub async fn browser_upload_files(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    other_folders: Vec<String>,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    sessions::chat_files(&crate::app::of(&app), &chat_id, folder, &other_folders, &paths)
        .map(|files| files.into_iter().map(as_text).collect())
}

/// Where the chat's copies of files the person chose for a page are.
#[tauri::command]
pub async fn browser_chat_files(
    app: AppHandle,
    chat_id: String,
    names: Vec<String>,
) -> Result<Vec<String>, String> {
    names
        .iter()
        .map(|name| sessions::attachment_path(&crate::app::of(&app), &chat_id, name).map(as_text))
        .collect()
}

fn as_text(path: PathBuf) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use tauri::ipc::InvokeResponseBody;

    /// Set `RCODE_BROWSER` to a headless shell, or it downloads one.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "runs the real browser"]
    async fn live_browser_shows_and_records_a_page() {
        let folder = tempfile::tempdir().unwrap();
        let program = std::env::var_os("RCODE_BROWSER").map(PathBuf::from);
        let program = program.unwrap_or_else(|| {
            let root = folder.path().join("chrome");
            std::thread::spawn(move || install::ensure(&root, |_, _| {}).unwrap())
                .join()
                .unwrap()
        });
        let (closed, has_closed) = mpsc::channel();
        let browser = Connection::open(&program, &folder.path().join("profile"), move |event| {
            if event.is_none() {
                let _ = closed.send(());
            }
        })
        .unwrap();
        let browser = Arc::new(browser);
        let call = |session: Option<String>, method: &'static str, params: Value| {
            let browser = Arc::clone(&browser);
            async move {
                browser
                    .call(session.as_deref(), method, params, PATIENCE)
                    .await
                    .unwrap()
            }
        };
        let page = "data:text/html,<h1></h1><script>let i=0;\
            setInterval(()=>document.querySelector('h1').textContent=i++,30)</script>";
        let made = call(None, "Target.createTarget", json!({ "url": page })).await;
        let attach = json!({ "targetId": made["targetId"], "flatten": true });
        let attached = call(None, "Target.attachToTarget", attach).await;
        let session = attached["sessionId"].as_str().unwrap().to_owned();
        call(Some(session.clone()), "Page.enable", json!({})).await;

        let (sent, got) = mpsc::channel();
        let channel = Channel::new(move |body| {
            if let InvokeResponseBody::Raw(bytes) = body {
                let _ = sent.send(bytes);
            }
            Ok(())
        });
        browser.frames.watch(&session, "a".into(), channel);
        for _ in 0..5 {
            let frame = got.recv_timeout(Duration::from_secs(10)).unwrap();
            assert_eq!(frame[..2], [0xff, 0xd8], "a JPEG");
            browser.frames.drawn("a");
        }
        let encoder = recording::start(&browser, &session).await.unwrap();
        tokio::time::sleep(Duration::from_secs(2)).await;
        let video = recording::stop(&browser, &session, &encoder)
            .await
            .unwrap()
            .unwrap();
        assert!(video.bytes.len() > 1000);
        if let Some(target) = std::env::var_os("RCODE_VIDEO") {
            std::fs::write(
                PathBuf::from(target).with_extension(video.extension),
                &video.bytes,
            )
            .unwrap();
        }

        // A page that went still gets its last pictures, and then no more.
        let stop = "for(let i=0;i<999;i++)clearInterval(i);document.body.innerHTML='';\
            document.body.style.background='lime'";
        let params = json!({ "expression": stop });
        call(Some(session.clone()), "Runtime.evaluate", params).await;
        let mut frames = 0;
        while got.recv_timeout(Duration::from_secs(1)).is_ok() {
            frames += 1;
            assert!(frames < 50, "a still page stops sending pictures");
            browser.frames.drawn("a");
        }

        // Pictures asked for at once don't break it for the clicks after them.
        let listen = json!({ "expression": "document.onclick=()=>window.clicked=1;\
            document.body.innerHTML='<a target=_blank href=about:blank>x</a>'" });
        call(Some(session.clone()), "Runtime.evaluate", listen).await;
        let take = || browser.frames.capture(&session, json!({ "format": "png" }));
        let (one, two, three) = tokio::join!(take(), take(), take());
        assert!(one.is_ok() && two.is_ok() && three.is_ok());
        let turn = browser.frames.turn(&session);
        let held = turn.lock().await;
        let waiting = tokio::time::timeout(Duration::from_secs(1), take()).await;
        assert!(waiting.is_err(), "a picture waits for the one before it");
        drop(held);
        for kind in ["mousePressed", "mouseReleased"] {
            let click =
                json!({ "type": kind, "x": 12, "y": 14, "button": "left", "clickCount": 1 });
            call(Some(session.clone()), "Input.dispatchMouseEvent", click).await;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        let targets = call(None, "Target.getTargets", json!({})).await;
        let opened = targets["targetInfos"].as_array().unwrap();
        assert!(
            opened
                .iter()
                .any(|target| target["openerId"] == made["targetId"]),
            "the link opened a page"
        );
        assert!(!browser.has_ended());
        browser.quit();
        assert!(browser.has_ended());
        has_closed.recv_timeout(Duration::from_secs(5)).unwrap();
    }
}
