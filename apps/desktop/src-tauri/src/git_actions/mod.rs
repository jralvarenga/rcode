//! Built-in git for a chat's checkout: its status, committing chosen files,
//! pushing its branch and opening a pull request on its host (FR-PR-2).
mod branch;
mod commit;
pub(crate) mod hosts;
pub(crate) mod publish;
mod push;
mod status;
#[cfg(all(test, unix))]
mod tests;

use crate::cli::{environment, process};
use crate::watches::remote::Host;
use crate::workspaces::blocking;
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Duration,
};

pub use publish::{Published, Visibility};
pub use status::GitStatus;

/// Reads stay short. Hooks, signing and pushes can take much longer.
const READ_TIMEOUT: Duration = Duration::from_secs(30);
const WRITE_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// How the checkout stands now, or `None` outside a git repository. It only
/// reads: no lock is taken and nothing is fetched.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn git_status(folder: String) -> Result<Option<GitStatus>, String> {
    blocking(move || crate::checkout_scans::one_at_a_time(&folder, || status::read_status(&folder)))
        .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Committed {
    sha: String,
}

/// Commits exactly these files, relative to the repository's root, and leaves
/// whatever else was staged as it was.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn git_commit(
    folder: String,
    message: String,
    paths: Vec<String>,
    expected_branch: String,
) -> Result<Committed, String> {
    blocking(move || {
        commit::commit(&folder, &message, &paths, &expected_branch).map(|sha| Committed { sha })
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pushed {
    remote: String,
    branch: String,
}

/// Pushes the branch to the branch of the same name on its remote, never
/// with force.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn git_push(folder: String, expected_branch: String) -> Result<Pushed, String> {
    blocking(move || {
        push::push(&folder, &expected_branch).map(|(remote, branch)| Pushed { remote, branch })
    })
    .await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Created {
    url: String,
    /// It was open already, so nothing was made.
    existed: bool,
}

/// Opens a pull request (a merge request on GitLab) for the pushed branch, or
/// returns the one that is open already.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_pull_request(
    folder: String,
    title: String,
    body: String,
    base: String,
    draft: bool,
    expected_branch: String,
    upstream: Option<String>,
) -> Result<Created, String> {
    blocking(move || {
        let request = hosts::Request {
            title: title.trim().to_owned(),
            body,
            base: base.trim().to_owned(),
            draft,
            upstream,
        };
        hosts::create(&folder, &request, &expected_branch)
            .map(|(url, existed)| Created { url, existed })
    })
    .await
}

/// Makes a repository on a host for a checkout without a remote, adds it as
/// `origin` and pushes the branch. `repository` is `owner/name`.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn publish_repository(
    folder: String,
    host: Host,
    hostname: String,
    repository: String,
    visibility: Visibility,
) -> Result<Published, String> {
    blocking(move || publish::publish(&folder, host, &hostname, &repository, visibility)).await
}

/// The repository a GitHub fork's pull request opens on, such as
/// `owner/name`, so the person sees it first. `None` when it isn't a fork.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_upstream(folder: String) -> Result<Option<String>, String> {
    blocking(move || hosts::upstream(&folder)).await
}

/// The address of the repository a checkout pushes to, on its host.
pub(crate) fn repository_page(folder: &str) -> Result<String, String> {
    let status = status::read_status(folder)?.ok_or("This folder isn't in a Git repository.")?;
    let remote = status
        .remote
        .as_deref()
        .ok_or("This repository has no remote.")?;
    let url = read(&status.root, &["remote", "get-url", "--push", remote])?;
    let hosts::Place { hostname, path, .. } = hosts::locate(url.trim())?;
    Ok(format!("https://{hostname}/{path}"))
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    subject: String,
    body: String,
}

/// The commits of the checked-out branch that `base` doesn't have, newest
/// first, at most 100, to write a pull request's description from.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn branch_commits(folder: String, base: String) -> Result<Vec<Commit>, String> {
    blocking(move || commits(&folder, &base)).await
}

fn commits(folder: &str, base: &str) -> Result<Vec<Commit>, String> {
    let root = root_of(folder)?.ok_or("This folder isn't in a Git repository.")?;
    if base.is_empty() || base.starts_with('-') {
        return Ok(Vec::new());
    }
    let remote = status::push_remote(&root, None);
    let candidates = remote
        .iter()
        .map(|remote| format!("refs/remotes/{remote}/{base}"))
        .chain([format!("refs/heads/{base}")]);
    let Some(reference) = candidates.into_iter().find(|reference| {
        try_read(&root, &["show-ref", "--verify", "--quiet", reference]).is_some()
    }) else {
        return Ok(Vec::new());
    };
    let range = format!("{reference}..HEAD");
    let log = read(
        &root,
        &["log", "--max-count=100", "--format=%s%x1f%b%x1e", &range],
    )?;
    Ok(parse_log(&log))
}

