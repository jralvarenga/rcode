//! Paths visible to the composer in the selected workspace.
use crate::workspaces::{blocking, git};
use std::{collections::BTreeSet, path::Path};

const LIMIT: usize = 30_000;

/// Lists workspace-relative files and directories without opening their contents.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn workspace_files(folder: String) -> Result<Vec<String>, String> {
    blocking(move || paths(Path::new(&folder))).await
}

fn paths(root: &Path) -> Result<Vec<String>, String> {
    if !root.is_absolute() || !root.is_dir() {
        return Err("The workspace folder is unavailable.".into());
    }
    let mut paths = BTreeSet::new();
    let tracked = root.to_str().and_then(|folder| {
        git(
            folder,
            &[
                "ls-files",
                "-z",
                "--cached",
                "--others",
                "--exclude-standard",
                "--deduplicate",
                "--",
                ".",
            ],
        )
        .ok()
    });
    if let Some(list) = tracked.filter(|list| list.success()) {
        for name in list.text().split('\0').filter(|name| !name.is_empty()) {
            if !root.join(name).exists() {
                continue;
            }
            paths.insert(name.to_owned());
            for parent in Path::new(name).ancestors().skip(1) {
                if !parent.as_os_str().is_empty() {
                    paths.insert(format!("{}/", parent.display()));
                }
            }
            if paths.len() >= LIMIT {
                break;
            }
        }
    } else {
        walk(root, root, &mut paths, 0).map_err(|error| error.to_string())?;
    }
    Ok(paths.into_iter().collect())
}

fn walk(
    root: &Path,
    folder: &Path,
    paths: &mut BTreeSet<String>,
    depth: usize,
) -> std::io::Result<()> {
    for entry in folder.read_dir()?.flatten() {
        if paths.len() >= LIMIT || depth >= 24 {
            break;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if name.starts_with('.') || matches!(name, "node_modules" | "target" | "dist") {
            continue;
        }
        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        if kind.is_dir() {
            paths.insert(format!("{}/", relative.display()));
            let _ = walk(root, &path, paths, depth + 1);
        } else if kind.is_file() {
            paths.insert(relative.to_string_lossy().into_owned());
        }
    }
    Ok(())
}
