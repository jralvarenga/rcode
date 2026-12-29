//! Reads the skills of a Git repository, from a copy that is deleted right
//! after.
use super::is_name;
use crate::{
    cli::{
        environment::Environment,
        process::{self, Capture},
    },
    projects::gh_credentials,
    settings_sync,
};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Duration,
};
use tempfile::TempDir;

const TIMEOUT: Duration = Duration::from_secs(120);
/// How many folders down a skill can be, as in `plugins/<name>/skills/<name>`.
const DEPTH: usize = 6;
const DESCRIPTION_LENGTH: usize = 1024;
/// How much of a skill is sent to be read before it's installed.
const TEXT_LENGTH: usize = 64 * 1024;
const FILES: usize = 200;

#[derive(Clone, Debug, PartialEq, Serialize)]
pub(super) struct Offered {
    pub name: String,
    pub description: String,
    /// Its folder in the repository, or empty for the repository itself.
    #[serde(skip)]
    path: PathBuf,
}

/// What someone reads to decide whether to trust a skill.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Contents {
    /// Its `SKILL.md`, as agents read it.
    pub text: String,
    /// Whether the text or the files go on after what is here.
    pub is_cut: bool,
    /// The other files that come with it, from its folder.
    pub files: Vec<String>,
}

pub(super) struct Checkout {
    folder: TempDir,
    pub commit: String,
}

impl Checkout {
    /// Downloads one commit, the latest unless another is named.
    pub fn download(
        env: &Environment,
        url: &str,
        commit: Option<&str>,
        protocols: &str,
    ) -> Result<Self, String> {
        if commit.is_some_and(|commit| !commit.bytes().all(|byte| byte.is_ascii_hexdigit())) {
            return Err("That isn't a commit.".into());
        }
        let folder = tempfile::tempdir()
            .map_err(|error| format!("A temporary folder couldn't be created. {error}"))?;
        let git = |args: &[&str]| -> Result<String, String> {
            let result = run(env, folder.path(), args, protocols)?;
            if result.success() {
                Ok(result.text().trim().to_owned())
            } else {
                Err(settings_sync::read_failure(&result))
            }
        };
        git(&["init", "--quiet", "--template="])?;
        git(&[
            "fetch",
            "--quiet",
            "--depth=1",
            "--no-tags",
            "--",
            url,
            commit.unwrap_or("HEAD"),
        ])?;
        git(&["checkout", "--quiet", "--detach", "FETCH_HEAD"])?;
        let commit = git(&["rev-parse", "HEAD"])?;
        Ok(Self { folder, commit })
    }

    /// Its skills by name. Of several with the same name, the one closest to
    /// the top.
    pub fn skills(&self) -> Vec<Offered> {
        let mut found = Vec::new();
        collect(self.folder.path(), Path::new(""), 0, &mut found);
        found.sort_by_key(|skill| (skill.path.components().count(), skill.path.clone()));
        let mut names = HashSet::new();
        found.retain(|skill| names.insert(skill.name.to_lowercase()));
        found.sort_by(|a, b| a.name.cmp(&b.name));
        found
    }

    pub fn folder(&self, skill: &Offered) -> PathBuf {
        self.folder.path().join(&skill.path)
    }
}

fn run(
    env: &Environment,
    folder: &Path,
    args: &[&str],
    protocols: &str,
) -> Result<Capture, String> {
    let git = env.resolve("git").ok_or("Git isn't installed.")?;
    let mut command = env.command(&git);
    // It runs on its own, so nothing may ask a question or run a command of the
    // repository's or of a filter's.
    command
        .args(gh_credentials(env))
        .args(["-c", "core.hooksPath=/dev/null"])
        .args(["-c", "credential.interactive=false"])
        // The same files on every system, so they all have the same hash.
        .args(["-c", "core.autocrlf=false"])
        // A link could lead outside of the repository.
        .args(["-c", "core.symlinks=false"])
        .args(["-c", "filter.lfs.smudge=", "-c", "filter.lfs.process="])
        .args(["-c", "filter.lfs.required=false"])
        .args(args)
        .current_dir(folder)
        .env("LC_ALL", "C")
        .env("GIT_ALLOW_PROTOCOL", protocols)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "")
        .env("GCM_INTERACTIVE", "never")
        .env("SSH_ASKPASS_REQUIRE", "never");
    for name in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY",
    ] {
        command.env_remove(name);
    }
    process::run(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or_else(|| "Git couldn't start.".to_owned())
}

