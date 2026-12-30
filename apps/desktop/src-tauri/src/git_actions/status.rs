//! Reads how a checkout stands from `git status --porcelain=v2 -z`.
use super::{read, root_of, try_read};
use crate::watches::remote::{Host, guess, parse_remote};
use crate::workspaces::default_branch;
use serde::Serialize;
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FileStatus {
    Added,
    Modified,
    Deleted,
    Renamed,
    Copied,
    TypeChanged,
    Untracked,
    Conflicted,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    /// Relative to the repository's root.
    pub path: String,
    /// What a renamed or copied file was called.
    pub previous_path: Option<String>,
    pub status: FileStatus,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    Merge,
    Rebase,
    CherryPick,
    Revert,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    pub root: String,
    /// `None` when it isn't on a branch.
    pub branch: Option<String>,
    pub default_branch: Option<String>,
    /// `None` before the first commit.
    pub head: Option<String>,
    pub files: Vec<ChangedFile>,
    pub operation: Option<Operation>,
    /// The remote the branch pushes to.
    pub remote: Option<String>,
    pub has_remote: bool,
    pub host: Option<Host>,
    /// Whether the remote has a branch with this name.
    pub is_published: bool,
    /// Commits that branch doesn't have, or, before it exists, commits that
    /// no branch of the remote has.
    pub ahead: u32,
    /// Whether `ahead` and `behind` were read from that branch, not guessed.
    pub tracking_known: bool,
    /// Commits that branch has and this checkout doesn't.
    pub behind: u32,
}

impl GitStatus {
    /// Whether any file still has conflicts.
    pub fn has_conflicts(&self) -> bool {
        self.files
            .iter()
            .any(|file| file.status == FileStatus::Conflicted)
    }
}

pub fn read_status(folder: &str) -> Result<Option<GitStatus>, String> {
    let Some(root) = root_of(folder)? else {
        return Ok(None);
    };
    let output = read(
        &root,
        &[
            "--no-optional-locks",
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--untracked-files=all",
            "--ignore-submodules=dirty",
        ],
    )?;
    let parsed = parse(&output);
    let branch = parsed.branch;
    let remote = push_remote(&root, branch.as_deref());
    let url = remote
        .as_deref()
        .and_then(|remote| try_read(&root, &["remote", "get-url", "--push", remote]));
    let host = url
        .as_deref()
        .and_then(parse_remote)
        .map(|(hostname, path)| {
            crate::pull_request_view::self_hosted::remote(&hostname, &path)
                .map_or_else(|| guess(&hostname, &path), |repo| repo.host().into())
        });
    let tracking = match (&remote, &branch) {
        (Some(remote), Some(branch)) => Some(format!("refs/remotes/{remote}/{branch}")),
        _ => None,
    };
    let is_published = tracking
        .as_deref()
        .is_some_and(|reference| exists(&root, reference));
    let mut tracking_known = false;
    let (ahead, behind) = match (&parsed.head, &remote, &tracking) {
        (None, _, _) => (0, 0),
        (Some(_), Some(_), Some(tracking)) if is_published => {
            let range = format!("{tracking}...HEAD");
            let counts = try_read(&root, &["rev-list", "--left-right", "--count", &range]);
            let parsed = counts.as_deref().and_then(parse_counts);
            tracking_known = parsed.is_some();
            parsed.unwrap_or((0, 0))
        }
        (Some(_), Some(remote), _) => {
            let others = format!("--remotes={remote}");
            let count = try_read(&root, &["rev-list", "--count", "HEAD", "--not", &others]);
            (
                count
                    .and_then(|count| count.trim().parse().ok())
                    .unwrap_or(0),
                0,
            )
        }
        (Some(_), None, _) => (0, 0),
    };
    Ok(Some(GitStatus {
        default_branch: default_branch(&root)?,
        operation: operation(&root),
        has_remote: remote.is_some(),
        root,
        branch,
        head: parsed.head,
        files: parsed.files,
        remote,
        host,
        is_published,
        ahead,
        tracking_known,
        behind,
    }))
}

