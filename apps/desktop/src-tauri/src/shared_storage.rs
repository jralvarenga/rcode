//! What the window keeps that the chats need too, such as the preferences. The
//! engine has no storage of a browser, and has to follow the same ones
//! (FR-RM-2).
use crate::{app::AppHandle, private_file};
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::{Mutex, PoisonError},
};

const FILE: &str = "shared-storage.json";

/// Reading and writing the file one at a time.
static CHANGING: Mutex<()> = Mutex::new(());

fn path(app: &AppHandle) -> PathBuf {
    app.path().data.join(FILE)
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn load_shared_storage(app: AppHandle) -> Result<BTreeMap<String, String>, String> {
    let _turn = CHANGING.lock().unwrap_or_else(PoisonError::into_inner);
    Ok(private_file::read(&path(&app))?.unwrap_or_default())
}

/// Keeps a value, or forgets it without one.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_shared_storage(
    app: AppHandle,
    key: String,
    value: Option<String>,
) -> Result<(), String> {
    let _turn = CHANGING.lock().unwrap_or_else(PoisonError::into_inner);
    let path = path(&app);
    let mut all: BTreeMap<String, String> = private_file::read(&path)?.unwrap_or_default();
    match value {
        Some(value) => all.insert(key, value),
        None => all.remove(&key),
    };
    private_file::write(&path, &all)
}
