//! The built-in browser (FR-CH-1, FR-PR-3), after T3 Code's: a headless
//! Chromium that agents and the person share.
//!
//! This only runs it and carries things. The window owns the tabs and knows
//! how to act in them, the way it owns the chats: see `src/lib/browser`.
mod connection;
mod frames;
#[cfg(feature = "desktop")]
pub mod import;
mod install;
#[cfg(feature = "desktop")]
pub mod popout;
mod recording;

use crate::{
    agents::sessions,
    app::{AppHandle, State, async_runtime},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use connection::{Connection, lock};
use recording::Encoder;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

/// Longest one command may take. The window gives up on most far sooner.
const PATIENCE: Duration = Duration::from_secs(90);

#[derive(Default)]
pub struct BrowserState {
    running: Mutex<Option<Arc<Connection>>>,
    tabs: Mutex<HashMap<String, Binding>>,
    /// Recordings going on, by the session of the page they record.
    recordings: Mutex<HashMap<String, Encoder>>,
    /// Held while it starts, so two starts can't download it twice.
    starting: Mutex<()>,
}

impl BrowserState {
    fn get(&self) -> Result<Arc<Connection>, String> {
        lock(&self.running)
            .clone()
            .ok_or_else(|| "The browser isn't running.".into())
    }

    pub fn leave(&self, viewer: &str) {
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
        if ended.is_some() {
            lock(&self.tabs).clear();
            lock(&self.recordings).clear();
        }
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

#[derive(Clone, Deserialize, Serialize)]
pub struct Binding {
    target: String,
    session: String,
    /// The JavaScript dialog open in it, so the next page can show it. Only
    /// the browser's own events set it.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    dialog: Option<Value>,
}

/// Keeps each bound session's open dialog from the events that say so.
fn follow_dialogs(tabs: &mut HashMap<String, Binding>, event: &Value) {
    let Some(session) = event["sessionId"].as_str() else {
        return;
    };
    let dialog = match event["method"].as_str() {
        Some("Page.javascriptDialogOpening") => {
            let params = &event["params"];
            Some(json!({
                "type": params["type"],
                "message": params["message"],
                "defaultPrompt": params["defaultPrompt"],
            }))
        }
        Some("Page.javascriptDialogClosed") => None,
        _ => return,
    };
    for binding in tabs
        .values_mut()
        .filter(|binding| binding.session == session)
    {
        binding.dialog.clone_from(&dialog);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveBrowser {
    tabs: HashMap<String, Binding>,
    is_mac: bool,
}

pub fn shutdown(app: &AppHandle) {
    app.state::<BrowserState>().stop();
}

/// Starts the browser once in the host, returning tabs that are still alive
/// from the previous window or engine.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn start_browser(app: AppHandle) -> Result<LiveBrowser, String> {
    let live = start(app.clone(), None).await?;
    end_left_recordings(&app).await;
    Ok(live)
}

/// Closes the hidden pages of recordings a page that went without stopping
/// them left, since a page that starts the browser has none of its own yet.
async fn end_left_recordings(app: &AppHandle) {
    let state = app.state::<BrowserState>();
    let left = std::mem::take(&mut *lock(&state.recordings));
    let Ok(browser) = state.get() else { return };
    for (session, encoder) in left {
        browser.frames.record(&session, None);
        recording::close(&browser, &encoder).await;
    }
}

pub(crate) async fn start(app: AppHandle, program: Option<PathBuf>) -> Result<LiveBrowser, String> {
    let path = app.path().app_data_dir()?.join("browser");
    let state = app.state::<BrowserState>();
    let events = app.clone();
    let browser = async_runtime::spawn_blocking(move || {
        let _turn = lock(&state.starting);
        if let Ok(browser) = state.get()
            && !browser.has_ended()
        {
            return Ok(browser);
        }
        state.stop();
        lock(&state.tabs).clear();
        lock(&state.recordings).clear();
        let program = program.map(Ok).unwrap_or_else(|| {
            install::ensure(&path.join("chrome"), |received, total| {
                let params = json!({ "received": received, "total": total });
                let _ = events.emit(
                    "browser-event",
                    json!({ "method": "rcode.installing", "params": params }),
                );
            })
        })?;
        let handle = events;
        let browser = Arc::new(Connection::open(
            &program,
            &path.join("profile"),
            move |event| {
                if let Some(event) = event {
                    follow_dialogs(&mut lock(&handle.state::<BrowserState>().tabs), &event);
                    if event["method"] == "Target.targetDestroyed"
                        && let Some(target) = event["params"]["targetId"].as_str()
                    {
                        let state = handle.state::<BrowserState>();
                        let mut tabs = lock(&state.tabs);
                        tabs.retain(|_, binding| {
                            if binding.target == target {
                                if let Ok(browser) = state.get() {
                                    browser.frames.forget_session(&binding.session);
                                }
                                return false;
                            }
                            true
                        });
                    }
                    let _ = handle.emit("browser-event", event);
                    return;
                }
                let _ = handle.emit("browser-event", json!({ "method": "rcode.closed" }));
                // Whoever starts the browser may still be holding the start lock.
                let app = handle.clone();
                std::thread::spawn(move || app.state::<BrowserState>().forget_ended());
            },
        )?);
        *lock(&state.running) = Some(Arc::clone(&browser));
        Ok::<_, String>(browser)
    })
    .await
    .map_err(|_| "The browser couldn't start.".to_owned())??;
    if browser
        .call(
            None,
            "Browser.getVersion",
            json!({}),
            Duration::from_secs(10),
        )
        .await
        .is_err()
    {
        let state = app.state::<BrowserState>();
        return Err(async_runtime::spawn_blocking(move || {
            let _turn = lock(&state.starting);
            let failed = lock(&state.running).take_if(|current| Arc::ptr_eq(current, &browser));
            if let Some(failed) = failed {
                failed.quit();
            }
            connection::startup_error(&browser.program)
        })
        .await
        .unwrap_or_else(|_| "The browser couldn't start on the host.".into()));
    }
    Ok(LiveBrowser {
        tabs: lock(&app.state::<BrowserState>().tabs).clone(),
        is_mac: cfg!(target_os = "macos"),
    })
}

/// Associates a live target with its rcode tab so the next chat owner can
/// attach to the same document without navigating it again.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn browser_bind_tab(state: State<'_, BrowserState>, id: String, binding: Binding) {
    lock(&state.tabs).insert(id, binding);
}

/// Closes a tab that may still be open from a previous window.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn browser_close_tab(state: State<'_, BrowserState>, id: String) -> Result<(), String> {
    let binding = lock(&state.tabs).get(&id).cloned();
    if let Some(binding) = binding {
        state
            .get()?
            .call(
                None,
                "Target.closeTarget",
                json!({ "targetId": binding.target }),
                PATIENCE,
            )
            .await?;
    }
    Ok(())
}

/// Nothing in rcode needs these, and paired devices reach `browser_call` too.
const READS_COOKIES: [&str; 3] = [
    "Storage.getCookies",
    "Network.getCookies",
    "Network.getAllCookies",
];

/// Sends a command of the DevTools protocol, to a tab when there is a session.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn browser_call(
    state: State<'_, BrowserState>,
    session: Option<String>,
    method: String,
    params: Value,
) -> Result<Value, String> {
    if READS_COOKIES.contains(&method.as_str()) {
        return Err("rcode doesn’t hand out the browser’s cookies.".into());
    }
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
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn watch_browser(
    state: State<'_, BrowserState>,
    session: String,
    viewer: String,
    frames: frames::Picture,
) -> Result<(), String> {
    let browser = state.get()?;
    if !lock(&state.tabs)
        .values()
        .any(|binding| binding.session == session)
    {
        return Err("This browser tab has closed.".into());
    }
    browser.frames.watch(&session, viewer, frames);
    Ok(())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn drew_browser_frame(state: State<'_, BrowserState>, viewer: String) {
    if let Ok(browser) = state.get() {
        browser.frames.drawn(&viewer);
    }
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn leave_browser(state: State<'_, BrowserState>, viewer: String) {
    state.leave(&viewer);
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn start_browser_recording(
    state: State<'_, BrowserState>,
    session: String,
) -> Result<Encoder, String> {
    let encoder = recording::start(&state.get()?, &session).await?;
    lock(&state.recordings).insert(session, encoder.clone());
    Ok(encoder)
}

#[derive(Serialize)]
pub struct RecordingFile {
    path: String,
    bytes: usize,
}

/// Ends a recording and returns where its video is, among the chat's files.
#[cfg_attr(feature = "desktop", tauri::command)]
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
    lock(&state.recordings).retain(|_, going| *going != encoder);
    let video = recording::stop(&state.get()?, &session, &encoder)
        .await?
        .ok_or("Nothing was recorded.")?;
    let name = format!("browser-recording.{}", video.extension);
    let path = sessions::save_chat_file(&app, &chat_id, &name, &video.bytes)?;
    Ok(RecordingFile {
        path: as_text(path),
        bytes: video.bytes.len(),
    })
}

/// Returns a browser image with one pixel per CSS pixel, even in an engine
/// with no canvas of its own.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn browser_thumbnail(
    state: State<'_, BrowserState>,
    session: String,
) -> Result<String, String> {
    let capture = state
        .get()?
        .frames
        .capture(&session, json!({ "format": "jpeg", "quality": 80 }))
        .await?;
    async_runtime::spawn_blocking(move || {
        let bytes = STANDARD
            .decode(
                capture["data"]
                    .as_str()
                    .ok_or("The browser returned no picture.")?,
            )
            .map_err(|_| "The picture couldn't be read.")?;
        let picture = image::load_from_memory_with_format(&bytes, image::ImageFormat::Jpeg)
            .map_err(|_| "The picture couldn't be read.")?;
        let scaled = picture.resize_exact(
            (picture.width() / 2).max(1),
            (picture.height() / 2).max(1),
            image::imageops::FilterType::Triangle,
        );
        let mut output = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, 80)
            .encode_image(&scaled)
            .map_err(|_| "The picture couldn't be resized.")?;
        Ok(STANDARD.encode(output))
    })
    .await
    .map_err(|_| "The picture couldn't be resized.".to_owned())?
}

/// Saves a picture of a page among the chat's files and returns where it is.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_browser_picture(
    app: AppHandle,
    chat_id: String,
    data: String,
) -> Result<String, String> {
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| "The picture couldn't be read.")?;
    sessions::save_chat_file(&app, &chat_id, "browser-screenshot.png", &bytes).map(as_text)
}

