//! The files of a checkout, for the file browser of T3 Code's apps (FR-RM-1):
//! a folder's entries, a search by name, and reading and writing one file.
//! The limits follow T3 Code's `WorkspaceEntries` and `WorkspaceFileSystem`,
//! and the rules are stricter: nothing outside the folder is ever reached,
//! through `..`, an absolute path or a link, and nothing of git's own.
use super::{READ_TIMEOUT, holds_home, root_of, run};
use crate::workspaces::blocking;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{self, Read as _, Write as _},
    path::{Component, Path, PathBuf},
};

/// A file is read this far, like T3 Code does.
pub const LARGEST_READ: u64 = 1024 * 1024;
/// What a save may write, and what it compares before writing.
const LARGEST_WRITE: usize = 8 * 1024 * 1024;
const MOST_IN_FOLDER: usize = 5000;
const MOST_FILES: usize = 100_000;
const LONGEST_PATH: usize = 4096;
const DEEPEST: usize = 32;
/// The kinds of image a search for images finds.
const IMAGES: [&str; 5] = ["png", "jpg", "jpeg", "gif", "webp"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    File,
    Directory,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: String,
    pub kind: Kind,
    /// Whether git ignores it, which is where secrets are.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub is_ignored: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entries {
    pub entries: Vec<Entry>,
    pub is_cut: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Contents {
    Text {
        path: String,
        text: String,
        size: u64,
        is_cut: bool,
    },
    /// The exact bytes, as base64.
    Bytes {
        path: String,
        base64: String,
        size: u64,
        is_cut: bool,
    },
    /// Not text, so only its bytes can be read.
    Binary { path: String },
    /// There is nothing there, which the app said was fine.
    Missing { path: String },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadRequest {
    pub path: String,
    #[serde(default)]
    pub is_base64: bool,
    #[serde(default)]
    pub allows_missing: bool,
    /// Whether files git ignores may be read. Only a device that may use
    /// terminals, which can read them anyway, gets them.
    #[serde(default)]
    pub reads_ignored: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteRequest {
    pub path: String,
    pub contents: String,
    #[serde(default)]
    pub is_base64: bool,
    /// The texts it may replace, by `revision`. Missing, it replaces any.
    pub if_revisions: Option<Vec<String>>,
    #[serde(default)]
    pub writes_ignored: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Written {
    Saved {
        path: String,
    },
    /// The file isn't what the app last read anymore.
    Changed {
        path: String,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    pub query: String,
    pub limit: usize,
    pub kind: Option<Kind>,
    #[serde(default)]
    pub images_only: bool,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn workspace_entries(
    folder: String,
    directory: Option<String>,
) -> Result<Entries, String> {
    blocking(move || entries(&folder, directory.as_deref())).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn search_workspace(folder: String, request: SearchRequest) -> Result<Entries, String> {
    blocking(move || search(&folder, &request)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn read_workspace_file(folder: String, request: ReadRequest) -> Result<Contents, String> {
    blocking(move || read_file(&folder, &request)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn write_workspace_file(
    folder: String,
    request: WriteRequest,
) -> Result<Written, String> {
    blocking(move || write_file(&folder, &request)).await
}

/// The folder as it really is. Never one that holds the home folder, which
/// has everything of the person in it.
pub(crate) fn open_root(folder: &str) -> Result<PathBuf, String> {
    let gone = || "This folder doesn't exist anymore.".to_owned();
    let path = Path::new(folder);
    if !path.is_absolute() {
        return Err(gone());
    }
    let top = path.canonicalize().map_err(|_| gone())?;
    if !top.is_dir() {
        return Err(gone());
    }
    if holds_home(&top, crate::terminals::home().as_deref()) {
        return Err("Your home folder isn't a project.".into());
    }
    Ok(top)
}

fn is_git_name(name: &std::ffi::OsStr) -> bool {
    name.eq_ignore_ascii_case(".git")
}

/// A path the app named, relative to the folder. Only plain names count:
/// no `..`, no root, nothing of git's own. An absolute one is taken only
/// when it's inside the folder, as it was named or as it really is.
pub(crate) fn relative(
    folder: &str,
    top: &Path,
    path: &str,
    allows_absolute: bool,
) -> Result<PathBuf, String> {
    let outside = || format!("{} isn't in this folder.", name_of(path));
    if path.is_empty() || path.len() > LONGEST_PATH || path.contains('\0') {
        return Err(outside());
    }
    let mut path = path;
    while let Some(rest) = path.strip_prefix("./") {
        path = rest;
    }
    let named = Path::new(path);
    let named = if named.is_absolute() {
        if !allows_absolute {
            return Err(outside());
        }
        named
            .strip_prefix(folder)
            .or_else(|_| named.strip_prefix(top))
            .map_err(|_| outside())?
    } else {
        named
    };
    let is_plain = named.components().next().is_some()
        && named
            .components()
            .all(|part| matches!(part, Component::Normal(name) if !is_git_name(name)));
    if !is_plain {
        return Err(outside());
    }
    Ok(named.to_path_buf())
}

fn name_of(path: &str) -> String {
    Path::new(path).file_name().map_or_else(
        || path.to_owned(),
        |name| name.to_string_lossy().into_owned(),
    )
}

/// Where a path really is, which must be inside the folder and outside git's
/// own folders, whatever links it went through.
pub(crate) fn real_inside(top: &Path, relative: &Path) -> Result<PathBuf, String> {
    let shown = relative.to_string_lossy();
    let real = top
        .join(relative)
        .canonicalize()
        .map_err(|_| format!("{} isn't in this folder.", name_of(&shown)))?;
    let inside = real
        .strip_prefix(top)
        .ok()
        .is_some_and(|rest| !rest.components().any(|part| is_git_name(part.as_os_str())));
    if inside {
        Ok(real)
    } else {
        Err(format!("{} isn't in this folder.", name_of(&shown)))
    }
}

/// `a/b` with forward slashes, or `None` for a name that isn't UTF-8.
fn slashed(path: &Path) -> Option<String> {
    let parts: Option<Vec<&str>> = path
        .components()
        .map(|part| part.as_os_str().to_str())
        .collect();
    Some(parts?.join("/"))
}

/// Which files git ignores among `paths`, relative to the folder as it
/// really is. A clone inside the project decides for its own files, unless
/// the project ignores the whole clone. What git can't answer counts as
/// ignored.
pub(crate) fn ignored(top: &Path, paths: &[(String, bool)]) -> Result<HashSet<String>, String> {
    let top_text = top.to_string_lossy();
    let is_repository = root_of(&top_text)?.is_some();
    let mut asked: HashMap<PathBuf, Vec<(String, String)>> = HashMap::new();
    let mut found = HashSet::new();
    for (path, is_directory) in paths {
        let parts: Vec<&str> = path.split('/').collect();
        // The repositories around it, the outermost first. A folder that is a
        // repository's own top is judged by the one around it.
        let tops: Vec<usize> = is_repository
            .then_some(0)
            .into_iter()
            .chain((1..parts.len()).filter(|&depth| {
                top.join(parts[..depth].join("/"))
                    .join(".git")
                    .symlink_metadata()
                    .is_ok()
            }))
            .collect();
        for (index, &depth) in tops.iter().enumerate() {
            // The innermost says about the path itself, and each of the others
            // about the repository inside it, which knows nothing of that.
            let asked_as = match tops.get(index + 1) {
                Some(&inner) => format!("{}/", parts[depth..inner].join("/")),
                None if *is_directory => format!("{}/", parts[depth..].join("/")),
                None => parts[depth..].join("/"),
            };
            asked
                .entry(top.join(parts[..depth].join("/")))
                .or_default()
                .push((path.clone(), asked_as));
        }
    }
    for (repository, paths) in asked {
        // `./` keeps a name that starts with `:` from being pathspec magic.
        let input: String = paths
            .iter()
            .map(|(_, asked_as)| format!("./{asked_as}\0"))
            .collect();
        let result = run(
            &repository.to_string_lossy(),
            &[
                "-c",
                "core.fsmonitor=false",
                "check-ignore",
                "--no-index",
                "-z",
                "--stdin",
            ],
            READ_TIMEOUT,
            Some(&input),
        )?;
        match result.status.and_then(|status| status.code()) {
            Some(0) => {
                let named: HashSet<String> = result
                    .text()
                    .split('\0')
                    .filter(|name| !name.is_empty())
                    .map(|name| name.trim_start_matches("./").to_owned())
                    .collect();
                for (path, asked_as) in paths {
                    if named.contains(asked_as.as_str())
                        || named.contains(asked_as.trim_end_matches('/'))
                    {
                        found.insert(path);
                    }
                }
            }
            Some(1) => {}
            _ => found.extend(paths.into_iter().map(|(path, _)| path)),
        }
    }
    Ok(found)
}

fn is_ignored(top: &Path, real: &Path, is_directory: bool) -> Result<bool, String> {
    let Some(path) = real.strip_prefix(top).ok().and_then(slashed) else {
        return Ok(true);
    };
    if path.is_empty() {
        return Ok(false);
    }
    Ok(ignored(top, &[(path, is_directory)])?
        .into_iter()
        .next()
        .is_some())
}

/// The entries of one folder, or of the whole checkout without one.
pub fn entries(folder: &str, directory: Option<&str>) -> Result<Entries, String> {
    let top = open_root(folder)?;
    let Some(directory) = directory else {
        let (files, is_cut) = all_files(&top)?;
        let mut folders = HashSet::new();
        for file in &files {
            let mut parent = Path::new(file).parent();
            while let Some(above) = parent.filter(|above| !above.as_os_str().is_empty()) {
                if !folders.insert(above.to_string_lossy().into_owned()) {
                    break;
                }
                parent = above.parent();
            }
        }
        let mut entries: Vec<Entry> = folders
            .into_iter()
            .map(|path| Entry {
                path,
                kind: Kind::Directory,
                is_ignored: false,
            })
            .chain(files.into_iter().map(|path| Entry {
                path,
                kind: Kind::File,
                is_ignored: false,
            }))
            .collect();
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        return Ok(Entries { entries, is_cut });
    };
    let (named, real) = if directory.is_empty() || directory == "." {
        (PathBuf::new(), top.clone())
    } else {
        let named = relative(folder, &top, directory, true)?;
        let real = real_inside(&top, &named)?;
        (named, real)
    };
    if !real.is_dir() {
        return Err(format!("{directory} isn't a folder."));
    }
    let prefix = slashed(&named).ok_or("This folder's name can't be read.")?;
    let mut entries = Vec::new();
    let mut reals = Vec::new();
    let mut is_cut = false;
    let children =
        fs::read_dir(&real).map_err(|error| format!("{directory} couldn't be read. {error}"))?;
    for child in children.flatten() {
        let name = child.file_name();
        let Some(name) = name
            .to_str()
            .filter(|name| !is_git_name(std::ffi::OsStr::new(name)))
        else {
            continue;
        };
        let Ok(kind) = child.file_type() else {
            continue;
        };
        let at = real.join(name);
        let kind = if kind.is_dir() {
            Kind::Directory
        } else if kind.is_file() {
            Kind::File
        } else if kind.is_symlink() {
            // A link counts only when it leads into the folder, and never to a
            // folder above, which would go round forever.
            let Ok(target) = real_inside(&top, at.strip_prefix(&top).unwrap_or(&at)) else {
                continue;
            };
            if target.is_dir() && !real.starts_with(&target) {
                Kind::Directory
            } else if target.is_file() {
                Kind::File
            } else {
                continue;
            }
        } else {
            continue;
        };
        if entries.len() >= MOST_IN_FOLDER {
            is_cut = true;
            break;
        }
        let path = if prefix.is_empty() {
            name.to_owned()
        } else {
            format!("{prefix}/{name}")
        };
        let target = at.canonicalize().unwrap_or(at);
        reals.push(target.strip_prefix(&top).ok().and_then(slashed));
        entries.push(Entry {
            path,
            kind,
            is_ignored: false,
        });
    }
    let asked: Vec<(String, bool)> = reals
        .iter()
        .zip(&entries)
        .filter_map(|(real, entry)| Some((real.clone()?, entry.kind == Kind::Directory)))
        .collect();
    let found = ignored(&top, &asked)?;
    for (real, entry) in reals.iter().zip(entries.iter_mut()) {
        entry.is_ignored = real.as_ref().is_none_or(|real| found.contains(real));
    }
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(Entries { entries, is_cut })
}

/// Every file of the checkout that git doesn't ignore, or every file of a
/// folder without git. Never what is in `.git`.
fn all_files(top: &Path) -> Result<(Vec<String>, bool), String> {
    let text = top.to_string_lossy();
    let mut files = Vec::new();
    let mut is_cut = false;
    if root_of(&text)?.is_some() {
        let listed = run(
            &text,
            &[
                "-c",
                "core.fsmonitor=false",
                "ls-files",
                "-z",
                "--cached",
                "--others",
                "--exclude-standard",
            ],
            READ_TIMEOUT,
            None,
        )?;
        if !listed.success() {
            return Err("Git couldn't list the files.".into());
        }
        let mut seen = HashSet::new();
        for path in String::from_utf8_lossy(&listed.stdout).split('\0') {
            // An untracked repository inside is listed as its folder.
            if path.is_empty() || path.ends_with('/') || !seen.insert(path) {
                continue;
            }
            let named = Path::new(path);
            if named.components().any(|part| is_git_name(part.as_os_str())) {
                continue;
            }
            // A file that was deleted is still in the index, and a submodule is
            // a folder.
            let is_file = top
                .join(named)
                .symlink_metadata()
                .is_ok_and(|about| about.is_file() || about.is_symlink());
            if !is_file {
                continue;
            }
            if files.len() >= MOST_FILES {
                is_cut = true;
                break;
            }
            files.push(path.to_owned());
        }
    } else {
        let mut waiting = vec![(top.to_path_buf(), 0)];
        'walk: while let Some((folder, depth)) = waiting.pop() {
            let Ok(children) = fs::read_dir(&folder) else {
                continue;
            };
            for child in children.flatten() {
                let name = child.file_name();
                if is_git_name(&name) {
                    continue;
                }
                let Ok(kind) = child.file_type() else {
                    continue;
                };
                let at = folder.join(&name);
                if kind.is_dir() {
                    if depth < DEEPEST {
                        waiting.push((at, depth + 1));
                    }
                } else if kind.is_file() || kind.is_symlink() {
                    let Some(path) = at.strip_prefix(top).ok().and_then(slashed) else {
                        continue;
                    };
                    if files.len() >= MOST_FILES {
                        is_cut = true;
                        break 'walk;
                    }
                    files.push(path);
                }
            }
        }
    }
    Ok((files, is_cut))
}

/// Files and folders whose path has the query in it, the closest first.
pub fn search(folder: &str, request: &SearchRequest) -> Result<Entries, String> {
    let limit = request.limit.clamp(1, 200);
    let query = request
        .query
        .trim()
        .trim_start_matches('@')
        .trim_start_matches("./")
        .trim_start_matches('/')
        .to_lowercase();
    let mut found: Vec<(usize, Entry)> = entries(folder, None)?
        .entries
        .into_iter()
        .filter(|entry| request.kind.is_none_or(|kind| kind == entry.kind))
        .filter(|entry| {
            !request.images_only
                || (entry.kind == Kind::File
                    && Path::new(&entry.path)
                        .extension()
                        .and_then(std::ffi::OsStr::to_str)
                        .is_some_and(|extension| {
                            IMAGES.contains(&extension.to_ascii_lowercase().as_str())
                        }))
        })
        .filter_map(|entry| Some((score(&entry.path, &query)?, entry)))
        .collect();
    found.sort_by(|(a, one), (b, other)| {
        a.cmp(b)
            .then(one.path.len().cmp(&other.path.len()))
            .then(one.path.cmp(&other.path))
    });
    let is_cut = found.len() > limit;
    Ok(Entries {
        entries: found
            .into_iter()
            .take(limit)
            .map(|(_, entry)| entry)
            .collect(),
        is_cut,
    })
}

/// How well a path matches, lower being better, or `None` when it doesn't.
fn score(path: &str, query: &str) -> Option<usize> {
    if query.is_empty() {
        return Some(0);
    }
    let path = path.to_lowercase();
    let name = path.rsplit('/').next().unwrap_or(&path);
    if name == query {
        return Some(0);
    }
    if name.starts_with(query) {
        return Some(1);
    }
    if name.contains(query) {
        return Some(2);
    }
    if path.contains(query) {
        return Some(3);
    }
    // Its letters in order, the closer together the better.
    let mut letters = query.chars().filter(|letter| !letter.is_whitespace());
    let mut wanted = letters.next();
    let (mut first, mut last) = (None, 0);
    for (at, letter) in path.chars().enumerate() {
        if Some(letter) == wanted {
            first.get_or_insert(at);
            last = at;
            wanted = letters.next();
            if wanted.is_none() {
                break;
            }
        }
    }
    if wanted.is_some() {
        return None;
    }
    Some(4 + last - first.unwrap_or(0))
}

#[cfg(unix)]
fn open_options() -> fs::OpenOptions {
    use std::os::unix::fs::OpenOptionsExt as _;
    let mut options = fs::OpenOptions::new();
    // A pipe would never end, and a link swapped in meanwhile isn't followed.
    options.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
    options
}

#[cfg(not(unix))]
fn open_options() -> fs::OpenOptions {
    fs::OpenOptions::new()
}

/// Reads at most `most` bytes of a regular file, with its whole size.
fn read_bytes(path: &Path, most: u64) -> io::Result<(Vec<u8>, u64)> {
    let file = open_options().read(true).open(path)?;
    let about = file.metadata()?;
    if !about.is_file() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "not a file"));
    }
    let mut bytes = Vec::new();
    file.take(most).read_to_end(&mut bytes)?;
    Ok((bytes, about.len()))
}

/// Reads one file of the folder.
pub fn read_file(folder: &str, request: &ReadRequest) -> Result<Contents, String> {
    let top = open_root(folder)?;
    let named = relative(folder, &top, &request.path, true)?;
    let path = slashed(&named).ok_or("This file's name can't be read.")?;
    let shown = name_of(&request.path);
    if request.allows_missing
        && top
            .join(&named)
            .symlink_metadata()
            .is_err_and(|error| error.kind() == io::ErrorKind::NotFound)
    {
        return Ok(Contents::Missing { path });
    }
    let real = real_inside(&top, &named)?;
    if !real.is_file() {
        return Err(format!("{shown} isn't a file."));
    }
    if !request.reads_ignored && is_ignored(&top, &real, false)? {
        return Err(format!(
            "Git ignores {shown}, so only a device that may use terminals can read it."
        ));
    }
    let (bytes, size) = read_bytes(&real, LARGEST_READ)
        .map_err(|error| format!("{shown} couldn't be read. {error}"))?;
    let is_cut = size > LARGEST_READ;
    if request.is_base64 {
        return Ok(Contents::Bytes {
            path,
            base64: STANDARD.encode(&bytes),
            size,
            is_cut,
        });
    }
    let Some(text) = as_text(bytes, is_cut) else {
        return Ok(Contents::Binary { path });
    };
    Ok(Contents::Text {
        path,
        text,
        size,
        is_cut,
    })
}

/// UTF-8 without NUL. A character the limit cut in two is left out.
fn as_text(bytes: Vec<u8>, is_cut: bool) -> Option<String> {
    if bytes.contains(&0) {
        return None;
    }
    match String::from_utf8(bytes) {
        Ok(text) => Some(text),
        Err(error) if is_cut && error.utf8_error().error_len().is_none() => {
            let valid = error.utf8_error().valid_up_to();
            let mut bytes = error.into_bytes();
            bytes.truncate(valid);
            String::from_utf8(bytes).ok()
        }
        Err(_) => None,
    }
}

/// What T3 Code's apps call a text's revision: its length in UTF-16 and its
/// SHA-256 (`fileContentRevision`).
pub fn revision(text: &str) -> String {
    let hash: String = Sha256::digest(text.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("{}:{hash}", text.encode_utf16().count())
}

const BOM: &str = "\u{feff}";

/// Writes one file of the folder, making the folders it's in. Only a path
/// relative to the folder, through no link at all.
pub fn write_file(folder: &str, request: &WriteRequest) -> Result<Written, String> {
    let top = open_root(folder)?;
    let named = relative(folder, &top, &request.path, false)?;
    let path = slashed(&named).ok_or("This file's name can't be read.")?;
    let shown = name_of(&request.path);
    let refused = || format!("{shown} can't be written here.");
    let mut at = top.clone();
    let parts: Vec<_> = named.components().collect();
    for (index, part) in parts.iter().enumerate() {
        at.push(part);
        match at.symlink_metadata() {
            Ok(about) if index + 1 < parts.len() && about.is_dir() => {}
            Ok(about) if index + 1 == parts.len() && about.is_file() => {}
            Ok(_) => return Err(refused()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => break,
            Err(error) => return Err(format!("{shown} couldn't be checked. {error}")),
        }
    }
    let full = top.join(&named);
    if !request.writes_ignored && is_ignored_path(&top, &path)? {
        return Err(format!(
            "Git ignores {shown}, so only a device that may use terminals can write it."
        ));
    }
    let bytes = if request.is_base64 {
        STANDARD
            .decode(request.contents.trim())
            .map_err(|_| format!("{shown} wasn't sent whole."))?
    } else {
        request.contents.clone().into_bytes()
    };
    if bytes.len() > LARGEST_WRITE {
        return Err(format!("{shown} is larger than 8 MB."));
    }
    let existing = match read_bytes(&full, LARGEST_WRITE as u64 + 1) {
        Ok((bytes, size)) => Some((bytes, size)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(format!("{shown} couldn't be read. {error}")),
    };
    if let Some(revisions) = &request.if_revisions {
        let current = existing.as_ref().and_then(|(bytes, size)| {
            if *size > LARGEST_WRITE as u64 {
                return None;
            }
            if request.is_base64 {
                Some(STANDARD.encode(bytes))
            } else {
                String::from_utf8(bytes.clone())
                    .ok()
                    .map(|text| text.trim_start_matches(BOM).to_owned())
            }
        });
        let accepted = current.is_some_and(|current| {
            let now = revision(&current);
            revisions.contains(&now) || now == revision(&request.contents)
        });
        if !accepted {
            return Ok(Written::Changed { path });
        }
    }
    // Reading drops the BOM, so a save keeps the one the file had.
    let keeps_bom = !request.is_base64
        && !request.contents.starts_with(BOM)
        && existing
            .as_ref()
            .is_some_and(|(bytes, _)| bytes.starts_with(BOM.as_bytes()));
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("{shown} couldn't be saved. {error}"))?;
    }
    let mut file = open_options()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&full)
        .map_err(|error| format!("{shown} couldn't be saved. {error}"))?;
    if keeps_bom {
        file.write_all(BOM.as_bytes())
            .map_err(|error| format!("{shown} couldn't be saved. {error}"))?;
    }
    file.write_all(&bytes)
        .map_err(|error| format!("{shown} couldn't be saved. {error}"))?;
    Ok(Written::Saved { path })
}

/// Whether git ignores a path that may not exist yet.
fn is_ignored_path(top: &Path, path: &str) -> Result<bool, String> {
    Ok(ignored(top, &[(path.to_owned(), false)])?
        .into_iter()
        .next()
        .is_some())
}

#[cfg(all(test, unix))]
#[path = "files_tests.rs"]
mod tests;
