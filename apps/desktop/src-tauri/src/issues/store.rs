//! The keys of the trackers without a CLI, in a file only this user can read.
//! The page sends a key once and never gets it back, and it goes nowhere but
//! to its own tracker.
use super::{Tracker, TrackerAccount};
use crate::app::AppHandle;
use crate::private_file;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::Mutex,
};

/// What the person fills in to connect a tracker.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Form {
    pub(super) token: String,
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
    pub(super) token: String,
}

type Saved = BTreeMap<Tracker, Connection>;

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

pub(super) fn get(app: &AppHandle, tracker: Tracker) -> Result<Option<Connection>, String> {
    Ok(read(&path(app)?)?.remove(&tracker))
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
        Some(connection) => saved.insert(tracker, connection),
        None => saved.remove(&tracker),
    };
    private_file::write(path, &saved)
}

pub(super) fn list(app: &AppHandle) -> Result<Vec<TrackerAccount>, String> {
    Ok(read(&path(app)?)?
        .into_iter()
        .map(|(tracker, Connection { host, login, .. })| TrackerAccount {
            tracker,
            host,
            login,
        })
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
}
