//! How a checkout stands, and the branches it can be switched to.
use super::{
    MOST_OUTPUT, READ_TIMEOUT, default_reference, has_reference, must, read, root_of, run,
};
use crate::workspaces::{blocking, default_branch};
use serde::Serialize;
use std::{collections::HashMap, fs::File, io::Read, path::Path};

/// Counting the lines of new files means reading them, so it stops here.
const MOST_COUNTED: usize = 200;
const LARGEST_COUNTED: u64 = 1024 * 1024;

#[derive(Debug, PartialEq, Serialize)]
pub struct ChangedFile {
    pub path: String,
    pub insertions: u64,
    pub deletions: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub root: String,
    /// `None` when it isn't on a branch.
    pub branch: Option<String>,
    pub head_sha: Option<String>,
    pub is_default: bool,
    pub has_remote: bool,
    pub files: Vec<ChangedFile>,
    pub insertions: u64,
    pub deletions: u64,
    pub has_upstream: bool,
    /// Commits its upstream doesn't have, or the default branch without one.
    pub ahead: u64,
    pub behind: u64,
    pub ahead_of_default: Option<u64>,
}

/// How a folder's checkout stands, or `None` when git doesn't track it.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn checkout_status(folder: String) -> Result<Option<Status>, String> {
    blocking(move || crate::checkout_scans::one_at_a_time(&folder, || status(&folder))).await
}

/// What `git status --porcelain=v2 --branch -z` says.
#[derive(Debug, Default, PartialEq)]
pub(super) struct Porcelain {
    head: Option<String>,
    branch: Option<String>,
    upstream: Option<String>,
    ahead: u64,
    behind: u64,
    /// Each path, and whether git doesn't track it yet.
    paths: Vec<(String, bool)>,
    pub(super) has_conflicts: bool,
}

fn parse(text: &str) -> Porcelain {
    let mut found = Porcelain::default();
    for entry in text.split('\0') {
        if let Some(header) = entry.strip_prefix("# ") {
            let (name, value) = header.split_once(' ').unwrap_or((header, ""));
            match name {
                "branch.oid" if value != "(initial)" => found.head = Some(value.to_owned()),
                "branch.head" if value != "(detached)" => found.branch = Some(value.to_owned()),
                "branch.upstream" => found.upstream = Some(value.to_owned()),
                "branch.ab" => {
                    let mut counts = value.split(' ').map(|count| {
                        count
                            .trim_start_matches(['+', '-'])
                            .parse::<u64>()
                            .unwrap_or_default()
                    });
                    found.ahead = counts.next().unwrap_or_default();
                    found.behind = counts.next().unwrap_or_default();
                }
                _ => {}
            }
            continue;
        }
        let (kind, rest) = entry.split_once(' ').unwrap_or((entry, ""));
        // How many fields come before the path.
        let path = match kind {
            "1" => rest.splitn(8, ' ').nth(7),
            "u" => {
                found.has_conflicts = true;
                rest.splitn(10, ' ').nth(9)
            }
            "?" => Some(rest),
            _ => None,
        };
        if let Some(path) = path {
            found.paths.push((path.to_owned(), kind == "?"));
        }
    }
    found
}

pub(super) fn porcelain(root: &str) -> Result<Porcelain, String> {
    let args = [
        "--no-optional-locks",
        "status",
        "--porcelain=v2",
        "--branch",
        "-z",
        "--untracked-files=all",
        "--no-renames",
        "--ignore-submodules=dirty",
    ];
    let result = must(root, &args, READ_TIMEOUT, None)?;
    if result.stdout.len() >= MOST_OUTPUT {
        return Err("The checkout has too many changes to list.".into());
    }
    Ok(parse(&result.text()))
}

