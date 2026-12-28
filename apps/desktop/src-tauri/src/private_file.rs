//! JSON files only this user can read, for what lets someone in.
use serde::{Serialize, de::DeserializeOwned};
use std::{fs, io::Write, path::Path};

/// Reads a file, or `None` when there is none yet.
pub fn read<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|error| format!("{} can't be read: {error}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

/// Replaces the file at once, readable only by this user.
pub fn write(path: &Path, content: &impl Serialize) -> Result<(), String> {
    let folder = path.parent().ok_or("rcode has no data folder.")?;
    fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    // Temporary files start out readable only by their owner.
    let mut file = tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
    let json = serde_json::to_vec_pretty(content).map_err(|error| error.to_string())?;
    file.write_all(&json).map_err(|error| error.to_string())?;
    file.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}
