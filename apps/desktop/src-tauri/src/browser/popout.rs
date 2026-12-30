//! The small window that keeps a browser tab or a device in view over other
//! apps. It has its own page, `pip.html`, and only shows: the person goes back
//! to rcode to act.
use super::BrowserState;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};

pub const LABEL: &str = "pip";
const GAP: f64 = 24.0;

/// Shows the window with what `query` names, over whatever it showed before.
/// Async, because making a window from a synchronous command can hang.
#[tauri::command]
pub async fn open_popout(
    app: AppHandle,
    query: String,
    width: f64,
    height: f64,
) -> Result<(), String> {
    close(&app);
    // Its name is taken until the one before is really gone.
    for _ in 0..100 {
        if app.get_webview_window(LABEL).is_none() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let failed = |error: tauri::Error| format!("The small window couldn't open. {error}");
    let (width, height) = (width.clamp(160.0, 900.0), height.clamp(120.0, 900.0));
    let page = WebviewUrl::App(format!("pip.html?{query}").into());
    let mut window = WebviewWindowBuilder::new(&app, LABEL, page)
        .title("rcode")
        .inner_size(width, height)
        .min_inner_size(160.0, 120.0)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .visible_on_all_workspaces(true)
        .skip_taskbar(true)
        .focused(false)
        .accept_first_mouse(true);
    let screen = app
        .get_webview_window("main")
        .and_then(|main| main.current_monitor().ok().flatten());
    if let Some(screen) = screen {
        let area = screen.work_area();
        let scale = screen.scale_factor();
        let corner = area.position.to_logical::<f64>(scale);
        let size = area.size.to_logical::<f64>(scale);
        window = window.position(
            corner.x + size.width - width - GAP,
            corner.y + size.height - height - GAP,
        );
    }
    window.build().map_err(failed)?;
    Ok(())
}

#[tauri::command]
pub async fn close_popout(app: AppHandle) {
    close(&app);
}

/// Brings rcode's window back, where the page then opens what was shown.
#[tauri::command]
pub async fn leave_popout(app: AppHandle) {
    crate::background::show(&app);
    close(&app);
}

pub fn close(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.destroy();
    }
}

pub fn handle_window(window: &Window, event: &WindowEvent) {
    if window.label() == LABEL && matches!(event, WindowEvent::Destroyed) {
        let app = window.app_handle();
        if let Ok(browser) = crate::app::of(app).state::<BrowserState>().get() {
            browser
                .frames
                .leave_where(|viewer| viewer.starts_with("popout-"));
        }
        let _ = app.emit("popout-closed", ());
    }
}