/// Checks the files an agent wants to upload. They must be in the folders its
/// chat works in, or among the files of the chat itself.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn browser_upload_files(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    other_folders: Vec<String>,
    paths: Vec<String>,
) -> Result<Vec<String>, String> {
    sessions::chat_files(&app, &chat_id, folder, &other_folders, &paths)
        .map(|files| files.into_iter().map(as_text).collect())
}

/// Where the chat's copies of files the person chose for a page are.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn browser_chat_files(
    app: AppHandle,
    chat_id: String,
    names: Vec<String>,
) -> Result<Vec<String>, String> {
    names
        .iter()
        .map(|name| sessions::attachment_path(&app, &chat_id, name).map(as_text))
        .collect()
}

fn as_text(path: PathBuf) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::app::{Channel, InvokeResponseBody};
    use std::sync::mpsc;

    #[test]
    fn keeps_the_dialog_of_its_session_until_it_closes() {
        let binding = |session: &str| Binding {
            target: "t".into(),
            session: session.into(),
            dialog: None,
        };
        let mut tabs = HashMap::from([("a".into(), binding("s")), ("b".into(), binding("o"))]);
        let opening = json!({
            "method": "Page.javascriptDialogOpening",
            "sessionId": "s",
            "params": { "type": "confirm", "message": "Sure?", "url": "http://x.test/" },
        });
        follow_dialogs(&mut tabs, &opening);
        assert_eq!(tabs["a"].dialog.as_ref().unwrap()["message"], "Sure?");
        assert_eq!(tabs["a"].dialog.as_ref().unwrap()["url"], Value::Null);
        assert!(tabs["b"].dialog.is_none());
        follow_dialogs(
            &mut tabs,
            &json!({ "method": "Page.loadEventFired", "sessionId": "s" }),
        );
        assert!(tabs["a"].dialog.is_some());
        follow_dialogs(
            &mut tabs,
            &json!({ "method": "Page.javascriptDialogClosed", "sessionId": "s", "params": {} }),
        );
        assert!(tabs["a"].dialog.is_none());
        let sent: Binding =
            serde_json::from_value(json!({ "target": "t", "session": "s", "dialog": {} })).unwrap();
        assert!(sent.dialog.is_none());
    }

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