/// Each commit ends with RS, and its subject ends with US.
fn parse_log(log: &str) -> Vec<Commit> {
    log.split('\x1e')
        .filter_map(|entry| {
            let (subject, body) = entry.trim_start_matches('\n').split_once('\x1f')?;
            Some(Commit {
                subject: subject.trim().to_owned(),
                body: body.trim().to_owned(),
            })
        })
        .collect()
}

/// Makes a branch from what is checked out, keeping uncommitted files and
/// every commit, and switches to it. The branch it came from doesn't move.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_branch_here(folder: String, name: String) -> Result<(), String> {
    blocking(move || branch::create_here(&folder, &name)).await
}

/// Runs git in a repository without prompting for anything. `input` goes to
/// its stdin, which is closed after it.
pub(crate) fn run(
    root: &str,
    args: &[&str],
    input: Option<&str>,
    timeout: Duration,
) -> Result<process::Capture, String> {
    let path = PathBuf::from(root);
    if !path.is_absolute() || !path.is_dir() {
        return Err(format!("{root} doesn't exist anymore."));
    }
    let env = environment::get(false);
    let git = env.resolve("git").ok_or("Git isn't installed.")?;
    let mut command = env.command(&git);
    quiet(&mut command);
    command.args(args).current_dir(path);
    run_command(command, input, timeout).ok_or_else(|| "Git couldn't start.".to_owned())
}

/// Nothing may wait for a person: no password prompt, no editor, and paths
/// are never patterns.
fn quiet(command: &mut std::process::Command) {
    command
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .env("GIT_SEQUENCE_EDITOR", "true")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GCM_INTERACTIVE", "never");
}

/// Runs a command, writing `input` to its stdin and then closing it, so a
/// program that reads to the end doesn't wait.
pub(crate) fn run_command(
    command: std::process::Command,
    input: Option<&str>,
    timeout: Duration,
) -> Option<process::Capture> {
    process::run(
        command,
        timeout,
        &AtomicBool::new(false),
        // An empty input still needs a pipe to close.
        Some(input.unwrap_or_default()),
        |_, _, stdin| {
            stdin.take();
            false
        },
    )
}

/// Git's answer when it succeeded, or why it didn't.
pub(crate) fn read(root: &str, args: &[&str]) -> Result<String, String> {
    let result = run(root, args, None, READ_TIMEOUT)?;
    if result.success() {
        return Ok(result.text());
    }
    if result.status.is_none() {
        return Err("Git took too long to answer. Try again.".into());
    }
    Err(crate::workspaces::git_error(&result))
}

/// Git's answer when it succeeded, else `None`.
pub(crate) fn try_read(root: &str, args: &[&str]) -> Option<String> {
    read(root, args).ok()
}

/// What failed, from the end of what a command wrote, since hooks print the
/// reason last.
pub(crate) fn output_of(result: &process::Capture) -> String {
    const LIMIT: usize = 4000;
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&result.stdout).trim(),
        String::from_utf8_lossy(&result.stderr).trim()
    );
    let text = text.trim();
    if text.len() <= LIMIT {
        return text.to_owned();
    }
    let mut start = text.len() - LIMIT;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    format!("…{}", &text[start..])
}

/// Writes paths for `--pathspec-from-file`, separated by NUL, so no name is
/// too long for the command line or read as an option.
pub(crate) fn pathspec_file(paths: &[String]) -> Result<tempfile::NamedTempFile, String> {
    use std::io::Write;
    let mut file = tempfile::NamedTempFile::new().map_err(|error| error.to_string())?;
    for path in paths {
        file.write_all(path.as_bytes())
            .and_then(|()| file.write_all(b"\0"))
            .map_err(|error| error.to_string())?;
    }
    file.flush().map_err(|error| error.to_string())?;
    Ok(file)
}

/// The repository's root, or `None` when the folder isn't in one.
pub(crate) fn root_of(folder: &str) -> Result<Option<String>, String> {
    if !Path::new(folder).is_dir() {
        return Err(format!("{folder} doesn't exist anymore."));
    }
    let result = run(
        folder,
        &["rev-parse", "--show-toplevel"],
        None,
        READ_TIMEOUT,
    )?;
    if result.status.is_none() {
        return Err("Git took too long to find the repository.".into());
    }
    Ok(result
        .success()
        .then(|| result.text().trim_end_matches(['\r', '\n']).to_owned())
        .filter(|root| !root.is_empty()))
}
