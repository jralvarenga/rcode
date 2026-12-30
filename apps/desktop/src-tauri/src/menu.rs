//! The macOS menu bar. It's Tauri's default menu, except that File has a
//! browser's tab items: ⌘T opens a new chat tab, ⌘⇧T reopens the last closed
//! one, ⌘W closes the current one and ⌘⇧W closes the window. The page handles
//! those keys itself when it can; otherwise the menu tells it with an event.
//! Quit is rcode's own item, because macOS's can't be asked to wait.
//! The page can give the tab and window items other keys (`set_keys`), from
//! Settings → Keyboard.

use crate::background;
use std::collections::HashMap;
use tauri::menu::{AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Runtime};

const NEW_TAB: &str = "new-tab";
const REOPEN_TAB: &str = "reopen-tab";
const CLOSE_TAB: &str = "close-tab";
const CLOSE_WINDOW: &str = "close-window";

/// Builds the menu bar.
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let info = app.package_info();
    let about = AboutMetadata {
        name: Some(info.name.clone()),
        version: Some(info.version.to_string()),
        ..Default::default()
    };

    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                info.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app, None, Some(about))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        background::QUIT,
                        format!("Quit {}", info.name),
                        true,
                        Some("CmdOrCtrl+Q"),
                    )?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[
                    &MenuItem::with_id(app, NEW_TAB, "New Tab", true, Some("CmdOrCtrl+T"))?,
                    &MenuItem::with_id(
                        app,
                        REOPEN_TAB,
                        "Reopen Closed Tab",
                        true,
                        Some("CmdOrCtrl+Shift+T"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(app, CLOSE_TAB, "Close Tab", true, Some("CmdOrCtrl+W"))?,
                    &MenuItem::with_id(
                        app,
                        CLOSE_WINDOW,
                        "Close Window",
                        true,
                        Some("CmdOrCtrl+Shift+W"),
                    )?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "View",
                true,
                &[&PredefinedMenuItem::fullscreen(app, None)?],
            )?,
            &Submenu::with_items(
                app,
                "Window",
                true,
                &[
                    &PredefinedMenuItem::minimize(app, None)?,
                    &PredefinedMenuItem::maximize(app, None)?,
                ],
            )?,
        ],
    )
}

/// Handles the menu's own items.
pub fn handle(app: &AppHandle, event: MenuEvent) {
    // A chat window has no tabs: closing closes it, and the rest is the main
    // window's, which comes to the front.
    if let Some(window) = crate::chat_windows::focused(app) {
        match event.id().as_ref() {
            CLOSE_TAB | CLOSE_WINDOW => {
                let _ = window.destroy();
                return;
            }
            NEW_TAB | REOPEN_TAB => crate::background::show(app),
            _ => {}
        }
    }
    match event.id().as_ref() {
        NEW_TAB | REOPEN_TAB | CLOSE_TAB => {
            let _ = app.emit(event.id().as_ref(), ());
        }
        CLOSE_WINDOW => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.close();
            }
        }
        _ => {}
    }
}

/// The items whose keys Settings → Keyboard changes.
const CHANGEABLE: [&str; 4] = [NEW_TAB, REOPEN_TAB, CLOSE_TAB, CLOSE_WINDOW];

/// Whether text can be an accelerator the page made (`Cmd+Shift+T`): only
/// modifiers, key names and the punctuation keys have.
fn is_accelerator(keys: &str) -> bool {
    keys.len() <= 40
        && !keys.is_empty()
        && keys.split('+').all(|part| {
            !part.is_empty()
                && part
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "[]\\;',./`=-".contains(c))
        })
}

/// Gives the tab and window items the keys the page sends, by item id, or
/// none with `None`. Ids it doesn't change are left out.
pub fn set_keys<R: Runtime>(
    app: &AppHandle<R>,
    keys: &HashMap<String, Option<String>>,
) -> tauri::Result<()> {
    let Some(menu) = app.menu() else {
        return Ok(());
    };
    for item in menu.items()? {
        let Some(submenu) = item.as_submenu() else {
            continue;
        };
        for id in CHANGEABLE {
            let Some(accelerator) = keys.get(id) else {
                continue;
            };
            let accelerator = accelerator.as_deref().filter(|keys| is_accelerator(keys));
            if let Some(found) = submenu.get(id).and_then(|kind| kind.as_menuitem().cloned()) {
                found.set_accelerator(accelerator)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::is_accelerator;

    #[test]
    fn reads_only_accelerators() {
        assert!(is_accelerator("Cmd+Shift+T"));
        assert!(is_accelerator("Ctrl+Alt+Right"));
        assert!(is_accelerator("Cmd+["));
        assert!(!is_accelerator(""));
        assert!(!is_accelerator("Cmd++"));
        assert!(!is_accelerator("Cmd+T; rm"));
    }
}