/// Skills inside of a skill are part of it, so it doesn't look further there.
fn collect(root: &Path, path: &Path, depth: usize, found: &mut Vec<Offered>) {
    let folder = root.join(path);
    if let Some((name, description)) = read_skill(&folder) {
        found.push(Offered {
            name,
            description,
            path: path.to_owned(),
        });
        return;
    }
    if depth == DEPTH {
        return;
    }
    for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let is_folder = entry.file_type().is_ok_and(|kind| kind.is_dir());
        if is_folder && name != ".git" && name != "node_modules" {
            collect(root, &path.join(name), depth + 1, found);
        }
    }
}

/// The name and description at the top of a folder's `SKILL.md`.
pub(super) fn read_skill(folder: &Path) -> Option<(String, String)> {
    let text = fs::read_to_string(folder.join("SKILL.md")).ok()?;
    let name = field(&text, "name")
        .filter(|name| is_name(name))
        .or_else(|| {
            let name = folder.file_name()?.to_str()?;
            is_name(name).then(|| name.to_owned())
        })?;
    let description = field(&text, "description").unwrap_or_default();
    let description = description.chars().take(DESCRIPTION_LENGTH).collect();
    Some((name, description))
}

/// What a skill holds. Its name and description are left out of the text, as
/// they're shown on their own, unless the front matter says anything else:
/// agents read that too, and it can be a permission.
pub(super) fn read_contents(folder: &Path) -> Contents {
    let bytes = fs::read(folder.join("SKILL.md")).unwrap_or_default();
    let whole = String::from_utf8_lossy(&bytes);
    let whole = whole.trim_start_matches('\u{feff}');
    let body = without_plain_front_matter(whole).unwrap_or(whole).trim();
    let text: String = body.chars().take(TEXT_LENGTH).collect();
    let mut files = Vec::new();
    list_files(folder, Path::new(""), &mut files);
    files.sort();
    let is_cut = text.len() < body.len() || files.len() > FILES;
    files.truncate(FILES);
    Contents {
        text,
        is_cut,
        files,
    }
}

fn without_plain_front_matter(text: &str) -> Option<&str> {
    let mut lines = text.split_inclusive('\n');
    let mut length = lines.next().filter(|line| line.trim_end() == "---")?.len();
    let description = field(text, "description").unwrap_or_default();
    if description.chars().count() > DESCRIPTION_LENGTH {
        return None;
    }
    let (mut has_name, mut has_description, mut in_description) = (false, false, false);
    for line in lines {
        length += line.len();
        if line.trim_end() == "---" {
            return Some(&text[length..]);
        }
        let is_plain = if line.trim().is_empty() {
            true
        } else if line.starts_with([' ', '\t']) {
            in_description
        } else if let Some(name) = line.strip_prefix("name:") {
            in_description = false;
            // One that can't be used isn't the name that is shown.
            !std::mem::replace(&mut has_name, true)
                && is_name(name.trim().trim_matches(['"', '\'']))
        } else if let Some(first) = line.strip_prefix("description:") {
            in_description = true;
            // `field` leaves out what is beside a `>` or `|`.
            let first = first.trim();
            let is_shown = !first.starts_with(['>', '|'])
                || first
                    .chars()
                    .all(|ch| ch.is_ascii_digit() || ">|+-".contains(ch));
            !std::mem::replace(&mut has_description, true) && is_shown
        } else {
            false
        };
        if !is_plain {
            return None;
        }
    }
    None
}

/// Stops one past the limit, which says that there are more.
fn list_files(root: &Path, path: &Path, files: &mut Vec<String>) {
    for entry in fs::read_dir(root.join(path))
        .into_iter()
        .flatten()
        .flatten()
    {
        if files.len() > FILES {
            return;
        }
        let path = path.join(entry.file_name());
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            if entry.file_name() != ".git" {
                list_files(root, &path, files);
            }
        } else if path != Path::new("SKILL.md") {
            files.push(path.to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Reads one text of the front matter, on one line or folded over several.
fn field(text: &str, name: &str) -> Option<String> {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut lines = lines.take_while(|line| line.trim_end() != "---").peekable();
    let first = lines.find_map(|line| line.strip_prefix(name)?.strip_prefix(':'))?;
    let first = first.trim();
    let mut parts = Vec::new();
    // `>-` and `|` only say how the lines after them are joined.
    if !first.starts_with(['>', '|']) {
        parts.push(first);
    }
    while let Some(line) = lines.next_if(|line| line.is_empty() || line.starts_with([' ', '\t'])) {
        parts.push(line.trim());
    }
    let value = parts.join(" ").trim().to_owned();
    let quoted = |mark: char| value.strip_prefix(mark)?.strip_suffix(mark);
    let value = if let Some(inner) = quoted('"') {
        inner.replace("\\\"", "\"")
    } else if let Some(inner) = quoted('\'') {
        inner.replace("''", "'")
    } else {
        value
    };
    (!value.is_empty()).then_some(value)
}
