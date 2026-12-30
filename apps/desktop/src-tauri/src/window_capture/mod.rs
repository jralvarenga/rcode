//! Window capture is available only to the native main webview. The global
//! shortcut selects a window and hands back a short-lived, single-use ticket.
mod keys;
mod picture;
mod text;
mod windows;

use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use objc2::rc::autoreleasepool;
use objc2_app_kit::NSSound;
use objc2_application_services::AXIsProcessTrustedWithOptions;
use objc2_core_foundation::{CFBoolean, CFDictionary, CFString};
use objc2_core_graphics::{CGPreflightScreenCaptureAccess, CGRequestScreenCaptureAccess};
use objc2_foundation::NSString;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, ipc::Response};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;

const TRIGGER: &str = "window-capture-trigger";
const DISABLED: &str = "Turn on Window capture in Settings.";
const SCREEN_PERMISSION: &str = "Allow Screen Recording for rcode in System Settings.";
const TOO_OLD: &str = "Window capture requires macOS Sonoma or later.";
const TICKET_LIFETIME: Duration = Duration::from_secs(2);

struct Pending {
    id: u64,
    created: Instant,
    window: Result<(u32, i32), &'static str>,
}

#[derive(Default)]
struct Settings {
    enabled: bool,
    include_text: bool,
    chord: Option<String>,
    pending: Option<Pending>,
    busy: bool,
}

#[derive(Default)]
pub(super) struct StateData {
    settings: Mutex<Settings>,
    generation: AtomicU64,
    tickets: AtomicU64,
}

fn main(window: &WebviewWindow) -> Result<(), &'static str> {
    (window.label() == "main")
        .then_some(())
        .ok_or("Window capture is only available in rcode.")
}

fn enabled(state: &StateData) -> Result<(), &'static str> {
    state
        .settings
        .lock()
        .unwrap()
        .enabled
        .then_some(())
        .ok_or(DISABLED)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Permissions {
    /// Whether this macOS can capture a window at all (Sonoma or later).
    supported: bool,
    screen: bool,
    accessibility: bool,
}

fn permissions() -> Permissions {
    let supported = objc2::available!(macos = 14.0);
    Permissions {
        supported,
        // Older systems don't have it, and asking would end rcode.
        screen: supported && CGPreflightScreenCaptureAccess(),
        accessibility: text::trusted(),
    }
}

#[tauri::command]
pub(super) fn window_capture_permissions(
    window: WebviewWindow,
) -> Result<Permissions, &'static str> {
    main(&window)?;
    Ok(permissions())
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Permission {
    Screen,
    Accessibility,
}

#[tauri::command]
pub(super) async fn window_capture_request(
    window: WebviewWindow,
    permission: Permission,
) -> Result<Permissions, &'static str> {
    main(&window)?;
    if !objc2::available!(macos = 14.0) {
        return Err(TOO_OLD);
    }
    let app = window.app_handle().clone();
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        match permission {
            Permission::Screen if !CGPreflightScreenCaptureAccess() => {
                CGRequestScreenCaptureAccess();
            }
            Permission::Accessibility if !text::trusted() => {
                let key = CFString::from_str("AXTrustedCheckOptionPrompt");
                let options = CFDictionary::from_slices(&[&*key], &[CFBoolean::new(true)]);
                // The prompt option takes exactly one CFString and CFBoolean.
                unsafe { AXIsProcessTrustedWithOptions(Some(options.as_opaque())) };
            }
            _ => {}
        }
        let _ = send.send(permissions());
    })
    .map_err(|_| "Couldn’t ask macOS for permission.")?;
    receive
        .await
        .map_err(|_| "Couldn’t ask macOS for permission.")
}

#[tauri::command]
pub(super) fn window_capture_open_settings(
    window: WebviewWindow,
    permission: Permission,
) -> Result<(), &'static str> {
    main(&window)?;
    let pane = match permission {
        Permission::Screen => "Privacy_ScreenCapture",
        Permission::Accessibility => "Privacy_Accessibility",
    };
    window
        .app_handle()
        .opener()
        .open_url(
            format!("x-apple.systempreferences:com.apple.preference.security?{pane}"),
            None::<&str>,
        )
        .map_err(|_| "Couldn’t open System Settings.")
}

fn trigger(app: &AppHandle, generation: u64) {
    let state = app.state::<StateData>();
    let mut settings = state.settings.lock().unwrap();
    if !settings.enabled
        || settings.busy
        || state.generation.load(Ordering::Relaxed) != generation
        || settings
            .pending
            .as_ref()
            .is_some_and(|one| one.created.elapsed() < TICKET_LIFETIME)
    {
        return;
    }
    let window = if CGPreflightScreenCaptureAccess() {
        autoreleasepool(|_| windows::frontmost().map(|window| (window.id, window.pid)))
    } else {
        Err(SCREEN_PERMISSION)
    };
    let id = state.tickets.fetch_add(1, Ordering::Relaxed);
    settings.pending = Some(Pending {
        id,
        created: Instant::now(),
        window,
    });
    drop(settings);
    let _ = app.emit_to("main", TRIGGER, id);
}

