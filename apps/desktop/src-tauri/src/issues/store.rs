//! The keys of the trackers without a CLI, in a file only this user can read.
//! The page sends a key once and never gets it back, and it goes nowhere but
//! to its own tracker. One in 1Password isn't in the file: only its reference
//! is, and the key stays in memory until rcode quits.
use super::{Tracker, TrackerAccount};
use crate::app::AppHandle;
use crate::cli::environment::{self, Environment};
use crate::private_file;
use crate::secrets::{
    op,
    vault::{Vault, VaultRef},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::Duration,
};

static VAULT: LazyLock<Vault> = LazyLock::new(Vault::default);

/// What the person fills in to connect a tracker.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Form {
    /// The key as it was typed, or empty with a `reference`.
    #[serde(default)]
    pub(super) token: String,
    /// Where 1Password keeps the key.
    #[serde(default)]
    reference: Option<VaultRef>,
    /// Jira's site, such as `acme` or `acme.atlassian.net`.
    pub(super) site: Option<String>,
    /// The Atlassian account the token belongs to.
    pub(super) email: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Connection {
    pub(super) host: String,
    pub(super) login: String,
    /// The account's id on the tracker.
    pub(super) id: String,
    pub(super) email: Option<String>,
    /// Never saved with a `reference`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub(super) token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) reference: Option<VaultRef>,
}

impl Form {
    /// The form with its key read from 1Password, and where that is.
    pub(super) fn unlock(self) -> Result<(Self, Option<VaultRef>), String> {
        self.unlock_with(&VAULT, || environment::get(false))
    }

    fn unlock_with(
        mut self,
        vault: &Vault,
        env: impl FnOnce() -> Environment,
    ) -> Result<(Self, Option<VaultRef>), String> {
        let Some(reference) = self.reference.take() else {
            return Ok((self, None));
        };
        let reference = reference.check()?;
        // Headers can have a word before theirs, and these keys go alone.
        if !op::is_reference(&reference.reference) {
            return Err("Use a 1Password reference like op://vault/item/field.".into());
        }
        // The person asks now, so it's read again even if it just failed.
        vault.forget(std::slice::from_ref(&reference), Duration::ZERO);
        self.token = read_key(vault, &env(), &reference)?;
        Ok((self, Some(reference)))
    }
}

fn read_key(vault: &Vault, env: &Environment, reference: &VaultRef) -> Result<String, String> {
    vault
        .read(env, std::slice::from_ref(reference), None)
        .remove(reference)
        .ok_or_else(|| op::unreadable(&reference.reference))
}

/// A refused key read this recently isn't asked for again.
const JUST_READ: Duration = Duration::from_secs(10);

type Saved = BTreeMap<Tracker, Connection>;

impl Connection {
    /// What the page knows of it, which is never the key.
    pub(super) fn account(self, tracker: Tracker) -> TrackerAccount {
        TrackerAccount {
            tracker,
            host: self.host,
            login: self.login,
            email: self.email,
            reference: self.reference,
        }
    }
}

/// Held while the file changes, so two changes can't lose one.
static CHANGING: Mutex<()> = Mutex::new(());

fn path(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_data_dir();
    Ok(folder
        .map_err(|error| error.to_string())?
        .join("issue-trackers.json"))
}

fn read(path: &Path) -> Result<Saved, String> {
    Ok(private_file::read(path)?.unwrap_or_default())
}

/// A tracker's connection at a host, with its key.
pub(super) fn get(
    app: &AppHandle,
    tracker: Tracker,
    host: &str,
) -> Result<Option<Connection>, String> {
    let saved = read(&path(app)?)?.remove(&tracker);
    let Some(mut connection) = saved.filter(|connection| connection.host == host) else {
        return Ok(None);
    };
    if let Some(reference) = &connection.reference {
        connection.token = read_key(&VAULT, &environment::get(false), reference)?;
    }
    Ok(Some(connection))
}

