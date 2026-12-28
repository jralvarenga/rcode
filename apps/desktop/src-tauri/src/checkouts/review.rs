//! Diffs of a checkout: what isn't committed, what its branch changed and what
//! one commit did. The kinds and limits follow T3 Code's review.
use super::{
    DIFF, MOST_OUTPUT, READ_TIMEOUT, Scratch, actions::literal, commit_of, current_branch, cut,
    empty_tree, must, read, require_root, root_of, run,
};
use crate::{cli::process::Capture, workspace_changes::resolve_base, workspaces::blocking};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Component, Path, PathBuf},
    time::UNIX_EPOCH,
};

const MOST_PATCH: usize = 120_000;
/// One file that was asked for by itself can be larger.
const MOST_FILE_PATCH: usize = 1_000_000;
const LARGEST_FILE: u64 = 1024 * 1024;
const MOST_COMMITS: usize = 100;
const LONGEST_SUBJECT: usize = 300;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    WorkingTree,
    BranchRange,
    Commit,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Change {
    #[serde(rename = "change")]
    Edited,
    RenamePure,
    RenameChanged,
    New,
    Deleted,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub kinds: Vec<Kind>,
    pub base: Option<String>,
    /// Where the branch started, when the app knows it from before.
    pub merge_base: Option<String>,
    pub commit: Option<String>,
    pub ignores_whitespace: bool,
    /// Only which files changed, without their diffs.
    pub lists_only: bool,
    pub paths: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewFile {
    pub path: String,
    pub previous_path: Option<String>,
    pub change: Change,
    pub additions: u64,
    pub deletions: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub kind: Kind,
    pub commit: Option<String>,
    pub subject: Option<String>,
    pub base: Option<String>,
    pub head: Option<String>,
    pub merge_base: Option<String>,
    pub diff: String,
    /// Another one means that something changed.
    pub hash: String,
    pub is_cut: bool,
    pub files: Vec<ReviewFile>,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn review_diffs(folder: String, request: Request) -> Result<Vec<Source>, String> {
    blocking(move || diffs(&folder, &request)).await
}

pub(super) fn diffs(folder: &str, request: &Request) -> Result<Vec<Source>, String> {
    let Some(root) = root_of(folder)? else {
        return Ok(Vec::new());
    };
    let head = commit_of(&root, "HEAD");
    // Both kinds that end at the files on disk read them through one index.
    let scratch = if request.kinds.iter().any(|kind| *kind != Kind::Commit) {
        Some(Scratch::new(&root, head.as_deref())?)
    } else {
        None
    };
    request
        .kinds
        .iter()
        .map(|kind| match kind {
            Kind::WorkingTree => {
                let from = head.clone().map_or_else(|| empty_tree(&root), Ok)?;
                let mut source = compare(&root, *kind, &[&from], scratch.as_ref(), request)?;
                source.base = Some("HEAD".into());
                Ok(source)
            }
            Kind::BranchRange => {
                let name = current_branch(&root).unwrap_or_else(|| "HEAD".into());
                let Some((base, from)) = range_base(&root, request)? else {
                    // Nothing to compare with isn't an error, only empty.
                    return Ok(empty(*kind, name));
                };
                let mut source = compare(&root, *kind, &[&from], scratch.as_ref(), request)?;
                source.base = Some(base);
                source.head = Some(name);
                source.merge_base = Some(from);
                Ok(source)
            }
            Kind::Commit => {
                let wanted = request.commit.as_deref().unwrap_or_default();
                let sha = require_commit(&root, wanted)?;
                let parent = commit_of(&root, &format!("{sha}^1"));
                let from = parent.clone().map_or_else(|| empty_tree(&root), Ok)?;
                let mut source = compare(&root, *kind, &[&from, &sha], None, request)?;
                source.subject = subject_of(&root, &sha);
                source.base = parent;
                source.commit = Some(sha.clone());
                source.head = Some(sha);
                Ok(source)
            }
        })
        .collect()
}

fn require_commit(root: &str, name: &str) -> Result<String, String> {
    commit_of(root, name).ok_or_else(|| "This commit isn't in the repository.".into())
}

fn subject_of(root: &str, sha: &str) -> Option<String> {
    let subject = read(root, &["log", "-1", "--format=%s", sha, "--"])?;
    Some(cut(&subject, LONGEST_SUBJECT).to_owned())
}

/// The branch to compare with, and the commit where this one left it.
fn range_base(root: &str, request: &Request) -> Result<Option<(String, String)>, String> {
    let found = match &request.base {
        Some(name) => {
            let commit = commit_of(root, name)
                .ok_or_else(|| format!("There is no branch or commit called {name}."))?;
            let from = read(root, &["merge-base", &commit, "HEAD"])
                .ok_or_else(|| format!("This branch and {name} have nothing in common."))?;
            Some((name.clone(), from))
        }
        None => resolve_base(root, current_branch(root).as_deref(), None),
    };
    // The app reads the rest of a diff it has from where that one started.
    Ok(match (&request.merge_base, found) {
        (Some(from), Some((name, _))) => Some((name, require_commit(root, from)?)),
        (_, found) => found,
    })
}

fn empty(kind: Kind, head: String) -> Source {
    Source {
        kind,
        commit: None,
        subject: None,
        base: None,
        head: Some(head),
        merge_base: None,
        diff: String::new(),
        hash: hash(&[]),
        is_cut: false,
        files: Vec::new(),
    }
}

fn hash(parts: &[&[u8]]) -> String {
    let mut hasher = Sha256::new();
    for part in parts {
        hasher.update(part);
        hasher.update([0]);
    }
    hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Compares one commit with the files on disk, or two commits.
fn compare(
    root: &str,
    kind: Kind,
    ends: &[&str],
    scratch: Option<&Scratch>,
    request: &Request,
) -> Result<Source, String> {
    let specs = literal(&request.paths);
    let diff = |options: &[&str]| -> Result<Capture, String> {
        let mut args = DIFF.to_vec();
        args.extend(options);
        if request.ignores_whitespace {
            args.push("--ignore-all-space");
        }
        args.extend(ends);
        args.push("--");
        args.extend(specs.iter().map(String::as_str));
        match scratch {
            Some(scratch) => scratch.run(&args),
            None => must(root, &args, READ_TIMEOUT, None),
        }
    };
    let list = diff(&["--raw", "--numstat", "--no-abbrev", "-z"])?;
    if list.stdout.len() >= MOST_OUTPUT {
        return Err("There are too many changes to list.".into());
    }
    let files = parse_files(&list.text());
    let (patch, is_cut) = if request.lists_only {
        (String::new(), false)
    } else {
        let patch = diff(&[
            "--patch",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--full-index",
        ])?;
        let most = if request.paths.is_empty() || files.len() > 1 {
            MOST_PATCH
        } else {
            MOST_FILE_PATCH
        };
        cut_patch(patch.text(), most)
    };
    // The files on disk have no hash in the list, so when they were written
    // tells whether one changed.
    let times: String = if scratch.is_some() {
        files
            .iter()
            .map(|file| {
                let about = Path::new(root).join(&file.path).symlink_metadata();
                let at = about
                    .as_ref()
                    .ok()
                    .and_then(|about| about.modified().ok())
                    .and_then(|at| at.duration_since(UNIX_EPOCH).ok())
                    .unwrap_or_default();
                format!(
                    "{}:{}\n",
                    at.as_nanos(),
                    about.map_or(0, |about| about.len())
                )
            })
            .collect()
    } else {
        String::new()
    };
    let hash = if request.lists_only {
        hash(&[&list.stdout, times.as_bytes()])
    } else {
        hash(&[&list.stdout, patch.as_bytes()])
    };
    Ok(Source {
        kind,
        commit: None,
        subject: None,
        base: None,
        head: None,
        merge_base: None,
        diff: patch,
        hash,
        is_cut,
        files,
    })
}

/// Keeps whole files only, since half of one can't be read as a diff.
pub(super) fn cut_patch(mut patch: String, most: usize) -> (String, bool) {
    if patch.len() <= most {
        return (patch, false);
    }
    let end = cut(&patch, most)
        .rfind("\ndiff --git ")
        .map_or(0, |at| at + 1);
    patch.truncate(end);
    (patch, true)
}

/// Reads `git diff --raw --numstat -z`: every file, then their lines.
pub(super) fn parse_files(text: &str) -> Vec<ReviewFile> {
    let mut files: Vec<ReviewFile> = Vec::new();
    let mut lines = HashMap::new();
    let mut fields = text.split('\0');
    while let Some(field) = fields.next() {
        if let Some(raw) = field.strip_prefix(':') {
            let status = raw.rsplit(' ').next().unwrap_or_default();
            let letter = status.chars().next().unwrap_or('M');
            let Some(first) = fields.next() else { break };
            let moved = matches!(letter, 'R' | 'C').then(|| fields.next()).flatten();
            files.push(ReviewFile {
                path: moved.unwrap_or(first).to_owned(),
                previous_path: (letter == 'R').then(|| first.to_owned()),
                change: match letter {
                    'A' | 'C' => Change::New,
                    'D' => Change::Deleted,
                    'R' if status == "R100" => Change::RenamePure,
                    'R' => Change::RenameChanged,
                    _ => Change::Edited,
                },
                additions: 0,
                deletions: 0,
            });
            continue;
        }
        let mut counts = field.splitn(3, '\t');
        let (Some(added), Some(deleted), Some(path)) =
            (counts.next(), counts.next(), counts.next())
        else {
            continue;
        };
        // A renamed file has both of its paths after the counts.
        let path = if path.is_empty() {
            fields.next();
            fields.next().unwrap_or_default()
        } else {
            path
        };
        lines.insert(
            path,
            (
                added.parse().unwrap_or_default(),
                deleted.parse().unwrap_or_default(),
            ),
        );
    }
    for file in &mut files {
        if let Some((added, deleted)) = lines.get(file.path.as_str()) {
            file.additions = *added;
            file.deletions = *deleted;
        }
    }
    files
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub sha: String,
    pub subject: String,
    committed_at: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commits {
    pub commits: Vec<Commit>,
    is_cut: bool,
}

/// The commits this branch has and its base doesn't, the latest first.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn review_commits(folder: String, base: Option<String>) -> Result<Commits, String> {
    blocking(move || commits(&folder, base)).await
}

pub(super) fn commits(folder: &str, base: Option<String>) -> Result<Commits, String> {
    let none = Commits {
        commits: Vec::new(),
        is_cut: false,
    };
    let Some(root) = root_of(folder)? else {
        return Ok(none);
    };
    let request = Request {
        kinds: Vec::new(),
        base,
        merge_base: None,
        commit: None,
        ignores_whitespace: false,
        lists_only: true,
        paths: Vec::new(),
    };
    let Some((_, from)) = range_base(&root, &request)? else {
        return Ok(none);
    };
    let most = format!("--max-count={}", MOST_COMMITS + 1);
    let range = format!("{from}..HEAD");
    let args = ["log", "-z", "--format=%H%x00%s%x00%cI", &most, &range, "--"];
    let text = must(&root, &args, READ_TIMEOUT, None)?.text();
    let fields: Vec<_> = text.split('\0').collect();
    let mut commits: Vec<_> = fields
        .as_chunks::<3>()
        .0
        .iter()
        .map(|fields| Commit {
            sha: fields[0].trim().to_owned(),
            subject: cut(fields[1], LONGEST_SUBJECT).to_owned(),
            committed_at: fields[2].to_owned(),
        })
        .collect();
    let is_cut = commits.len() > MOST_COMMITS;
    commits.truncate(MOST_COMMITS);
    Ok(Commits { commits, is_cut })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRequest {
    pub kind: Kind,
    pub change: Change,
    pub base: Option<String>,
    pub head: Option<String>,
    pub old_path: String,
    pub new_path: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Contents {
    pub before: String,
    pub after: String,
}

/// Both sides of a changed file, whole.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn review_file(folder: String, request: FileRequest) -> Result<Contents, String> {
    blocking(move || contents(&folder, &request)).await
}

pub(super) fn contents(folder: &str, request: &FileRequest) -> Result<Contents, String> {
    let root = require_root(folder)?;
    let (old, new) = match request.kind {
        Kind::Commit => {
            let head = require_commit(&root, request.head.as_deref().unwrap_or_default())?;
            let parent = commit_of(&root, &format!("{head}^1"));
            let base = request
                .base
                .as_deref()
                .and_then(|name| commit_of(&root, name));
            if base != parent {
                return Err("This isn't the commit before that one.".into());
            }
            (parent, Some(head))
        }
        Kind::BranchRange => {
            let name = request
                .base
                .as_deref()
                .ok_or("There is nothing to compare with.")?;
            let base = require_commit(&root, name)?;
            let from = read(&root, &["merge-base", &base, "HEAD"])
                .ok_or_else(|| format!("This branch and {name} have nothing in common."))?;
            (Some(from), None)
        }
        Kind::WorkingTree => (
            commit_of(&root, request.base.as_deref().unwrap_or("HEAD")),
            None,
        ),
    };
    let before = match old {
        Some(old) if request.change != Change::New => read_blob(&root, &old, &request.old_path)?,
        _ => String::new(),
    };
    let after = if request.change == Change::Deleted {
        String::new()
    } else if let Some(new) = new {
        read_blob(&root, &new, &request.new_path)?
    } else {
        read_here(&root, &request.new_path)?
    };
    Ok(Contents { before, after })
}

fn read_blob(root: &str, commit: &str, path: &str) -> Result<String, String> {
    let name = format!("{commit}:{path}");
    let size: u64 = read(root, &["cat-file", "-s", &name])
        .and_then(|size| size.parse().ok())
        .ok_or_else(|| format!("{path} isn't in that commit."))?;
    if size > LARGEST_FILE {
        return Err(too_large(path));
    }
    as_text(
        path,
        must(root, &["cat-file", "blob", &name], READ_TIMEOUT, None)?.stdout,
    )
}

/// Reads a file of the checkout, never one outside it, of git's own or one git
/// was told to ignore, which is where secrets are.
fn read_here(root: &str, path: &str) -> Result<String, String> {
    let is_plain = Path::new(path)
        .components()
        .all(|part| matches!(part, Component::Normal(name) if !name.eq_ignore_ascii_case(".git")));
    let missing = || format!("{path} isn't in this checkout.");
    if !is_plain {
        return Err(missing());
    }
    // Git has nothing past a linked folder, and what is in another repository
    // is up to that one. It can't say there whether a file is ignored.
    let mut inside = PathBuf::from(root);
    for part in Path::new(path)
        .parent()
        .into_iter()
        .flat_map(Path::components)
    {
        inside.push(part);
        let is_own = inside
            .symlink_metadata()
            .is_ok_and(|about| about.is_dir() && inside.join(".git").symlink_metadata().is_err());
        if !is_own {
            return Err(missing());
        }
    }
    let ignored = run(
        root,
        &["check-ignore", "--quiet", "--", path],
        READ_TIMEOUT,
        None,
    )?;
    // Only this says that it isn't ignored. Anything else is a failure.
    if ignored.status.and_then(|status| status.code()) != Some(1) {
        return Err(missing());
    }
    let full = Path::new(root).join(path);
    let about = full.symlink_metadata().map_err(|_| missing())?;
    if about.is_symlink() {
        // Git keeps where it points, not what is there.
        let target = std::fs::read_link(&full).map_err(|error| error.to_string())?;
        return Ok(target.to_string_lossy().into_owned());
    }
    let real = full.canonicalize().map_err(|_| missing())?;
    let top = Path::new(root).canonicalize().map_err(|_| missing())?;
    if !real.starts_with(&top) || !about.is_file() {
        return Err(missing());
    }
    if about.len() > LARGEST_FILE {
        return Err(too_large(path));
    }
    as_text(
        path,
        std::fs::read(real).map_err(|error| error.to_string())?,
    )
}

fn too_large(path: &str) -> String {
    format!("{path} is too large to show whole.")
}

fn as_text(path: &str, bytes: Vec<u8>) -> Result<String, String> {
    String::from_utf8(bytes)
        .ok()
        .filter(|text| !text.contains('\0'))
        .ok_or_else(|| format!("{path} isn't text."))
}
