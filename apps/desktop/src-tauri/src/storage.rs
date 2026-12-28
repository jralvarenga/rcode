//! How full the disk is, what rcode keeps on it, and freeing some of that.
use crate::app::AppHandle;
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError, mpsc},
    thread,
    time::Duration,
};

/// A volume that holds rcode's data or a project's folder.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Volume {
    free_bytes: u64,
    total_bytes: u64,
    /// Whether rcode keeps its own data, chats included, on this volume.
    has_data: bool,
}

/// Reads the volumes under rcode's data and the given folders, one entry per
/// volume, rcode's own first. A volume that can't be read is left out.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn disk_space(app: AppHandle, folders: Vec<String>) -> Result<Vec<Volume>, String> {
    let mut paths = vec![data_dir(&app)?];
    paths.extend(
        folders
            .into_iter()
            .map(PathBuf::from)
            .filter(|path| path.is_absolute()),
    );
    crate::app::async_runtime::spawn_blocking(move || volumes(&paths))
        .await
        .map_err(|_| "Disk space couldn't be read.".to_owned())
}

fn volumes(paths: &[PathBuf]) -> Vec<Volume> {
    let mut seen = Vec::new();
    let mut volumes = Vec::new();
    for (index, path) in paths.iter().enumerate() {
        let Some(space) = read_space(path) else {
            continue;
        };
        if seen.contains(&space.device) {
            continue;
        }
        seen.push(space.device);
        volumes.push(Volume {
            free_bytes: space.free,
            total_bytes: space.total,
            has_data: index == 0,
        });
    }
    volumes
}

struct Space {
    device: u64,
    free: u64,
    total: u64,
}

/// Folders whose last read hasn't returned yet.
static PENDING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// A disconnected network folder can hang, so each read gets a second. A
/// folder still hanging from an earlier read is skipped, so polling never
/// piles up stuck threads.
fn read_space(path: &Path) -> Option<Space> {
    {
        let mut pending = PENDING.lock().unwrap_or_else(PoisonError::into_inner);
        if pending.iter().any(|other| other == path) {
            return None;
        }
        pending.push(path.to_owned());
    }
    let (send, receive) = mpsc::channel();
    let path = path.to_owned();
    thread::spawn(move || {
        let space = statvfs(&path);
        PENDING
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|other| other != &path);
        let _ = send.send(space);
    });
    receive.recv_timeout(Duration::from_secs(1)).ok().flatten()
}

#[cfg(unix)]
fn statvfs(path: &Path) -> Option<Space> {
    use std::os::unix::{ffi::OsStrExt, fs::MetadataExt};

    let device = fs::metadata(path).ok()?.dev();
    let path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: `statvfs` only writes into the zeroed struct it is given.
    let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(path.as_ptr(), &mut stats) } != 0 {
        return None;
    }
    #[allow(clippy::unnecessary_cast)]
    let (block, blocks, available) = (
        stats.f_frsize as u64,
        stats.f_blocks as u64,
        stats.f_bavail as u64,
    );
    let total = blocks.checked_mul(block)?;
    let free = available.checked_mul(block)?.min(total);
    (total > 0).then_some(Space {
        device: device as u64,
        free,
        total,
    })
}

#[cfg(not(unix))]
fn statvfs(_path: &Path) -> Option<Space> {
    None
}

/// What rcode keeps in its data folder, in bytes on disk.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StorageUsage {
    /// The chat database with its journal.
    history_bytes: u64,
    /// Deleted chats' space the database still holds, freed by compacting.
    reclaimable_bytes: u64,
    attachment_bytes: u64,
    /// Where agents work in chats without a project.
    chat_folder_bytes: u64,
    /// Context maps and the model price list, both made again when needed.
    cache_bytes: u64,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn storage_usage(app: AppHandle) -> Result<StorageUsage, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        let data = data_dir(&app)?;
        let history_bytes = ["rcode.db", "rcode.db-wal", "rcode.db-shm"]
            .iter()
            .map(|name| size(&data.join(name)))
            .sum();
        Ok(StorageUsage {
            history_bytes,
            reclaimable_bytes: crate::history::reclaimable_bytes(&app)?,
            attachment_bytes: size(&data.join("attachments")),
            chat_folder_bytes: size(&data.join("chats")),
            cache_bytes: CACHES.iter().map(|name| size(&data.join(name))).sum(),
        })
    })
    .await
    .map_err(|_| "Storage couldn't be read.".to_owned())?
}

/// The folders in rcode's data that it can always make again.
const CACHES: [&str; 2] = ["context", "usage"];

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Clear {
    /// Context maps and the price list. Maps are built again right away.
    Caches,
    /// Gives deleted chats' space in the database back to the disk.
    History,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn clear_storage(app: AppHandle, target: Clear) -> Result<(), String> {
    crate::app::async_runtime::spawn_blocking(move || match target {
        Clear::Caches => {
            let data = data_dir(&app)?;
            crate::context_maps::clear(&app, &data.join("context"))?;
            remove(&data.join("usage"))
        }
        Clear::History => crate::history::compact(&app),
    })
    .await
    .map_err(|_| "Storage couldn't be cleared.".to_owned())?
}

pub(crate) fn remove(path: &Path) -> Result<(), String> {
    match fs::remove_dir_all(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            Err(format!("Some files couldn't be deleted. {error}"))
        }
        _ => Ok(()),
    }
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|error| error.to_string())
}

/// What a file or folder takes on disk, without following links.
fn size(path: &Path) -> u64 {
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return 0;
    };
    let own = allocated(&metadata);
    if !metadata.is_dir() {
        return own;
    }
    let Ok(entries) = fs::read_dir(path) else {
        return own;
    };
    own + entries
        .filter_map(Result::ok)
        .map(|entry| size(&entry.path()))
        .sum::<u64>()
}

#[cfg(unix)]
fn allocated(metadata: &fs::Metadata) -> u64 {
    use std::os::unix::fs::MetadataExt;
    metadata.blocks() * 512
}

#[cfg(not(unix))]
fn allocated(metadata: &fs::Metadata) -> u64 {
    metadata.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn one_entry_per_volume_with_data_first() {
        let folder = tempfile::tempdir().unwrap();
        let inner = folder.path().join("project");
        fs::create_dir(&inner).unwrap();
        let found = volumes(&[folder.path().to_owned(), inner]);
        assert_eq!(found.len(), 1);
        assert!(found[0].has_data);
        assert!(found[0].free_bytes <= found[0].total_bytes);
    }

    #[cfg(unix)]
    #[test]
    fn missing_folders_are_left_out() {
        let folder = tempfile::tempdir().unwrap();
        let gone = folder.path().join("gone");
        let found = volumes(&[gone, folder.path().to_owned()]);
        assert_eq!(found.len(), 1);
        assert!(!found[0].has_data);
    }

    #[test]
    fn sizes_add_up_without_following_links() {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join("inner")).unwrap();
        fs::write(folder.path().join("inner/a"), vec![1; 10_000]).unwrap();
        assert!(size(folder.path()) >= 10_000);
        assert_eq!(size(&folder.path().join("missing")), 0);
    }
}
