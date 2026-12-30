//! Images that T3 Code's apps show in a reply or a file browser, by the
//! addresses `assets.createUrl` gives them (`/api/assets/<token>/<name>`).
//! The apps load them without a credential, so the address is one: a random
//! token for one file, which only the connection that asked for it made, and
//! which ends with that connection or after a few minutes. Only PNG, JPEG,
//! GIF and WebP are served, told by their bytes, never SVG or anything that
//! could run.
use super::{
    Remote,
    hub::{Hub, lock, now},
};
use crate::app::{AppHandle, State};
use axum::{
    body::Body,
    extract::{Path as Route, State as Shared},
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    io::Read as _,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

/// Long enough to load a long chat's images, short enough that an address
/// copied out of an app soon means nothing.
const LIFETIME_MS: i64 = 10 * 60 * 1000;
/// One connection's addresses. The oldest go first.
const MOST_PER_CONNECTION: usize = 512;
/// The largest image T3 Code's apps take.
pub const LARGEST_IMAGE: u64 = 10 * 1024 * 1024;
/// Nothing in an image runs, and nothing loads from it.
const IMAGE_POLICY: &str = "default-src 'none'; sandbox";

struct Asset {
    connection: u64,
    path: PathBuf,
    expires_at: i64,
}

/// The addresses that were given out, by the SHA-256 of their tokens.
#[derive(Default)]
pub struct Assets {
    given: Mutex<HashMap<String, Asset>>,
}

fn digest(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

impl Assets {
    /// A new token for one file, for one connection.
    pub fn mint(&self, connection: u64, path: PathBuf, at: i64) -> Result<(String, i64), String> {
        let mut random = [0u8; 32];
        getrandom::fill(&mut random).map_err(|error| error.to_string())?;
        let token = URL_SAFE_NO_PAD.encode(random);
        let expires_at = at + LIFETIME_MS;
        let mut given = lock(&self.given);
        given.retain(|_, asset| asset.expires_at > at);
        let mut own: Vec<(String, i64)> = given
            .iter()
            .filter(|(_, asset)| asset.connection == connection)
            .map(|(key, asset)| (key.clone(), asset.expires_at))
            .collect();
        if own.len() >= MOST_PER_CONNECTION {
            own.sort_by_key(|(_, expires_at)| *expires_at);
            for (key, _) in own.iter().take(own.len() + 1 - MOST_PER_CONNECTION) {
                given.remove(key);
            }
        }
        given.insert(
            digest(&token),
            Asset {
                connection,
                path,
                expires_at,
            },
        );
        Ok((token, expires_at))
    }

    /// The file of a token that hasn't ended, and the connection it's for.
    fn find(&self, token: &str, at: i64) -> Option<(u64, PathBuf)> {
        let given = lock(&self.given);
        let asset = given.get(&digest(token))?;
        (asset.expires_at > at).then(|| (asset.connection, asset.path.clone()))
    }

    /// Ends every address of a connection that went.
    pub fn forget(&self, connection: u64) {
        lock(&self.given).retain(|_, asset| asset.connection != connection);
    }
}

/// Whether bytes start like an image the apps can show, and which.
pub fn image_type(bytes: &[u8]) -> Option<&'static str> {
    super::guests::image_type(bytes)
}

/// Reads an image whole, or says why not. A link isn't followed, so the
/// file is the one that was checked.
fn read_image(path: &Path) -> Result<(Vec<u8>, &'static str), String> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    }
    let file = options
        .open(path)
        .map_err(|_| "The image isn't there anymore.".to_owned())?;
    let about = file.metadata().map_err(|error| error.to_string())?;
    if !about.is_file() {
        return Err("This isn't an image.".into());
    }
    if about.len() > LARGEST_IMAGE {
        return Err("The image is larger than 10 MB.".into());
    }
    let mut bytes = Vec::new();
    file.take(LARGEST_IMAGE + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > LARGEST_IMAGE {
        return Err("The image is larger than 10 MB.".into());
    }
    let kind = image_type(&bytes[..bytes.len().min(16)])
        .ok_or("Only PNG, JPEG, GIF and WebP images can be shown.")?;
    Ok((bytes, kind))
}

/// Answers `GET /api/assets/<token>/<name>`. The name is only for the app.
pub async fn serve(
    Shared(hub): Shared<Arc<Hub>>,
    Route((token, _name)): Route<(String, String)>,
) -> Response {
    let Some((connection, path)) = hub.assets.find(&token, now()) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !hub.is_connected(connection) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let read = tokio::task::spawn_blocking(move || read_image(&path)).await;
    let Ok(Ok((bytes, kind))) = read else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut response = Response::new(Body::from(bytes));
    let headers = response.headers_mut();
    for (name, value) in [
        (header::CONTENT_TYPE, kind),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::CONTENT_SECURITY_POLICY, IMAGE_POLICY),
        (header::CONTENT_DISPOSITION, "inline"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::CACHE_CONTROL, "private, no-store"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

/// What a device asked to see, once the page checked that it may.
#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AssetSource {
    /// A file of a message, by the name of the chat's copy of it.
    Attachment { chat_id: String, saved: String },
    /// A file a reply names, among the chat's folders and its attachments,
    /// as a reply on this computer finds it.
    Reply {
        chat_id: String,
        folder: Option<String>,
        other_folders: Vec<String>,
        path: String,
        reads_ignored: bool,
    },
    /// A file of a checkout rcode lists.
    Workspace {
        folder: String,
        path: String,
        reads_ignored: bool,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetUrl {
    pub relative_url: String,
    pub expires_at: i64,
    /// The file's name, for the address.
    pub name: String,
}

/// The file a source names, or why a device can't see it.
fn find_source(app: &AppHandle, source: AssetSource) -> Result<PathBuf, String> {
    match source {
        AssetSource::Attachment { chat_id, saved } => {
            crate::agents::sessions::attachment_file(app, &chat_id, &saved)
        }
        AssetSource::Reply {
            chat_id,
            folder,
            other_folders,
            path,
            reads_ignored,
        } => {
            let (real, folders) = crate::agents::sessions::reply_image(
                app,
                &chat_id,
                folder,
                &other_folders,
                &path,
            )?;
            check_reply_image(&real, &folders, reads_ignored)?;
            Ok(real)
        }
        AssetSource::Workspace {
            folder,
            path,
            reads_ignored,
        } => workspace_image(&folder, &path, reads_ignored),
    }
}

/// Holds an image a reply names to the rules of the file browser in each of
/// the chat's folders it's in: nothing of git's own, and nothing git ignores
/// unless the device may see that.
fn check_reply_image(real: &Path, folders: &[PathBuf], reads_ignored: bool) -> Result<(), String> {
    let named = real.to_str().ok_or("This file's name can't be read.")?;
    for folder in folders {
        let is_inside = folder
            .canonicalize()
            .is_ok_and(|folder| real.starts_with(folder));
        if is_inside {
            let folder = folder.to_str().ok_or("This folder's name can't be read.")?;
            workspace_image(folder, named, reads_ignored)?;
        }
    }
    Ok(())
}

fn workspace_image(folder: &str, path: &str, reads_ignored: bool) -> Result<PathBuf, String> {
    use crate::checkouts::files;
    let top = files::open_root(folder)?;
    let named = files::relative(folder, &top, path, true)?;
    let real = files::real_inside(&top, &named)?;
    if !reads_ignored {
        let relative = real
            .strip_prefix(&top)
            .ok()
            .and_then(|rest| rest.to_str())
            .map(|rest| rest.replace(std::path::MAIN_SEPARATOR, "/"))
            .ok_or("This file's name can't be read.")?;
        if !files::ignored(&top, &[(relative, false)])?.is_empty() {
            return Err(
                "Git ignores this file, so only a device that may use terminals can see it.".into(),
            );
        }
    }
    Ok(real)
}

/// A name that is safe in an address and never `.` or `..`.
fn address_name(path: &Path) -> String {
    let name: String = path
        .file_name()
        .map(|name| name.to_string_lossy())
        .unwrap_or_default()
        .chars()
        .take(100)
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || "._-".contains(ch) {
                ch
            } else {
                '-'
            }
        })
        .collect();
    if name.trim_matches('.').is_empty() {
        "image".into()
    } else {
        name
    }
}

/// Checks that a file is an image a device may see, and gives its address,
/// for this connection only.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remote_asset(
    app: AppHandle,
    state: State<'_, Remote>,
    connection: u64,
    source: AssetSource,
) -> Result<AssetUrl, String> {
    let hub = super::hub(&app, &state).await?;
    let path = {
        let app = app.clone();
        tokio::task::spawn_blocking(move || {
            let path = find_source(&app, source)?;
            read_image(&path)?;
            Ok::<_, String>(path)
        })
        .await
        .map_err(|_| "The image couldn't be read. Try again.".to_owned())??
    };
    if !hub.is_connected(connection) {
        return Err("This device isn't connected anymore.".into());
    }
    let name = address_name(&path);
    let (token, expires_at) = hub.assets.mint(connection, path, now())?;
    Ok(AssetUrl {
        relative_url: format!("/api/assets/{token}/{name}"),
        expires_at,
        name,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_works_for_its_time_only() {
        let assets = Assets::default();
        let (token, expires_at) = assets.mint(1, PathBuf::from("/a.png"), 1000).unwrap();
        assert_eq!(expires_at, 1000 + LIFETIME_MS);
        assert_eq!(
            assets.find(&token, 2000),
            Some((1, PathBuf::from("/a.png")))
        );
        assert_eq!(assets.find(&token, expires_at), None);
        assert_eq!(assets.find("guess", 2000), None);
    }

    #[test]
    fn tokens_are_long_random_and_unlike() {
        let assets = Assets::default();
        let (one, _) = assets.mint(1, PathBuf::from("/a.png"), 0).unwrap();
        let (two, _) = assets.mint(1, PathBuf::from("/a.png"), 0).unwrap();
        assert_ne!(one, two);
        assert_eq!(one.len(), 43);
        assert!(
            one.chars()
                .all(|ch| ch.is_ascii_alphanumeric() || "-_".contains(ch))
        );
        // Only a digest is kept, never the token.
        assert!(!lock(&assets.given).contains_key(&one));
    }

    #[test]
    fn a_connection_that_went_takes_its_tokens() {
        let assets = Assets::default();
        let (mine, _) = assets.mint(1, PathBuf::from("/a.png"), 0).unwrap();
        let (theirs, _) = assets.mint(2, PathBuf::from("/b.png"), 0).unwrap();
        assets.forget(1);
        assert_eq!(assets.find(&mine, 1), None);
        assert!(assets.find(&theirs, 1).is_some());
    }

    #[test]
    fn one_connection_keeps_a_bounded_number() {
        let assets = Assets::default();
        let first = assets.mint(1, PathBuf::from("/0.png"), 0).unwrap().0;
        for index in 1..=MOST_PER_CONNECTION {
            assets
                .mint(1, PathBuf::from(format!("/{index}.png")), index as i64)
                .unwrap();
        }
        assert_eq!(assets.find(&first, 1), None);
        assert_eq!(lock(&assets.given).len(), MOST_PER_CONNECTION);
    }

    #[test]
    fn names_are_safe_in_an_address() {
        assert_eq!(
            address_name(Path::new("/x/My shot (1).png")),
            "My-shot--1-.png"
        );
        assert_eq!(address_name(Path::new("/x/..")), "image");
        assert_eq!(address_name(Path::new("/")), "image");
        assert_eq!(address_name(Path::new("/x/ü.png")), "-.png");
    }

    #[cfg(unix)]
    #[test]
    fn only_raster_images_are_read_and_links_are_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let png = dir.path().join("a.png");
        std::fs::write(&png, b"\x89PNG\r\n\x1a\nrest").unwrap();
        assert_eq!(read_image(&png).unwrap().1, "image/png");
        let svg = dir.path().join("b.png");
        std::fs::write(&svg, b"<svg onload=alert(1)>").unwrap();
        assert!(read_image(&svg).is_err());
        let html = dir.path().join("c.gif");
        std::fs::write(&html, b"<html><script>").unwrap();
        assert!(read_image(&html).is_err());
        let link = dir.path().join("d.png");
        std::os::unix::fs::symlink(&png, &link).unwrap();
        assert!(read_image(&link).is_err());
        let large = dir.path().join("e.png");
        let mut bytes = b"\x89PNG\r\n\x1a\n".to_vec();
        bytes.resize(LARGEST_IMAGE as usize + 1, 0);
        std::fs::write(&large, bytes).unwrap();
        assert!(read_image(&large).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn workspace_images_stay_inside_their_folder() {
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().canonicalize().unwrap();
        std::fs::write(folder.join("shot.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.png"), folder.join("out.png"))
            .unwrap();
        let text = folder.to_string_lossy();
        assert!(workspace_image(&text, "shot.png", false).is_ok());
        assert!(workspace_image(&text, "../secret.png", false).is_err());
        assert!(workspace_image(&text, "out.png", false).is_err());
        let absolute = outside.path().join("secret.png");
        assert!(workspace_image(&text, &absolute.to_string_lossy(), false).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_reply_shows_no_more_than_the_file_browser() {
        const PNG: &[u8] = b"\x89PNG\r\n\x1a\n";
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().canonicalize().unwrap();
        let made = std::process::Command::new("git")
            .args(["init", "--quiet"])
            .current_dir(&folder)
            .status()
            .unwrap();
        assert!(made.success());
        std::fs::create_dir(folder.join("secrets")).unwrap();
        std::fs::write(folder.join(".gitignore"), "secrets/\n").unwrap();
        for name in ["shot.png", "secrets/codes.png", ".git/kept.png"] {
            std::fs::write(folder.join(name), PNG).unwrap();
        }
        let folders = [folder.clone()];
        let check = |name: &str, reads_ignored| {
            check_reply_image(&folder.join(name), &folders, reads_ignored).is_ok()
        };
        assert!(check("shot.png", false));
        assert!(!check("secrets/codes.png", false));
        assert!(check("secrets/codes.png", true));
        assert!(!check(".git/kept.png", true));
        // One of rcode's own copies comes without folders.
        assert!(check_reply_image(&folder.join("shot.png"), &[], false).is_ok());
    }
}