/// The lines each tracked file gained and lost since the last commit.
fn counts(root: &str) -> HashMap<String, (u64, u64)> {
    let args = [
        "--no-optional-locks",
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        "--no-renames",
        "--ignore-submodules=dirty",
        "--numstat",
        "-z",
        "HEAD",
        "--",
    ];
    let Ok(result) = must(root, &args, READ_TIMEOUT, None) else {
        // Without a commit yet there is nothing to compare with.
        return HashMap::new();
    };
    result
        .text()
        .split('\0')
        .filter_map(|line| {
            let mut fields = line.splitn(3, '\t');
            // Binary files have a dash instead.
            let added = fields.next()?.parse().unwrap_or_default();
            let deleted = fields.next()?.parse().unwrap_or_default();
            Some((fields.next()?.to_owned(), (added, deleted)))
        })
        .collect()
}

fn count_lines(path: &Path) -> u64 {
    let Ok(about) = path.symlink_metadata() else {
        return 0;
    };
    if !about.is_file() || about.len() > LARGEST_COUNTED {
        return 0;
    }
    let mut bytes = Vec::new();
    let read = File::open(path).and_then(|file| file.take(LARGEST_COUNTED).read_to_end(&mut bytes));
    if read.is_err() || bytes.contains(&0) {
        return 0;
    }
    let ends = bytes.iter().filter(|byte| **byte == b'\n').count() as u64;
    ends + u64::from(bytes.last().is_some_and(|last| *last != b'\n'))
}

pub(super) fn status(folder: &str) -> Result<Option<Status>, String> {
    let Some(root) = root_of(folder)? else {
        return Ok(None);
    };
    let found = porcelain(&root)?;
    let mut counted = if found.paths.is_empty() || found.head.is_none() {
        HashMap::new()
    } else {
        counts(&root)
    };
    let mut left = MOST_COUNTED;
    let files: Vec<_> = found
        .paths
        .into_iter()
        .map(|(path, is_new)| {
            let (insertions, deletions) = counted.remove(&path).unwrap_or_else(|| {
                if !is_new && found.head.is_some() || left == 0 {
                    return (0, 0);
                }
                left -= 1;
                (count_lines(&Path::new(&root).join(&path)), 0)
            });
            ChangedFile {
                path,
                insertions,
                deletions,
            }
        })
        .collect();
    let default = default_branch(&root)?;
    let is_default = found.branch.is_some() && found.branch == default;
    let ahead_of_default = if is_default || found.head.is_none() {
        None
    } else {
        default_reference(&root).and_then(|reference| {
            let range = format!("{reference}..HEAD");
            read(&root, &["rev-list", "--count", &range, "--"])?
                .parse()
                .ok()
        })
    };
    // Its upstream can be gone from the remote, and is only a name then.
    let has_upstream = found
        .upstream
        .as_ref()
        .is_some_and(|name| has_reference(&root, &format!("refs/remotes/{name}")));
    Ok(Some(Status {
        has_remote: read(&root, &["remote"]).is_some(),
        branch: found.branch,
        head_sha: found.head,
        is_default,
        insertions: files.iter().map(|file| file.insertions).sum(),
        deletions: files.iter().map(|file| file.deletions).sum(),
        files,
        has_upstream,
        ahead: if has_upstream {
            found.ahead
        } else {
            ahead_of_default.unwrap_or_default()
        },
        behind: if has_upstream { found.behind } else { 0 },
        ahead_of_default,
        root,
    }))
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reference {
    pub name: String,
    pub is_remote: bool,
    /// The remote's name, in front of the branch's.
    pub remote: Option<String>,
    /// The full name of what it follows, like `refs/remotes/origin/main`.
    pub upstream: Option<String>,
    pub is_current: bool,
    pub is_default: bool,
    /// The checkout it's in, since git keeps a branch to one.
    pub worktree: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct References {
    /// Whether the folder is the top of its repository.
    is_root: bool,
    has_remote: bool,
    /// The ones with the latest commits first.
    pub refs: Vec<Reference>,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn checkout_refs(folder: String) -> Result<Option<References>, String> {
    blocking(move || references(&folder)).await
}

pub(super) fn references(folder: &str) -> Result<Option<References>, String> {
    let Some(root) = root_of(folder)? else {
        return Ok(None);
    };
    let list = must(
        &root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname)%00%(symref)%00%(upstream)%00%(HEAD)%00%(worktreepath)",
            "refs/heads",
            "refs/remotes",
        ],
        READ_TIMEOUT,
        None,
    )?;
    let remotes = super::remotes(&root);
    let default = default_branch(&root)?;
    let mut refs: Vec<_> = list
        .text()
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\0');
            let full = fields.next()?;
            let mut next = || fields.next().filter(|field| !field.is_empty());
            // `origin/HEAD` only points at another one.
            if next().is_some() {
                return None;
            }
            let upstream = next().map(str::to_owned);
            let is_current = next() == Some("*");
            let worktree = next().map(str::to_owned);
            if let Some(name) = full.strip_prefix("refs/heads/") {
                return Some(Reference {
                    is_default: default.as_deref() == Some(name),
                    name: name.to_owned(),
                    is_remote: false,
                    remote: None,
                    upstream,
                    is_current,
                    worktree,
                });
            }
            let name = full.strip_prefix("refs/remotes/")?;
            let remote = remotes
                .iter()
                .filter(|remote| {
                    name.strip_prefix(remote.as_str())
                        .is_some_and(|rest| rest.starts_with('/'))
                })
                .max_by_key(|remote| remote.len());
            Some(Reference {
                name: name.to_owned(),
                is_remote: true,
                remote: remote.cloned(),
                upstream: None,
                is_current: false,
                is_default: default
                    .as_ref()
                    .is_some_and(|default| name == format!("origin/{default}")),
                worktree: None,
            })
        })
        .collect();
    // A repository without commits has a branch that isn't listed yet.
    if let Some(name) = super::current_branch(&root)
        && !refs.iter().any(|one| !one.is_remote && one.name == name)
    {
        refs.insert(
            0,
            Reference {
                is_default: default.as_ref() == Some(&name),
                name,
                is_remote: false,
                remote: None,
                upstream: None,
                is_current: true,
                worktree: Some(root.clone()),
            },
        );
    }
    let same = |a: &str, b: &str| matches!((Path::new(a).canonicalize(), Path::new(b).canonicalize()), (Ok(a), Ok(b)) if a == b);
    Ok(Some(References {
        is_root: same(folder, &root),
        has_remote: !remotes.is_empty(),
        refs,
    }))
}

