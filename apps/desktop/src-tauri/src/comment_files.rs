//! Files a person sends with a comment on an issue or a pull request. The page saves its own copy of each
//! first, as a chat does with its attachments, and only names that copy here.
use crate::agents::sessions;
use crate::app::AppHandle;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex, PoisonError},
    time::{Duration, SystemTime},
};

/// The folder of the attachments the page saves them in.
const FOLDER: &str = "comments";
const MOST: usize = 10;

/// Which files a comment can take.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Attaches {
    Nothing,
    /// Pictures, on Bitbucket.
    Images,
    /// Pictures and videos, on GitHub and Origin.
    Media,
    Anything,
}

/// A file as the page names it.
#[derive(Debug, Deserialize)]
pub struct Attached {
    /// The name of rcode's copy.
    saved: String,
    /// The name the person knows it by.
    name: String,
    #[serde(rename = "type")]
    mime: String,
}

#[derive(Debug, Clone)]
pub(crate) struct NewFile {
    pub(crate) path: PathBuf,
    pub(crate) name: String,
    pub(crate) mime: String,
}

/// What a CLI reads as more than a name: `gh` takes what follows `#` as the
/// alt text, and `glab` splits a form's value at some of the others.
const MARKS: [char; 6] = ['#', ';', ',', '=', '@', '"'];

/// Files under the names the person knows them by, for a CLI to send. They're
/// deleted once this is dropped.
pub(crate) struct Staged {
    _folder: tempfile::TempDir,
    pub(crate) files: Vec<NewFile>,
}

/// Puts each file in a folder of its own, since rcode's copies can be named
/// `2-shot.png` and two files can have one name.
pub(crate) fn stage(files: &[NewFile]) -> Result<Staged, String> {
    let failed = |_| "The files couldn't be prepared.".to_owned();
    let folder = plain_folder(&std::env::temp_dir())?;
    let files = files
        .iter()
        .enumerate()
        .map(|(index, file)| {
            let place = folder.path().join(index.to_string());
            fs::create_dir(&place).map_err(failed)?;
            let path = place.join(plain_name(&file.name));
            fs::copy(&file.path, &path).map_err(|_| format!("{} couldn't be read.", file.name))?;
            Ok(NewFile {
                path,
                ..file.clone()
            })
        })
        .collect::<Result<_, String>>()?;
    Ok(Staged {
        _folder: folder,
        files,
    })
}

/// A folder in `base`, or in the system's own one when a CLI would misread
/// the path of `base`, which `TMPDIR` can set to anything.
fn plain_folder(base: &Path) -> Result<tempfile::TempDir, String> {
    let is_plain = |path: &Path| !path.to_string_lossy().contains(MARKS);
    let base = if is_plain(base) {
        base
    } else if cfg!(unix) {
        Path::new("/tmp")
    } else {
        return Err("The path of the temporary folder has a character, like # or @, that files can't be sent with.".into());
    };
    tempfile::tempdir_in(base).map_err(|_| "The files couldn't be prepared.".into())
}

/// A name that is one part of a path on any system, and only a name to a CLI.
fn plain_name(name: &str) -> String {
    let is_mark = |ch: char| {
        ch.is_control()
            || MARKS.contains(&ch)
            || matches!(ch, '/' | '\\' | ':' | '<' | '>' | '|' | '?' | '*')
    };
    let name: String = name
        .chars()
        .map(|ch| if is_mark(ch) { '-' } else { ch })
        .collect();
    match name.trim_start_matches('.') {
        "" => "file".into(),
        name => name.into(),
    }
}

impl NewFile {
    pub(crate) fn read(&self) -> Result<Vec<u8>, String> {
        fs::read(&self.path).map_err(|_| format!("{} couldn't be read.", self.name))
    }

    /// Markdown that shows it when it's a picture, and links to it otherwise.
    pub(crate) fn markdown(&self, url: &str) -> String {
        let mark = if self.mime.starts_with("image/") {
            "!"
        } else {
            ""
        };
        format!("{mark}{}", self.link(url))
    }