/// The remote a branch pushes to, the way git chooses it, then `origin`, then
/// the only one there is.
pub fn push_remote(root: &str, branch: Option<&str>) -> Option<String> {
    let remotes: Vec<String> = try_read(root, &["remote"])?
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
        .collect();
    let config =
        |key: &str| try_read(root, &["config", "--get", key]).map(|value| value.trim().to_owned());
    let configured = branch
        .and_then(|branch| config(&format!("branch.{branch}.pushRemote")))
        .or_else(|| config("remote.pushDefault"))
        .or_else(|| branch.and_then(|branch| config(&format!("branch.{branch}.remote"))));
    configured
        .filter(|name| remotes.contains(name))
        .or_else(|| remotes.iter().find(|name| *name == "origin").cloned())
        .or_else(|| (remotes.len() == 1).then(|| remotes[0].clone()))
        .filter(|name| !name.starts_with('-'))
}

fn exists(root: &str, reference: &str) -> bool {
    try_read(root, &["show-ref", "--verify", "--quiet", reference]).is_some()
}

/// `git rev-list --left-right --count` prints the left side's count first.
fn parse_counts(text: &str) -> Option<(u32, u32)> {
    let mut counts = text.split_whitespace();
    let behind = counts.next()?.parse().ok()?;
    let ahead = counts.next()?.parse().ok()?;
    Some((ahead, behind))
}

fn operation(root: &str) -> Option<Operation> {
    let dir = try_read(root, &["rev-parse", "--absolute-git-dir"])?;
    let dir = Path::new(dir.trim_end_matches(['\r', '\n']));
    if dir.join("rebase-merge").exists() || dir.join("rebase-apply").exists() {
        Some(Operation::Rebase)
    } else if dir.join("MERGE_HEAD").exists() {
        Some(Operation::Merge)
    } else if dir.join("CHERRY_PICK_HEAD").exists() {
        Some(Operation::CherryPick)
    } else if dir.join("REVERT_HEAD").exists() {
        Some(Operation::Revert)
    } else {
        None
    }
}

#[derive(Debug, Default, PartialEq)]
pub struct Parsed {
    pub branch: Option<String>,
    pub head: Option<String>,
    pub files: Vec<ChangedFile>,
}

/// Reads porcelain v2 with `-z`: each entry ends with NUL, and a rename's
/// previous path is the entry after it.
pub fn parse(output: &str) -> Parsed {
    let mut parsed = Parsed::default();
    let mut entries = output.split('\0');
    while let Some(entry) = entries.next() {
        let (kind, rest) = entry.split_once(' ').unwrap_or((entry, ""));
        match kind {
            "#" => {
                if let Some(head) = rest.strip_prefix("branch.head ") {
                    parsed.branch = (head != "(detached)").then(|| head.to_owned());
                } else if let Some(oid) = rest.strip_prefix("branch.oid ") {
                    parsed.head = (oid != "(initial)").then(|| oid.to_owned());
                }
            }
            "1" => {
                let fields: Vec<&str> = rest.splitn(8, ' ').collect();
                if let [xy, .., path] = fields[..]
                    && fields.len() == 8
                {
                    parsed.files.push(ChangedFile {
                        path: path.to_owned(),
                        previous_path: None,
                        status: ordinary(xy),
                    });
                }
            }
            "2" => {
                let fields: Vec<&str> = rest.splitn(9, ' ').collect();
                let previous = entries.next();
                if let ([xy, .., score, path], Some(previous)) = (&fields[..], previous)
                    && fields.len() == 9
                {
                    let status = if score.starts_with('C') || xy.starts_with('C') {
                        FileStatus::Copied
                    } else {
                        FileStatus::Renamed
                    };
                    parsed.files.push(ChangedFile {
                        path: (*path).to_owned(),
                        previous_path: Some(previous.to_owned()),
                        status,
                    });
                }
            }
            "u" => {
                let fields: Vec<&str> = rest.splitn(10, ' ').collect();
                if let Some(path) = fields.get(9) {
                    parsed.files.push(ChangedFile {
                        path: (*path).to_owned(),
                        previous_path: None,
                        status: FileStatus::Conflicted,
                    });
                }
            }
            "?" if !rest.is_empty() => parsed.files.push(ChangedFile {
                path: rest.to_owned(),
                previous_path: None,
                status: FileStatus::Untracked,
            }),
            _ => {}
        }
    }
    parsed
}

/// One status for both sides: `XY` is the index's change, then the working
/// tree's, and `.` means none.
fn ordinary(xy: &str) -> FileStatus {
    if xy.contains('D') {
        FileStatus::Deleted
    } else if xy.contains('A') {
        FileStatus::Added
    } else if xy.contains('T') {
        FileStatus::TypeChanged
    } else {
        FileStatus::Modified
    }
}
