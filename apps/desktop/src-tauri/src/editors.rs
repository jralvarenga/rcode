//! The code editors on this computer, and opening a chat's folder in one.
//!
//! How editors are found and started follows T3 Code (MIT, see
//! `THIRD_PARTY_NOTICES`).
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri_plugin_opener::OpenerExt;

struct Editor {
    /// Saved as the person's default, so never rename one.
    id: &'static str,
    name: &'static str,
    /// Its apps on macOS, without `.app`, the preferred one first.
    apps: &'static [&'static str],
    /// Its own command, inside the app on macOS and in `PATH` elsewhere.
    commands: &'static [&'static str],
    /// What goes before the folder.
    args: &'static [&'static str],
}

/// In the order they are preferred when the person hasn't chosen one.
const EDITORS: [Editor; 10] = [
    Editor {
        id: "vsCode",
        name: "VS Code",
        apps: &["Visual Studio Code"],
        commands: &["code"],
        args: &[],
    },
    Editor {
        id: "cursor",
        name: "Cursor",
        apps: &["Cursor"],
        commands: &["cursor"],
        // The editor, even when Cursor's Agents window is the active one.
        args: &["--classic"],
    },
    Editor {
        id: "zed",
        name: "Zed",
        apps: &["Zed", "Zed Preview"],
        // Linux packages call it `zeditor`, because OpenZFS has a `zed` too.
        commands: &["zeditor", "zed"],
        args: &[],
    },
    Editor {
        id: "vsCodeInsiders",
        name: "VS Code Insiders",
        apps: &["Visual Studio Code - Insiders"],
        commands: &["code-insiders"],
        args: &[],
    },
    Editor {
        id: "vsCodium",
        name: "VSCodium",
        apps: &["VSCodium"],
        commands: &["codium"],
        args: &[],
    },
    Editor {
        id: "windsurf",
        name: "Windsurf",
        apps: &["Windsurf"],
        commands: &["windsurf"],
        args: &[],
    },
    Editor {
        id: "devin",
        name: "Devin",
        apps: &["Devin"],
        commands: &["devin-desktop"],
        args: &[],
    },
    Editor {
        id: "antigravity",
        name: "Antigravity",
        // `Antigravity.app` is its agent hub, not the editor.
        apps: &["Antigravity IDE"],
        commands: &["antigravity-ide", "agy-ide"],
        args: &[],
    },
    Editor {
        id: "kiro",
        name: "Kiro",
        apps: &["Kiro"],
        commands: &["kiro"],
        args: &[],
    },
    Editor {
        id: "trae",
        name: "Trae",
        apps: &["Trae"],
        commands: &["trae"],
        args: &[],
    },
];

#[derive(Serialize)]
pub struct InstalledEditor {
    id: &'static str,
    name: &'static str,
}

/// Where macOS keeps apps: for this person only, and for everyone.
fn app_folders() -> Vec<PathBuf> {
    let own = std::env::var_os("HOME").map(|home| Path::new(&home).join("Applications"));
    own.into_iter()
        .chain([PathBuf::from("/Applications")])
        .collect()
}

/// The command inside an editor's app. Looking there instead of in `PATH`
/// tells Zed from OpenZFS's `zed`, and Cursor from its agent's `cursor`.
fn find_in_apps(folders: &[PathBuf], editor: &Editor) -> Option<PathBuf> {
    editor
        .apps
        .iter()
        .flat_map(|app| {
            folders
                .iter()
                .map(move |folder| folder.join(format!("{app}.app/Contents")))
        })
        .find_map(|contents| {
            let bin = contents.join("Resources/app/bin");
            editor
                .commands
                .iter()
                .map(|command| bin.join(command))
                // Some forks keep VS Code's name for it.
                .chain([bin.join("code"), contents.join("MacOS/cli")])
                .find(|path| crate::cli::environment::executable(path))
        })
}

fn locate(editor: &Editor) -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        return find_in_apps(&app_folders(), editor);
    }
    let env = crate::cli::environment::get(false);
    editor
        .commands
        .iter()
        .find_map(|command| env.resolve(command))
}

/// The installed editors, the preferred ones first.
#[tauri::command]
pub async fn workspace_editors() -> Result<Vec<InstalledEditor>, String> {
    crate::app::async_runtime::spawn_blocking(|| {
        EDITORS
            .iter()
            .filter(|editor| locate(editor).is_some())
            .map(|&Editor { id, name, .. }| InstalledEditor { id, name })
            .collect()
    })
    .await
    .map_err(|_| "The installed editors couldn't be read.".to_owned())
}

/// Opens a folder in an editor, by its id, or in `files` or `terminal`.
#[tauri::command]
pub async fn open_workspace(
    app: tauri::AppHandle,
    folder: String,
    target: String,
) -> Result<(), String> {
    crate::app::async_runtime::spawn_blocking(move || open(&app, &folder, &target))
        .await
        .map_err(|_| "The folder couldn't be opened.".to_owned())?
}

fn open(app: &tauri::AppHandle, folder: &str, target: &str) -> Result<(), String> {
    let path = Path::new(folder);
    if !path.is_absolute() || !path.is_dir() {
        return Err("The checkout folder doesn't exist anymore.".into());
    }
    let open_with = |program: Option<String>| {
        app.opener()
            .open_path(folder, program)
            .map_err(|error| error.to_string())
    };
    match target {
        "files" => return open_with(None),
        "terminal" if cfg!(target_os = "macos") => return open_with(Some("Terminal".into())),
        "terminal" => return Err("Opening Terminal is available on macOS.".into()),
        _ => {}
    }
    let editor = EDITORS
        .iter()
        .find(|editor| editor.id == target)
        .ok_or("rcode doesn't know this editor.")?;
    let program =
        locate(editor).ok_or_else(|| format!("{} isn't installed anymore.", editor.name))?;
    crate::cli::environment::get(false)
        .command(&program)
        // The editor passes its environment on to its own terminals.
        .env_remove("NO_COLOR")
        .args(editor.args)
        .arg(folder)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|mut child| {
            std::thread::spawn(move || {
                let _ = child.wait();
            });
        })
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn editor(id: &str) -> &'static Editor {
        EDITORS.iter().find(|editor| editor.id == id).unwrap()
    }

    #[cfg(unix)]
    fn install(folder: &Path, command: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = folder.join(command);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn finds_the_command_inside_each_app() {
        let own = tempfile::tempdir().unwrap();
        let shared = tempfile::tempdir().unwrap();
        let folders = [own.path().to_owned(), shared.path().to_owned()];
        let cursor = install(
            shared.path(),
            "Cursor.app/Contents/Resources/app/bin/cursor",
        );
        let zed = install(own.path(), "Zed Preview.app/Contents/MacOS/cli");
        let fork = install(own.path(), "Trae.app/Contents/Resources/app/bin/code");
        install(
            own.path(),
            "Antigravity.app/Contents/Resources/app/bin/code",
        );

        assert_eq!(find_in_apps(&folders, editor("cursor")), Some(cursor));
        assert_eq!(find_in_apps(&folders, editor("zed")), Some(zed));
        assert_eq!(find_in_apps(&folders, editor("trae")), Some(fork));
        assert_eq!(find_in_apps(&folders, editor("antigravity")), None);
        assert_eq!(find_in_apps(&folders, editor("vsCode")), None);
    }

    /// Prints what is installed on this machine.
    #[test]
    #[ignore]
    fn live_lists_the_installed_editors() {
        for editor in &EDITORS {
            println!("{}: {:?}", editor.name, locate(editor));
        }
    }
}
