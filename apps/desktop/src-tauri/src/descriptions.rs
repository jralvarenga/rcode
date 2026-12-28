//! The Markdown file that describes a project, for people and for its agents
//! (FR-PR-1, FR-DO-1). It's a plain file in one of the project's folders.
use serde::Serialize;
use std::{
    fs, io,
    path::{Component, Path, PathBuf},
    sync::{Mutex, PoisonError},
    time::UNIX_EPOCH,
};

/// Where it goes when the project has none.
const NAME: &str = "PROJECT.md";
/// Past this it's no description, and an editor would crawl.
const MAX_BYTES: u64 = 1024 * 1024;
const MAX_CANDIDATES: usize = 4;
/// Files that often describe a project already, the likeliest first. Their real
/// names can be written in any case.
const CANDIDATES: [(&str, &str); 10] = [
    ("docs", "project.md"),
    ("", "spec.md"),
    ("docs", "spec.md"),
    ("", "prd.md"),
    ("docs", "prd.md"),
    ("", "requirements.md"),
    ("docs", "requirements.md"),
    ("docs", "overview.md"),
    ("", "readme.md"),
    ("docs", "readme.md"),
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Description {
    path: String,
    /// `None` when the file doesn't exist.
    text: Option<String>,
    /// In milliseconds since 1970.
    modified_at: Option<u64>,
    /// Other files that could be it, when it doesn't exist or is empty.
    candidates: Vec<String>,
}

/// Reads a project's description: the file it chose, or `PROJECT.md` in its
/// first folder.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn project_description(
    folders: Vec<PathBuf>,
    path: Option<PathBuf>,
) -> Result<Description, String> {
    blocking(move || read(&folders, path)).await
}

/// Saves the description. `expected` is what the file held when it was read, or
/// `None` when it didn't exist, so nobody's changes are lost.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_project_description(
    folders: Vec<PathBuf>,
    path: PathBuf,
    text: String,
    expected: Option<String>,
) -> Result<Description, String> {
    blocking(move || {
        let path = check(&folders, &path)?;
        save(&path, &text, expected.as_deref())?;
        read(&folders, Some(path))
    })
    .await
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(run)
        .await
        .map_err(|_| "The description couldn't be opened. Try again.".to_owned())?
}

fn read(folders: &[PathBuf], path: Option<PathBuf>) -> Result<Description, String> {
    let first = folders.first().ok_or("This project has no folder.")?;
    let path = check(folders, &path.unwrap_or_else(|| first.join(NAME)))?;
    let text = read_text(&path)?;
    let modified_at = fs::metadata(&path)
        .and_then(|data| data.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .and_then(|time| time.as_millis().try_into().ok());
    let candidates = if text.as_deref().is_none_or(|text| text.trim().is_empty()) {
        find_candidates(folders)
    } else {
        Vec::new()
    };
    Ok(Description {
        path: path.to_string_lossy().into_owned(),
        text,
        modified_at,
        candidates,
    })
}

fn read_text(path: &Path) -> Result<Option<String>, String> {
    let name = name_of(path);
    match fs::metadata(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("{name} can't be read. {error}")),
        Ok(data) if !data.is_file() => return Err(format!("{name} isn't a file.")),
        Ok(data) if data.len() > MAX_BYTES => {
            return Err(format!("{name} is too big to be a description."));
        }
        Ok(_) => {}
    }
    fs::read_to_string(path)
        .map(Some)
        .map_err(|error| format!("{name} can't be read. {error}"))
}

fn save(path: &Path, text: &str, expected: Option<&str>) -> Result<(), String> {
    static SAVING: Mutex<()> = Mutex::new(());
    // One at a time, or two could both find what they expect.
    let _saving = SAVING.lock().unwrap_or_else(PoisonError::into_inner);
    let name = name_of(path);
    if text.len() as u64 > MAX_BYTES {
        return Err(format!("{name} would be too big to be a description."));
    }
    if read_text(path)?.as_deref() != expected {
        return Err(format!(
            "{name} has changed on this computer since you opened it, so nothing was saved."
        ));
    }
    let result = if expected.is_none() {
        // Claims the name, in case it was made just now.
        fs::File::create_new(path)
            .and_then(|mut file| io::Write::write_all(&mut file, text.as_bytes()))
    } else {
        fs::write(path, text)
    };
    result.map_err(|error| format!("{name} couldn't be saved. {error}"))
}

/// Allows only Markdown files inside the project's folders, links followed.
fn check(folders: &[PathBuf], path: &Path) -> Result<PathBuf, String> {
    let name = name_of(path);
    let is_plain = path.is_absolute()
        && path.components().all(|part| part != Component::ParentDir)
        && !is_in_vault_settings(path);
    let is_markdown = path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("md"));
    if !is_plain || !is_markdown {
        return Err(format!("{name} can't be a project's description."));
    }
    let real = if path.symlink_metadata().is_ok() {
        path.canonicalize()
    } else {
        // It's new, so its folder decides.
        path.parent().unwrap_or(path).canonicalize()
    };
    let real = real.map_err(|error| format!("{name} can't be opened. {error}"))?;
    let is_inside = folders
        .iter()
        .filter_map(|folder| folder.canonicalize().ok())
        .any(|folder| real.starts_with(folder));
    if is_inside && !is_in_vault_settings(&real) {
        Ok(path.to_owned())
    } else {
        Err(format!("{name} is outside the project's folders."))
    }
}

