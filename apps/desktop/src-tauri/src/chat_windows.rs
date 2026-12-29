//! Chats in windows of their own (FR-CH-3), after T3 Code's thread pop-outs.
//! The page that holds the chats opens `about:blank` with `window.open` and
//! draws the chat into it, so the window shares that page's process, store and
//! agents instead of loading a page, and a seat, of its own.
use std::collections::VecDeque;
use std::sync::Mutex;

use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{
    AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent, Wry,
};

/// What every chat window's label starts with. The rest is the page's own id.
pub const PREFIX: &str = "chat-";
/// Told to the page when a chat window is gone, closed by the person or not.
const CLOSED: &str = "chat-window-closed";
/// Windows the page asked for that haven't opened yet. More than this is a
/// page that asked without opening.
const MAX_WAITING: usize = 4;
const SIZE: (f64, f64) = (980.0, 760.0);
const MIN_SIZE: (f64, f64) = (800.0, 600.0);

/// The labels the page may open next, in order. `window.open` says nothing
/// but the address, so the page asks first, as T3 Code's does.
#[derive(Default)]
pub struct ChatWindows {
    allowed: Mutex<VecDeque<String>>,
}

fn is_label(label: &str) -> bool {
    label.strip_prefix(PREFIX).is_some_and(|rest| {
        !rest.is_empty()
            && rest.len() <= 64
            && rest
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    })
}

fn allowed(app: &AppHandle) -> std::sync::MutexGuard<'_, VecDeque<String>> {
    let state = app.state::<ChatWindows>();
    // A list that a panic poisoned is still a list.
    state
        .inner()
        .allowed
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Lets the next `window.open("about:blank")` of the page become a window
/// with this label.
#[tauri::command]
pub fn allow_chat_window(app: AppHandle, label: String) -> Result<(), String> {
    if !is_label(&label) {
        return Err("That isn’t a chat window.".into());
    }
    if app.get_webview_window(&label).is_some() {
        return Err("That window is open already.".into());
    }
    let mut allowed = allowed(&app);
    allowed.retain(|waiting| waiting != &label);
    allowed.push_back(label);
    while allowed.len() > MAX_WAITING {
        allowed.pop_front();
    }
    Ok(())
}

/// Brings a chat window to the front, on whatever screen it is.
#[tauri::command]
pub fn show_chat_window(app: AppHandle, label: String) -> Result<(), String> {
    let window = is_label(&label)
        .then(|| app.get_webview_window(&label))
        .flatten()
        .ok_or("That window is closed.")?;
    let _ = window.unminimize();
    let _ = window.show();
    window.set_focus().map_err(|error| error.to_string())
}

/// Brings the main window to the front, from a chat window.
#[tauri::command]
pub fn show_main_window(app: AppHandle) {
    crate::background::show(&app);
}

/// The chat window the person is working in, if they're in one.
pub fn focused(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.webview_windows()
        .into_iter()
        .find(|(label, window)| is_label(label) && window.is_focused().unwrap_or(false))
        .map(|(_, window)| window)
}

/// Closes a chat window, whose chat goes back to the main window.
#[tauri::command]
pub fn close_chat_window(app: AppHandle, label: String) {
    if let Some(window) = is_label(&label)
        .then(|| app.get_webview_window(&label))
        .flatten()
    {
        let _ = window.destroy();
    }
}

/// What the main window does with `window.open`: a chat window the page asked
/// for, and nothing else, as before.
pub fn on_new_window(
    app: AppHandle,
) -> impl Fn(Url, NewWindowFeatures) -> NewWindowResponse<Wry> + Send + 'static {
    move |url, features| {
        if url.as_str() != "about:blank" {
            return NewWindowResponse::Deny;
        }
        let Some(label) = allowed(&app).pop_front() else {
            return NewWindowResponse::Deny;
        };
        match build(&app, &label, features) {
            Ok(window) => NewWindowResponse::Create { window },
            Err(_) => NewWindowResponse::Deny,
        }
    }
}

fn build(
    app: &AppHandle,
    label: &str,
    features: NewWindowFeatures,
) -> tauri::Result<tauri::WebviewWindow> {
    let blank = WebviewUrl::External("about:blank".parse().expect("a valid address"));
    // The opener's configuration first: on macOS the new webview must share it.
    let builder = WebviewWindowBuilder::new(app, label, blank)
        .window_features(features)
        .title("rcode")
        .inner_size(SIZE.0, SIZE.1)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .disable_drag_drop_handler()
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        // The Window menu and Mission Control name it after its chat.
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 24.0));
    builder.build()
}

/// A chat window closes for good, and its chat goes back. Closing the main
/// window closes them all first, since the page that draws them may go.
/// Returns whether the event was a chat window's.
pub fn handle_window(window: &Window, event: &WindowEvent) -> bool {
    let label = window.label();
    if is_label(label) {
        if matches!(event, WindowEvent::Destroyed) {
            let _ = window.app_handle().emit_to("main", CLOSED, label);
        }
        return true;
    }
    if label == "main" && matches!(event, WindowEvent::CloseRequested { .. }) {
        close_all(window.app_handle());
    }
    false
}

/// Closes every chat window.
pub fn close_all(app: &AppHandle) {
    for (label, window) in app.webview_windows() {
        if is_label(&label) {
            let _ = window.destroy();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::is_label;

    #[test]
    fn only_chat_labels_are_windows() {
        assert!(is_label("chat-3f2a-9c"));
        assert!(is_label("chat-a_b"));
        assert!(!is_label("chat-"));
        assert!(!is_label("main"));
        assert!(!is_label("chat-../main"));
        assert!(!is_label("chat-a b"));
        assert!(!is_label(&format!("chat-{}", "a".repeat(65))));
    }
}
