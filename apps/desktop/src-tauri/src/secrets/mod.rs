//! What a person typed for an agent in a private card (FR-AG-7).
//!
//! The value goes from the card to a file only this user can read, and the
//! agent gets the file's path to use it in a command. The chat, its history and
//! the model never have the value. T3 Code delivers them the same way.
//! A value can also be read from 1Password ([`op`]), or kept for one of rcode's
//! own tools behind a one-use reference ([`refs`]).
pub mod op;
pub mod refs;
pub mod vault;

use crate::{app::AppHandle, cli::environment};
use serde::Deserialize;
use std::{
    collections::BTreeMap,
    fs, io,
    io::Write,
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

/// The folder in rcode's data they are in.
const FOLDER: &str = "secrets";
/// The one for references, beside it.
const REFS: &str = "secret-refs";
/// How long the agent's commands can read one.
const LIFETIME: Duration = Duration::from_secs(24 * 60 * 60);

fn folder(app: &AppHandle) -> PathBuf {
    app.path().data.join(FOLDER)
}

/// Where the references are kept.
pub fn refs_folder(app: &AppHandle) -> PathBuf {
    app.path().data.join(REFS)
}

/// What the person gave: the value, or where 1Password keeps it.
#[derive(Deserialize)]
#[serde(untagged)]
pub enum Source {
    Value(String),
    Reference {
        reference: String,
        /// The 1Password account it's read with.
        account: Option<String>,
    },
}

/// How the agent gets it.
#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Delivery {
    /// A file its commands read.
    #[default]
    File,
    /// A one-use reference for one of rcode's tools.
    SecretRef,
}

/// Keeps what was given, by the name of its field, and returns each file, or
/// each reference with `secretRef`, which only `owner` may use.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_secrets(
    app: AppHandle,
    secrets: BTreeMap<String, Source>,
    delivery: Option<Delivery>,
    owner: Option<refs::Owner>,
) -> Result<BTreeMap<String, String>, String> {
    let (files, refs) = (folder(&app), refs_folder(&app));
    let delivery = delivery.unwrap_or_default();
    crate::app::async_runtime::spawn_blocking(move || {
        let values = resolve(secrets, || environment::get(false))?;
        match delivery {
            Delivery::File => save(&files, &values),
            Delivery::SecretRef => {
                let owner = owner.ok_or("Only a chat can be given a secretRef.")?;
                save_refs(&refs, &values, &owner, SystemTime::now())
            }
        }
    })
    .await
    .map_err(|_| "The secret couldn't be saved.".to_owned())?
}

/// Deletes the ones whose time is over.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sweep_secrets(app: AppHandle) -> Result<(), String> {
    let folders = [folder(&app), refs_folder(&app)];
    crate::app::async_runtime::spawn_blocking(move || {
        let now = SystemTime::now();
        folders.iter().try_for_each(|folder| sweep(folder, now))
    })
    .await
    .map_err(|_| "Old secrets couldn't be deleted.".to_owned())?
    .map_err(|error| error.to_string())
}

/// Says whether a reference can be read, so a typo shows where it's written.
/// What it holds goes nowhere.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn check_secret_reference(source: vault::VaultRef) -> Result<(), String> {
    crate::app::async_runtime::spawn_blocking(move || {
        let source = source.check()?;
        let (_, reference) = op::split(&source.reference).unwrap_or_default();
        op::read(&environment::get(false), &source.account, reference).map(drop)
    })
    .await
    .map_err(|_| "1Password couldn't be asked. Try again.".to_owned())?
}

/// The values, with the references read from 1Password, those of an account
/// together. All are read before any is saved, so nothing is kept when one
/// can't be.
fn resolve(
    secrets: BTreeMap<String, Source>,
    env: impl FnOnce() -> environment::Environment,
) -> Result<BTreeMap<String, String>, String> {
    let mut values = BTreeMap::new();
    let mut by_account: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    for (name, source) in secrets {
        match source {
            Source::Value(value) => {
                values.insert(name, value);
            }
            Source::Reference { reference, account } => {
                let account =
                    account.ok_or("Turn on a 1Password account in Settings → Accounts first.")?;
                by_account
                    .entry(account)
                    .or_default()
                    .push((name, reference));
            }
        }
    }
    if !by_account.is_empty() {
        let env = env();
        for (account, asked) in by_account {
            let references: Vec<_> = asked.iter().map(|(_, one)| one.as_str()).collect();
            let read = op::read_all(&env, &account, &references)?;
            for ((name, reference), value) in asked.iter().zip(read) {
                let value = value.ok_or_else(|| op::unreadable(reference))?;
                values.insert(name.clone(), value);
            }
        }
    }
    match values.iter().find(|(_, value)| value.trim().is_empty()) {
        Some((name, _)) => Err(format!("{name} is empty.")),
        None => Ok(values),
    }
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

fn save_refs(
    folder: &Path,
    secrets: &BTreeMap<String, String>,
    owner: &refs::Owner,
    now: SystemTime,
) -> Result<BTreeMap<String, String>, String> {
    secrets
        .iter()
        .map(|(name, value)| {
            let reference = refs::save(folder, value, owner, now)
                .map_err(|error| format!("The secret couldn't be saved. {error}"))?;
            Ok((name.clone(), reference))
        })
        .collect()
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
        let files = save(
            &folder,
            &typed(&[("email", "a@b.c"), ("password", "hunter2")]),
        )
        .unwrap();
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
    fn nothing_is_kept_when_one_reference_cant_be_read() {
        let secrets = BTreeMap::from([
            ("a".to_owned(), Source::Value("hunter2".into())),
            (
                "b".to_owned(),
                Source::Reference {
                    reference: "op://a/b/c".into(),
                    account: None,
                },
            ),
        ]);
        let unused = || panic!("op isn't needed without an account");
        let error = resolve(secrets, unused).err().unwrap();
        assert!(error.contains("1Password account"));
    }

    #[cfg(unix)]
    #[test]
    fn a_reference_is_read_with_op_and_saved_like_a_value() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        let op = home.path().join("op");
        fs::write(&op, "#!/bin/sh\nprintf 'from-1password'\n").unwrap();
        fs::set_permissions(&op, fs::Permissions::from_mode(0o755)).unwrap();
        let env = environment::Environment::fixture(home.path());
        let secrets = BTreeMap::from([(
            "token".to_owned(),
            Source::Reference {
                reference: "op://Private/GitHub/token".into(),
                account: Some("work".into()),
            },
        )]);
        let values = resolve(secrets, || env).unwrap();
        assert_eq!(values["token"], "from-1password");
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