/// Obsidian's own folder is never touched, however its name is written (FR-DO-2).
fn is_in_vault_settings(path: &Path) -> bool {
    path.components()
        .any(|part| part.as_os_str().eq_ignore_ascii_case(".obsidian"))
}

fn find_candidates(folders: &[PathBuf]) -> Vec<String> {
    CANDIDATES
        .iter()
        .flat_map(|(inside, name)| {
            let found = folders
                .iter()
                .filter_map(|folder| find(&folder.join(inside), name));
            found.collect::<Vec<_>>()
        })
        .filter(|path| check(folders, path).is_ok())
        // Only what the page can open.
        .filter(|path| matches!(read_text(path), Ok(Some(text)) if !text.trim().is_empty()))
        .take(MAX_CANDIDATES)
        .map(|path| path.to_string_lossy().into_owned())
        .collect()
}

fn find(folder: &Path, name: &str) -> Option<PathBuf> {
    fs::read_dir(folder)
        .ok()?
        .flatten()
        .find(|entry| entry.file_name().eq_ignore_ascii_case(name))
        .map(|entry| entry.path())
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .unwrap_or(path.as_os_str())
        .to_string_lossy()
        .into_owned()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let folder =
            std::env::temp_dir().join(format!("rcode-about-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn saves_a_description_without_losing_other_changes() {
        let root = folder("save");
        let folders = [root.clone()];
        let path = root.join(NAME);
        assert_eq!(read(&folders, None).unwrap().text, None);
        save(&path, "# One\n", None).unwrap();
        let found = read(&folders, None).unwrap();
        assert_eq!(found.text.as_deref(), Some("# One\n"));
        assert!(found.modified_at.is_some());
        let huge = "x".repeat(MAX_BYTES as usize + 1);
        assert!(save(&path, &huge, Some("# One\n")).is_err());
        // Made or changed by someone else in the meantime.
        assert!(save(&path, "# Two\n", None).is_err());
        assert!(save(&path, "# Two\n", Some("# Old\n")).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "# One\n");
        save(&path, "# Two\n", Some("# One\n")).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "# Two\n");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn offers_files_that_describe_the_project_already() {
        let root = folder("candidates");
        let [app, api] = ["app", "api"].map(|name| root.join(name));
        fs::create_dir_all(app.join("docs")).unwrap();
        fs::create_dir_all(&api).unwrap();
        fs::write(app.join("README.md"), "app").unwrap();
        fs::write(app.join("docs/requirements.md"), "spec").unwrap();
        fs::write(api.join("README.md"), "").unwrap();
        fs::write(app.join("SPEC.md"), [0xff, 0xfe]).unwrap();
        // An empty description is as good as none.
        fs::write(app.join(NAME), " \n").unwrap();
        let folders = [app.clone(), api];
        let found = read(&folders, None).unwrap().candidates;
        let expected = ["docs/requirements.md", "README.md"].map(|name| app.join(name));
        assert_eq!(
            found.iter().map(PathBuf::from).collect::<Vec<_>>(),
            expected
        );
        // The one that was chosen can be in any of the folders.
        let chosen = read(&folders, Some(expected[0].clone())).unwrap();
        assert_eq!(chosen.text.as_deref(), Some("spec"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn stays_on_markdown_inside_the_project() {
        let root = folder("inside");
        let project = root.join("project");
        fs::create_dir_all(&project).unwrap();
        fs::write(root.join("secret.md"), "x").unwrap();
        std::os::unix::fs::symlink(root.join("secret.md"), project.join("link.md")).unwrap();
        std::os::unix::fs::symlink(root.join("nothing.md"), project.join("dangling.md")).unwrap();
        fs::create_dir(project.join(".obsidian")).unwrap();
        std::os::unix::fs::symlink(project.join(".obsidian"), project.join("notes")).unwrap();
        let folders = [project.clone()];
        for path in [
            project.join("notes/a.md"),
            project.join(".Obsidian/a.md"),
            root.join("secret.md"),
            project.join("../secret.md"),
            project.join("link.md"),
            project.join("dangling.md"),
            project.join(".env"),
            project.join(".obsidian/a.md"),
            PathBuf::from("PROJECT.md"),
        ] {
            assert!(check(&folders, &path).is_err(), "{path:?}");
        }
        assert!(check(&folders, &project.join("ok.md")).is_ok());
        fs::remove_dir_all(root).unwrap();
    }
}
