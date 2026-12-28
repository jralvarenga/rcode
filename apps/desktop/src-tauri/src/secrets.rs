//! What a person typed for an agent in a private card (FR-AG-7).
//!
//! The value goes from the card to a file only this user can read, and the
//! agent gets the file's path to use it in a command. The chat, its history and
//! the model never have the value. T3 Code delivers them the same way.
use crate::app::AppHandle;
use std::{
    collections::BTreeMap,
    fs, io,
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

/// The folder in rcode's data they are in.
const FOLDER: &str = "secrets";
/// How long the agent's commands can read one.
const LIFETIME: Duration = Duration::from_secs(24 * 60 * 60);

fn folder(app: &AppHandle) -> PathBuf {
    app.path().data.join(FOLDER)
}

/// Keeps what was typed, by the name of its field, and returns each file.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_secrets(
    app: AppHandle,
    secrets: BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, String> {
    let folder = folder(&app);
    crate::app::async_runtime::spawn_blocking(move || save(&folder, &secrets))
        .await
        .map_err(|_| "The secret couldn't be saved.".to_owned())?
}

/// Deletes the ones whose time is over.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sweep_secrets(app: AppHandle) -> Result<(), String> {
    let folder = folder(&app);
    crate::app::async_runtime::spawn_blocking(move || sweep(&folder, SystemTime::now()))
        .await
        .map_err(|_| "Old secrets couldn't be deleted.".to_owned())?
        .map_err(|error| error.to_string())
}

fn save(
    folder: &Path,
    secrets: &BTreeMap<String, String>,
) -> Result<BTreeMap<String, String>, String> {
    let mut files = BTreeMap::new();
    for (name, value) in secrets {
        match write(folder, value) {
            Ok(path) => files.insert(name.clone(), path),
            Err(error) => {
                // Nobody would know about the ones before it.
                for path in files.values() {
                    let _ = fs::remove_file(path);
                }
                return Err(format!("The secret couldn't be saved. {error}"));
            }
        };
    }
    Ok(files)
}

fn write(folder: &Path, value: &str) -> io::Result<String> {
    fs::create_dir_all(folder)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
    }
    let mut name = [0_u8; 16];
    getrandom::fill(&mut name).map_err(io::Error::other)?;
    let name: String = name.iter().map(|byte| format!("{byte:02x}")).collect();
    let path = folder.join(name);
    // Temporary files start out readable only by their owner.
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    file.write_all(value.as_bytes())?;
    file.persist_noclobber(&path)?;
    Ok(path.to_string_lossy().into_owned())
}

fn sweep(folder: &Path, now: SystemTime) -> io::Result<()> {
    let entries = match fs::read_dir(folder) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        entries => entries?,
    };
    let mut result = Ok(());
    for entry in entries {
        let entry = entry?;
        let is_over = entry
            .metadata()
            .and_then(|metadata| metadata.modified())
            .is_ok_and(|saved| now.duration_since(saved).is_ok_and(|age| age > LIFETIME));
        // One that can't be deleted doesn't keep the others.
        if is_over && let Err(error) = fs::remove_file(entry.path()) {
            result = Err(error);
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn typed(values: &[(&str, &str)]) -> BTreeMap<String, String> {
        let values = values.iter();
        values
            .map(|(name, value)| ((*name).into(), (*value).into()))
            .collect()
    }

    #[test]
    fn each_value_gets_a_file_only_its_owner_can_read() {
        let data = tempfile::tempdir().unwrap();
        let folder = data.path().join(FOLDER);
        let files = save(&folder, &typed(&[("email", "a@b.c"), ("password", "hunter2")])).unwrap();
        assert_eq!(fs::read_to_string(&files["email"]).unwrap(), "a@b.c");
        assert_eq!(fs::read_to_string(&files["password"]).unwrap(), "hunter2");
        // A path reaches the chat, so it says nothing of what it holds.
        assert!(!files["password"].contains("password"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: &Path| path.metadata().unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(Path::new(&files["password"])), 0o600);
            assert_eq!(mode(&folder), 0o700);
        }
    }

    #[test]
    fn they_are_deleted_after_a_day() {
        let data = tempfile::tempdir().unwrap();
        let folder = data.path().join(FOLDER);
        sweep(&folder, SystemTime::now()).unwrap();
        let files = save(&folder, &typed(&[("value", "hunter2")])).unwrap();
        let hours = |count: u64| SystemTime::now() + Duration::from_secs(count * 60 * 60);
        sweep(&folder, hours(23)).unwrap();
        assert!(Path::new(&files["value"]).exists());
        sweep(&folder, hours(25)).unwrap();
        assert!(!Path::new(&files["value"]).exists());
    }
}