/// Asks the remote what it has. Only for the counts, so it gives up soon.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn checkout_fetch(folder: String) -> Result<(), String> {
    blocking(move || {
        let Some(root) = root_of(&folder)? else {
            return Ok(());
        };
        let Some(remote) =
            super::actions::remote_of(&root, super::current_branch(&root).as_deref())
        else {
            return Ok(());
        };
        let args = [
            "fetch",
            "--quiet",
            "--no-write-fetch-head",
            "--end-of-options",
            &remote,
        ];
        super::checked(run(&root, &args, std::time::Duration::from_secs(20), None)?).map(|_| ())
    })
    .await
}

#[cfg(test)]
mod parsing {
    use super::*;

    #[test]
    fn reads_every_kind_of_entry() {
        let text = "# branch.oid abc\0# branch.head feat/a\0# branch.upstream origin/feat/a\0\
            # branch.ab +2 -1\0\
            1 .M N... 100644 100644 100644 a a src/a b.ts\0\
            u UU N... 1 1 1 1 a b c both.ts\0? new file.txt\0";
        let found = parse(text);
        assert_eq!(found.branch.as_deref(), Some("feat/a"));
        assert_eq!((found.ahead, found.behind), (2, 1));
        assert!(found.has_conflicts);
        let paths: Vec<_> = found
            .paths
            .iter()
            .map(|(path, is_new)| (path.as_str(), *is_new))
            .collect();
        assert_eq!(
            paths,
            [
                ("src/a b.ts", false),
                ("both.ts", false),
                ("new file.txt", true)
            ]
        );
        let empty = parse("# branch.oid (initial)\0# branch.head (detached)\0");
        assert_eq!(empty, Porcelain::default());
    }
}