#[tauri::command]
pub(super) async fn configure_window_capture(
    window: WebviewWindow,
    enabled: bool,
    include_text: bool,
    binding: Option<String>,
) -> Result<(), &'static str> {
    main(&window)?;
    if enabled && !objc2::available!(macos = 14.0) {
        return Err(TOO_OLD);
    }
    let app = window.app_handle();
    let state = app.state::<StateData>();
    let generation = state.generation.fetch_add(1, Ordering::Relaxed) + 1;
    let old = {
        let mut settings = state.settings.lock().unwrap();
        settings.enabled = enabled;
        settings.include_text = include_text;
        settings.pending = None;
        settings.chord.take()
    };
    if let Some(chord) = old {
        app.global_shortcut()
            .unregister(chord.as_str())
            .map_err(|_| "Couldn’t release the window capture shortcut.")?;
    }
    let Some(binding) = binding.filter(|_| enabled) else {
        return Ok(());
    };
    if let Some(mask) = keys::pair_mask(&binding) {
        let app = app.clone();
        thread::Builder::new()
            .name("window-capture-shortcut".into())
            .spawn(move || {
                let mut pair = keys::Pair::default();
                while app.state::<StateData>().generation.load(Ordering::Relaxed) == generation {
                    // A password is being typed somewhere, and macOS may not
                    // count its keys: never take a picture then, and wait for
                    // a full release once it ends.
                    if keys::is_secure_input() {
                        pair = keys::Pair::default();
                        thread::sleep(Duration::from_millis(40));
                        continue;
                    }
                    let (flags, key_downs) = keys::keyboard();
                    if pair.update(mask, flags, key_downs) {
                        trigger(&app, generation);
                    }
                    thread::sleep(Duration::from_millis(40));
                }
            })
            .map_err(|_| "Couldn’t start the window capture shortcut.")?;
    } else {
        app.global_shortcut()
            .on_shortcut(binding.as_str(), move |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    trigger(app, generation);
                }
            })
            .map_err(
                |_| "The window capture chord is unavailable. Choose another in Keyboard settings.",
            )?;
        state.settings.lock().unwrap().chord = Some(binding);
    }
    Ok(())
}

#[tauri::command]
pub(super) async fn list_capture_windows(
    window: WebviewWindow,
) -> Result<Vec<windows::Window>, &'static str> {
    main(&window)?;
    enabled(&window.state::<StateData>())?;
    if !CGPreflightScreenCaptureAccess() {
        return Err(SCREEN_PERMISSION);
    }
    Ok(windows::visible()
        .into_iter()
        .filter(windows::capturable)
        .collect())
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub(super) enum Target {
    Shortcut { ticket: u64 },
    Chosen { id: u32, pid: i32 },
}

struct Busy(AppHandle);

impl Drop for Busy {
    fn drop(&mut self) {
        self.0.state::<StateData>().settings.lock().unwrap().busy = false;
    }
}

#[derive(Serialize)]
struct Details {
    app: String,
    title: String,
    text: Option<String>,
}

#[tauri::command]
pub(super) async fn capture_window(
    window: WebviewWindow,
    target: Target,
) -> Result<Response, &'static str> {
    main(&window)?;
    let app = window.app_handle();
    let state = app.state::<StateData>();
    let ((id, pid), include_text) = {
        let mut settings = state.settings.lock().unwrap();
        if !settings.enabled {
            return Err(DISABLED);
        }
        if settings.busy {
            return Err("A window capture is already in progress.");
        }
        let source = match target {
            Target::Shortcut { ticket } => {
                let entry = settings
                    .pending
                    .take()
                    .filter(|one| one.id == ticket && one.created.elapsed() < TICKET_LIFETIME)
                    .ok_or("That window capture expired. Try the shortcut again.")?;
                entry.window?
            }
            Target::Chosen { id, pid } => (id, pid),
        };
        settings.busy = true;
        (source, settings.include_text)
    };
    let busy = Busy(app.clone());
    tauri::async_runtime::spawn_blocking(move || {
        let _busy = busy;
        if !CGPreflightScreenCaptureAccess() {
            return Err(SCREEN_PERMISSION);
        }
        // Check that the same window is still visible and shareable.
        let selected = windows::visible()
            .into_iter()
            .find(|window| window.id == id && window.pid == pid && windows::capturable(window))
            .ok_or("That window is closed, hidden or protected.")?;
        let text = if include_text && text::trusted() {
            let window = selected.clone();
            let deadline = Instant::now() + text::TIMEOUT;
            let (send, receive) = std::sync::mpsc::sync_channel(1);
            thread::Builder::new()
                .name("window-capture-text".into())
                .spawn(move || {
                    let _ = send.send(text::read(&window, deadline));
                })
                .ok()
                .map(|_| (receive, deadline))
        } else {
            None
        };
        let picture = picture::capture(&selected)?;
        let text = text
            .and_then(|(receive, deadline)| {
                receive
                    .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .ok()
            })
            .flatten();
        let details = Details {
            app: selected.app,
            title: picture.title,
            text,
        };
        let json =
            serde_json::to_vec(&details).map_err(|_| "Couldn’t read the capture details.")?;
        // Keep the full-resolution PNG binary in transit.
        let mut bytes = Vec::with_capacity(4 + json.len() + picture.png.len());
        bytes.extend_from_slice(&(json.len() as u32).to_le_bytes());
        bytes.extend_from_slice(&json);
        bytes.extend_from_slice(&picture.png);
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|_| "Couldn’t capture the window.")?
}

#[tauri::command]
pub(super) fn play_window_capture_sound(window: WebviewWindow) -> Result<(), &'static str> {
    main(&window)?;
    if let Some(sound) = NSSound::soundNamed(&NSString::from_str("Pop")) {
        sound.play();
    }
    Ok(())
}
