//! `rcode.json`, a project's settings shared through its repository
//! (FR-PR-6). It comes from whoever can write to the repository, so it's only
//! read here, never more than a small file, and only from inside the folder.
//! The page reads what it says and decides what of it to use.
use serde::Serialize;
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

pub const NAME: &str = "rcode.json";
/// Settings and a few scripts fit in far less.
const MAX_BYTES: u64 = 64 * 1024;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFile {
    /// `None` when there is none.
    text: Option<String>,
    /// In milliseconds since 1970.
    modified_at: Option<u64>,
}

/// Reads `rcode.json` at the root of a project's folder.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn read_project_file(folder: PathBuf) -> Result<ProjectFile, String> {
    blocking(move || read(&folder)).await
}

/// Writes a first `rcode.json`. One that is there already is never replaced.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_project_file(folder: PathBuf, text: String) -> Result<(), String> {
    blocking(move || create(&folder, &text)).await
}

async fn blocking<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(run)
        .await
        .map_err(|_| format!("{NAME} couldn't be read. Try again."))?
}

/// The file, when it's a file inside the folder: a link may only lead to
/// another place in it.
fn locate(folder: &Path) -> Result<Option<PathBuf>, String> {
    let root = folder
        .canonicalize()
        .map_err(|_| "The project's folder isn't there.".to_owned())?;
    let path = root.join(NAME);
    match fs::symlink_metadata(&path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("{NAME} can't be read. {error}")),
        Ok(_) => {}
    }
    let Ok(real) = path.canonicalize() else {
        // A link to nothing.
        return Ok(None);
    };
    if !real.starts_with(&root) {
        return Err(format!(
            "{NAME} links outside the project, so it's not read."
        ));
    }
    Ok(Some(real))
}

fn read(folder: &Path) -> Result<ProjectFile, String> {
    let Some(path) = locate(folder)? else {
        return Ok(ProjectFile {
            text: None,
            modified_at: None,
        });
    };
    let data = fs::metadata(&path).map_err(|error| format!("{NAME} can't be read. {error}"))?;
    if !data.is_file() {
        return Err(format!("{NAME} isn't a file."));
    }
    if data.len() > MAX_BYTES {
        return Err(format!("{NAME} is over 64 KB, so it's not read."));
    }
    let bytes = fs::read(&path).map_err(|error| format!("{NAME} can't be read. {error}"))?;
    let text = String::from_utf8(bytes).map_err(|_| format!("{NAME} isn't text."))?;
    let modified_at = data
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .and_then(|time| time.as_millis().try_into().ok());
    Ok(ProjectFile {
        text: Some(text),
        modified_at,
    })
}

fn create(folder: &Path, text: &str) -> Result<(), String> {
    if text.len() as u64 > MAX_BYTES {
        return Err(format!("That's too long for {NAME}."));
    }
    serde_json::from_str::<serde_json::Value>(text)
        .map_err(|_| format!("That isn't valid JSON for {NAME}."))?;
    let root = folder
        .canonicalize()
        .map_err(|_| "The project's folder isn't there.".to_owned())?;
    // `create_new` refuses a file, or a link, that is there already.
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(root.join(NAME))
        .map_err(|error| match error.kind() {
            io::ErrorKind::AlreadyExists => {
                format!("The project has a {NAME} already. Edit that one instead.")
            }
            _ => format!("{NAME} couldn't be written. {error}"),
        })?;
    file.write_all(text.as_bytes())
        .map_err(|error| format!("{NAME} couldn't be written. {error}"))
}

/// The image `rcode.json` names for the project, as it wrote it. Checking that
/// it stays inside the folder is up to whoever reads it.
pub fn icon_path(folder: &Path) -> Option<String> {
    let ProjectFile { text, .. } = read(folder).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text?).ok()?;
    let path = value.get("icon")?.as_str()?.trim();
    let is_relative = !path.is_empty()
        && Path::new(path).is_relative()
        && !path.split(['/', '\\']).any(|part| part == "..");
    is_relative.then(|| path.to_owned())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("rcode-file-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root.canonicalize().unwrap()
    }

    #[test]
    fn reads_the_file_or_says_there_is_none() {
        let root = temp("read");
        assert_eq!(read(&root).unwrap().text, None);
        fs::write(root.join(NAME), r#"{"newChatsIn":"worktree"}"#).unwrap();
        let file = read(&root).unwrap();
        assert_eq!(file.text.as_deref(), Some(r#"{"newChatsIn":"worktree"}"#));
        assert!(file.modified_at.is_some());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn never_reads_a_big_file_or_one_outside_the_folder() {
        let root = temp("limits");
        fs::write(root.join(NAME), "x".repeat(MAX_BYTES as usize + 1)).unwrap();
        assert!(read(&root).unwrap_err().contains("64 KB"));
        fs::remove_file(root.join(NAME)).unwrap();

        let outside = temp("limits-outside");
        fs::write(outside.join("secret.json"), "{}").unwrap();
        std::os::unix::fs::symlink(outside.join("secret.json"), root.join(NAME)).unwrap();
        assert!(read(&root).unwrap_err().contains("outside"));
        fs::remove_file(root.join(NAME)).unwrap();

        // A link inside the folder is fine.
        fs::write(root.join("shared.json"), "{}").unwrap();
        std::os::unix::fs::symlink(root.join("shared.json"), root.join(NAME)).unwrap();
        assert_eq!(read(&root).unwrap().text.as_deref(), Some("{}"));
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn writes_a_first_file_and_never_replaces_one() {
        let root = temp("create");
        assert!(create(&root, "not json").is_err());
        create(&root, "{}").unwrap();
        assert!(create(&root, r#"{"a":1}"#).unwrap_err().contains("already"));
        assert_eq!(fs::read_to_string(root.join(NAME)).unwrap(), "{}");

        // Nor a link that leads elsewhere.
        let other = temp("create-link");
        let target = other.join("target.json");
        std::os::unix::fs::symlink(&target, other.join(NAME)).unwrap();
        assert!(create(&other, "{}").is_err());
        assert!(!target.exists());
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(other).unwrap();
    }

    #[test]
    fn the_icon_path_stays_relative() {
        let root = temp("icon");
        for (text, wanted) in [
            (r#"{"icon":"assets/logo.svg"}"#, Some("assets/logo.svg")),
            (r#"{"icon":"/etc/logo.svg"}"#, None),
            (r#"{"icon":"../logo.svg"}"#, None),
            (r#"{"icon":{"symbol":"rocket"}}"#, None),
            ("not json", None),
        ] {
            fs::write(root.join(NAME), text).unwrap();
            assert_eq!(icon_path(&root).as_deref(), wanted, "{text}");
        }
        fs::remove_dir_all(root).unwrap();
    }
}