/// Drops a key its tracker refused, since it can have changed in 1Password.
/// Says whether there is one to read again.
pub(super) fn forget_key(app: &AppHandle, tracker: Tracker) -> bool {
    let saved = path(app).and_then(|path| read(&path));
    let reference = saved
        .ok()
        .and_then(|mut saved| saved.remove(&tracker)?.reference);
    if let Some(reference) = &reference {
        VAULT.forget(std::slice::from_ref(reference), JUST_READ);
    }
    reference.is_some()
}

/// Keeps a tracker's connection, or forgets it.
pub(super) fn put(
    app: &AppHandle,
    tracker: Tracker,
    connection: Option<Connection>,
) -> Result<(), String> {
    change(&path(app)?, tracker, connection)
}

fn change(path: &Path, tracker: Tracker, connection: Option<Connection>) -> Result<(), String> {
    let _changing = CHANGING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut saved = read(path)?;
    match connection {
        Some(mut connection) => {
            if connection.reference.is_some() {
                connection.token.clear();
            }
            saved.insert(tracker, connection)
        }
        None => saved.remove(&tracker),
    };
    private_file::write(path, &saved)
}

pub(super) fn list(app: &AppHandle) -> Result<Vec<TrackerAccount>, String> {
    Ok(read(&path(app)?)?
        .into_iter()
        .map(|(tracker, connection)| connection.account(tracker))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_one_key_per_tracker_and_forgets_it() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("issue-trackers.json");
        let connection = |token: &str| Connection {
            host: "linear.app".into(),
            login: "me".into(),
            id: "1".into(),
            email: None,
            token: token.into(),
            reference: None,
        };
        change(&path, Tracker::Linear, Some(connection("one"))).unwrap();
        change(&path, Tracker::Clickup, Some(connection("two"))).unwrap();
        change(&path, Tracker::Linear, Some(connection("three"))).unwrap();
        let saved = read(&path).unwrap();
        assert_eq!(saved[&Tracker::Linear].token, "three");
        assert_eq!(saved.len(), 2);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0);
        }
        change(&path, Tracker::Linear, None).unwrap();
        assert!(!std::fs::read_to_string(&path).unwrap().contains("three"));
    }

    #[cfg(unix)]
    #[test]
    fn a_key_in_1password_is_never_written() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let op = folder.path().join("op");
        let answers = |reply: &str, code: i32| {
            std::fs::write(&op, format!("#!/bin/sh\nprintf '{reply}'\nexit {code}\n")).unwrap();
            std::fs::set_permissions(&op, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        let form = |reference: &str| -> Form {
            serde_json::from_value(serde_json::json!({
                "site": "acme", "email": "a@b.c",
                "reference": {"account": "work", "reference": reference}
            }))
            .unwrap()
        };
        let vault = Vault::default();
        let env = || Environment::fixture(folder.path());

        answers("a locked vault", 1);
        let refused = form("op://v/linear/key").unlock_with(&vault, env);
        assert!(!refused.err().unwrap().contains("a locked vault"));
        // Trying again after unlocking it doesn't wait.
        answers("lin_secret", 0);
        let (form_with_key, reference) =
            form("op://v/linear/key").unlock_with(&vault, env).unwrap();
        assert_eq!(form_with_key.token, "lin_secret");
        assert!(
            form("Bearer op://v/linear/key")
                .unlock_with(&vault, env)
                .is_err()
        );

        let path = folder.path().join("issue-trackers.json");
        let connection = Connection {
            host: "linear.app".into(),
            login: "me".into(),
            id: "1".into(),
            email: None,
            token: form_with_key.token,
            reference,
        };
        change(&path, Tracker::Linear, Some(connection)).unwrap();
        let written = std::fs::read_to_string(&path).unwrap();
        assert!(written.contains("op://v/linear/key") && !written.contains("lin_secret"));
        let saved = read(&path).unwrap().remove(&Tracker::Linear).unwrap();
        assert!(saved.token.is_empty());
        assert_eq!(
            saved.account(Tracker::Linear).reference.unwrap().account,
            "work"
        );
    }
}