    pub(crate) fn link(&self, url: &str) -> String {
        let mut name = String::new();
        for ch in self.name.chars() {
            if matches!(ch, '\\' | '[' | ']' | '`' | '*' | '_' | '<') {
                name.push('\\');
            }
            name.push(if ch.is_control() { ' ' } else { ch });
        }
        let url = url
            .replace(' ', "%20")
            .replace('(', "%28")
            .replace(')', "%29");
        format!("[{name}]({url})")
    }
}

/// How long a copy can wait. A comment that is being sent takes minutes.
const KEPT_FOR: Duration = Duration::from_secs(24 * 60 * 60);

/// Deletes the copies of comments that were never sent. Their drafts go when
/// rcode closes, so nothing else would. Another rcode can be sending one now,
/// so only old ones go.
pub fn clean_up(app: &AppHandle) {
    let Ok(data) = app.path().app_data_dir() else {
        return;
    };
    std::thread::spawn(move || delete_old(&data.join("attachments").join(FOLDER), KEPT_FOR));
}

fn delete_old(folder: &Path, kept_for: Duration) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let changed = entry.metadata().and_then(|data| data.modified());
        let is_old = changed
            .is_ok_and(|changed| changed.elapsed().is_ok_and(|elapsed| elapsed >= kept_for));
        if is_old {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Finds rcode's copies, which are never paths from the page.
pub(crate) fn find(app: &AppHandle, attached: Vec<Attached>) -> Result<Vec<NewFile>, String> {
    if attached.len() > MOST {
        return Err(format!("A comment takes up to {MOST} files."));
    }
    let data = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    attached
        .into_iter()
        .map(|Attached { saved, name, mime }| {
            Ok(NewFile {
                path: sessions::attachment_in(&data, FOLDER, &saved)?,
                name,
                mime: known_mime(mime),
            })
        })
        .collect()
}

/// A type as `image/png`, or the one of any file.
fn known_mime(mime: String) -> String {
    let is_part = |part: &str| {
        !part.is_empty()
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-+.".contains(&byte))
    };
    match mime.split_once('/') {
        Some((kind, name)) if is_part(kind) && is_part(name) => mime,
        _ => "application/octet-stream".into(),
    }
}

/// The link of what it's on, and the copy as it was then.
type Key = (String, PathBuf, Option<SystemTime>);

/// What was uploaded for a comment that wasn't sent, so trying again doesn't
/// leave the same file on the tracker twice.
static UPLOADED: LazyLock<Mutex<HashMap<Key, String>>> = LazyLock::new(Mutex::default);

fn key_of(link: &str, path: &Path) -> Key {
    let changed = fs::metadata(path).and_then(|data| data.modified()).ok();
    (link.to_owned(), path.to_owned(), changed)
}

/// Sends each file to what `link` names, unless it's there from the last try, and
/// answers with what each upload said, in order.
pub(crate) fn upload_all(
    link: &str,
    files: &[NewFile],
    upload: impl Fn(&NewFile) -> Result<String, String>,
) -> Result<Vec<String>, String> {
    let uploaded = || UPLOADED.lock().unwrap_or_else(PoisonError::into_inner);
    files
        .iter()
        .map(|file| {
            let key = key_of(link, &file.path);
            let known = uploaded().get(&key).cloned();
            if let Some(known) = known {
                return Ok(known);
            }
            let answer = upload(file)?;
            uploaded().insert(key, answer.clone());
            Ok(answer)
        })
        .collect()
}

/// How a message starts when the comment is there without all of its files.
pub(crate) const PARTLY_SENT: &str = "The comment was sent, but ";

/// What the page is told: a comment that was sent without all of its files is
/// still sent, or the person would send it twice.
pub(crate) fn outcome(sent: Result<(), String>) -> Result<Option<String>, String> {
    match sent {
        Err(said) if said.starts_with(PARTLY_SENT) => Ok(Some(said)),
        sent => sent.map(|()| None),
    }
}

/// Forgets the uploads of a comment that was sent.
pub(crate) fn forget(link: &str, files: &[NewFile]) {
    let mut uploaded = UPLOADED.lock().unwrap_or_else(PoisonError::into_inner);
    for file in files {
        uploaded.remove(&key_of(link, &file.path));
    }
}

/// A comment's Markdown with its files after it, each on a line of its own.
pub(crate) fn append(body: &str, files: &[String]) -> String {
    [body.trim_end()]
        .into_iter()
        .chain(files.iter().map(String::as_str))
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn file(path: PathBuf, name: &str, mime: &str) -> NewFile {
        NewFile {
            path,
            name: name.into(),
            mime: mime.into(),
        }
    }

    #[test]
    fn shows_pictures_and_links_the_rest() {
        let picture = file(PathBuf::new(), "a [1].png", "image/png");
        assert_eq!(
            picture.markdown("https://x/a (1).png"),
            r"![a \[1\].png](https://x/a%20%281%29.png)"
        );
        let log = file(PathBuf::new(), "run.log", "text/plain");
        assert_eq!(log.markdown("https://x/1"), "[run.log](https://x/1)");
    }

    #[test]
    fn stages_files_under_names_a_cli_cant_misread() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("2-shot");
        fs::write(&path, "picture").unwrap();
        let shot = file(path, "../shot #1.png", "image/png");
        let staged = stage(&[shot.clone(), shot]).unwrap();
        let [one, two] = staged.files.as_slice() else {
            panic!("both are there");
        };
        assert_eq!(one.path.file_name().unwrap(), "-shot -1.png");
        assert_eq!(one.name, "../shot #1.png");
        assert_ne!(one.path, two.path);
        assert_eq!(fs::read(&two.path).unwrap(), b"picture");
        let gone = one.path.clone();
        drop(staged);
        assert!(!gone.exists());
    }

    #[test]
    #[cfg(unix)]
    fn stages_files_where_a_cli_reads_the_whole_path() {
        let folder = tempfile::tempdir().unwrap();
        let plain = plain_folder(folder.path()).unwrap();
        assert!(plain.path().starts_with(folder.path()));
        let odd = folder.path().join("me@work #1");
        fs::create_dir(&odd).unwrap();
        let staged = plain_folder(&odd).unwrap();
        assert!(!staged.path().to_string_lossy().contains(MARKS));
    }

    #[test]
    fn a_comment_without_all_its_files_was_still_sent() {
        let partly = format!("{PARTLY_SENT}GitHub didn't take every file.");
        assert_eq!(outcome(Err(partly.clone())), Ok(Some(partly)));
        assert_eq!(outcome(Ok(())), Ok(None));
        assert_eq!(outcome(Err("No".into())), Err("No".into()));
    }

    #[test]
    fn only_old_copies_are_deleted() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("shot.png");
        fs::write(&path, "picture").unwrap();
        delete_old(folder.path(), KEPT_FOR);
        assert!(path.exists());
        delete_old(folder.path(), Duration::ZERO);
        assert!(!path.exists());
        delete_old(&folder.path().join("none"), Duration::ZERO);
    }

    #[test]
    fn puts_files_after_the_text_or_alone() {
        let files = ["[a](b)".to_owned(), "[c](d)".to_owned()];
        assert_eq!(append("Hi\n", &files), "Hi\n\n[a](b)\n\n[c](d)");
        assert_eq!(append("", &files[..1]), "[a](b)");
    }

    #[test]
    fn a_type_that_isnt_one_is_any_file() {
        assert_eq!(known_mime("image/svg+xml".into()), "image/svg+xml");
        for mime in ["", "png", "a/b\r\nX: 1", "a/b/c"] {
            assert_eq!(known_mime(mime.into()), "application/octet-stream");
        }
    }

    #[test]
    fn trying_again_uploads_only_what_is_missing() {
        let folder = tempfile::tempdir().unwrap();
        let files = ["a", "b"].map(|name| {
            let path = folder.path().join(name);
            fs::write(&path, name).unwrap();
            file(path, name, "text/plain")
        });
        let link = "https://linear.app/acme/issue/ENG-9";
        let sent = Cell::new(0);
        let send = |fails: bool| {
            upload_all(link, &files, |file| {
                if fails && file.name == "b" {
                    return Err("No".into());
                }
                sent.set(sent.get() + 1);
                Ok(file.name.clone())
            })
        };
        assert!(send(true).is_err());
        assert_eq!(send(false).unwrap(), ["a", "b"]);
        assert_eq!(sent.get(), 2);
        forget(link, &files);
        send(false).unwrap();
        assert_eq!(sent.get(), 4);
        forget(link, &files);
    }
}
