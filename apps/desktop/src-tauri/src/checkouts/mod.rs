//! Git in one checkout: how it stands, its branches, commits, pushes and diffs
//! (FR-RM-1). Paired devices use it, only in the folders rcode lists.
pub mod actions;
pub mod files;
pub(crate) use actions::{addable, forgotten};
pub mod review;
pub mod status;
#[cfg(all(test, unix))]
mod tests;

use crate::cli::{
    environment,
    process::{self, Capture},
};
use crate::workspaces::{git_error, run_git};
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// A capture stops growing here, so this much means that some is missing.
const MOST_OUTPUT: usize = 8 * 1024 * 1024;

/// Runs git where nobody can answer it: it fails instead of asking.
fn run(
    folder: &str,
    args: &[&str],
    timeout: Duration,
    input: Option<&str>,
) -> Result<Capture, String> {
    run_until(folder, args, timeout, input, &AtomicBool::new(false))
}

/// The same, until someone cancels it.
fn run_until(
    folder: &str,
    args: &[&str],
    timeout: Duration,
    input: Option<&str>,
    cancel: &AtomicBool,
) -> Result<Capture, String> {
    let path = PathBuf::from(folder);
    if !path.is_absolute() || !path.is_dir() {
        return Err(format!("{folder} doesn't exist anymore."));
    }
    let env = environment::get(false);
    let git = env.resolve("git").ok_or("Git isn't installed.")?;
    let mut command = env.command(&git);
    command
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_EDITOR", "true")
        .args(args)
        .current_dir(path);
    let result = process::run(command, timeout, cancel, input, |_, _, stdin| {
        // All of the input is in by now, and git waits for its end.
        stdin.take();
        false
    });
    match result {
        Some(result) if result.success() || !cancel.load(Ordering::SeqCst) => Ok(result),
        _ if cancel.load(Ordering::SeqCst) => Err("Canceled.".into()),
        _ => Err("Git couldn't start.".into()),
    }
}

/// The same, where failing is an error with git's own reason.
fn must(
    folder: &str,
    args: &[&str],
    timeout: Duration,
    input: Option<&str>,
) -> Result<Capture, String> {
    checked(run(folder, args, timeout, input)?)
}

fn checked(result: Capture) -> Result<Capture, String> {
    if result.success() {
        return Ok(result);
    }
    if result.status.is_none() {
        return Err(
            "Git took too long, so rcode stopped it. Check the folder in a terminal.".into(),
        );
    }
    let reason = git_error(&result);
    Err(if reason.is_empty() {
        // Hooks and `git commit` can say why on the other output.
        let text = result.text().trim().to_owned();
        if text.is_empty() {
            "Git couldn't do it.".into()
        } else {
            text
        }
    } else {
        reason
    })
}

/// What a command prints, or `None` when it fails or prints nothing.
fn read(folder: &str, args: &[&str]) -> Option<String> {
    let result = run(folder, args, READ_TIMEOUT, None).ok()?;
    let text = result.text().trim().to_owned();
    (result.success() && !text.is_empty()).then_some(text)
}

/// Whether a repository has the person's whole home folder in it, as dotfiles
/// can. A device must never get to read or commit all of that.
fn holds_home(root: &Path, home: Option<&Path>) -> bool {
    let real = |path: &Path| path.canonicalize().unwrap_or_else(|_| path.to_owned());
    home.is_some_and(|home| real(home).starts_with(real(root)))
}

/// The top of a folder's checkout, or `None` when git doesn't track it. One
/// that has the home folder in it counts as none.
fn root_of(folder: &str) -> Result<Option<String>, String> {
    let result = run(
        folder,
        &["rev-parse", "--show-toplevel"],
        READ_TIMEOUT,
        None,
    )?;
    if result.status.is_none() {
        return Err("Git took too long to find the repository.".into());
    }
    let root = result.text().trim_end_matches(['\r', '\n']).to_owned();
    let is_usable = result.success()
        && !root.is_empty()
        && !holds_home(Path::new(&root), crate::terminals::home().as_deref());
    Ok(is_usable.then_some(root))
}

fn require_root(folder: &str) -> Result<String, String> {
    root_of(folder)?.ok_or_else(|| "Git doesn't track this folder.".into())
}

/// The branch that is checked out, one without commits included.
fn current_branch(root: &str) -> Option<String> {
    read(root, &["symbolic-ref", "--quiet", "--short", "HEAD"])
}

/// A commit's full id. Never lets a name pass as an option.
fn commit_of(root: &str, name: &str) -> Option<String> {
    let name = format!("{name}^{{commit}}");
    read(
        root,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &name,
        ],
    )
}

fn has_reference(root: &str, reference: &str) -> bool {
    let args = ["show-ref", "--verify", "--quiet", reference];
    run(root, &args, READ_TIMEOUT, None).is_ok_and(|found| found.success())
}

fn remotes(root: &str) -> Vec<String> {
    read(root, &["remote"])
        .map(|names| names.lines().map(str::to_owned).collect())
        .unwrap_or_default()
}

/// The repository's default branch, as the remote has it when there is one.
fn default_reference(root: &str) -> Option<String> {
    let name = crate::workspaces::default_branch(root).ok()??;
    [
        format!("refs/remotes/origin/{name}"),
        format!("refs/heads/{name}"),
    ]
    .into_iter()
    .find(|reference| has_reference(root, reference))
}

/// The tree of a repository without any files.
fn empty_tree(root: &str) -> Result<String, String> {
    read(root, &["hash-object", "-t", "tree", "--stdin"])
        .ok_or_else(|| "Git couldn't resolve the empty tree.".into())
}

/// An index of its own with every new file in it, so they show in a diff and
/// the person's index stays as it is.
struct Scratch<'a> {
    root: &'a str,
    index: PathBuf,
    _folder: tempfile::TempDir,
}

impl<'a> Scratch<'a> {
    fn new(root: &'a str, head: Option<&str>) -> Result<Self, String> {
        let folder = tempfile::tempdir().map_err(|error| error.to_string())?;
        let index = folder.path().join("index");
        let scratch = Self {
            root,
            index,
            _folder: folder,
        };
        let own = read(
            root,
            &["rev-parse", "--path-format=absolute", "--git-path", "index"],
        );
        if let Some(own) = own.filter(|path| Path::new(path).is_file()) {
            std::fs::copy(own, &scratch.index).map_err(|error| error.to_string())?;
        } else {
            scratch.run(&["read-tree", head.unwrap_or("--empty")])?;
        }
        scratch.run(&["add", "--intent-to-add", "--", "."])?;
        Ok(scratch)
    }

    fn run(&self, args: &[&str]) -> Result<Capture, String> {
        checked(run_git(READ_TIMEOUT, self.root, args, Some(&self.index))?)
    }
}

/// How every diff is read: never through a program the repository names.
const DIFF: [&str; 7] = [
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--ignore-submodules=dirty",
    "--ita-invisible-in-index",
    "--find-renames",
];

/// The start of a text, cut between two letters.
fn cut(text: &str, most: usize) -> &str {
    let mut end = most.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}
