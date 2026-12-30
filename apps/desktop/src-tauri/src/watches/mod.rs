//! Reads how something an agent waits for stands right now: a pull request,
//! the checks of a commit, a command, a file, a process or a web address.
//!
//! It only reads. The window keeps each watch, compares what this returns with
//! what it saw before, and decides when to wake the agent. Pull requests and
//! checks are read from GitHub, GitLab, Bitbucket Cloud, Origin or Azure
//! DevOps through their own CLIs, so rcode never holds their tokens.
mod azure;
mod bitbucket;
mod github;
mod gitlab;
mod origin;
pub(crate) mod remote;
mod self_hosted;

use crate::agents::sessions::risk::Guard;
use crate::cli::{environment, process};
use remote::Host;
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::{Duration, UNIX_EPOCH},
};

const CLI_TIMEOUT: Duration = Duration::from_secs(30);
const COMMAND_TIMEOUT: Duration = Duration::from_secs(120);
const URL_TIMEOUT: Duration = Duration::from_secs(10);
/// What a command shows of its output, from the end.
const MAX_OUTPUT: usize = 4000;
/// How much of a file is searched, from the end, so a huge log stays quick.
const MAX_SEARCHED: u64 = 4 * 1024 * 1024;
/// What a review or comment shows of its text. Review bots write long
/// summaries, so it keeps enough for the agent to know what they found.
const MAX_BODY: usize = 2000;

/// What to read, as the window describes it.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Target {
    /// Its number, or a link to it.
    PullRequest {
        pr: String,
        host: Option<Host>,
    },
    /// A branch, tag or commit of the folder's repository.
    Checks {
        #[serde(rename = "ref")]
        reference: String,
        host: Option<Host>,
    },
    Command {
        command: String,
    },
    File {
        path: String,
        text: Option<String>,
    },
    Process {
        pid: u32,
    },
    Url {
        url: String,
    },
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    name: String,
    /// `queued`, `running`, `passed`, `failed`, `skipped` or `cancelled`.
    status: &'static str,
    url: Option<String>,
}

impl Check {
    fn new(name: &str, status: &'static str, url: Option<&str>) -> Self {
        Self {
            name: name.to_owned(),
            status,
            url: url
                .filter(|url| url.starts_with("https://"))
                .map(str::to_owned),
        }
    }
}

/// A review, a comment, or a comment on a line of the diff.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    /// The host's own id, so an edit is known as the same note.
    id: String,
    author: String,
    /// What a review decided, or `commented`.
    state: String,
    at: String,
    /// When it was last edited, or `at`.
    updated: String,
    body: String,
    /// The file and line an inline comment is on.
    path: Option<String>,
    line: Option<i64>,
}

impl Note {
    fn new(
        id: String,
        author: &str,
        state: String,
        at: &str,
        updated: Option<&str>,
        body: &str,
    ) -> Self {
        Self {
            id,
            author: if author.is_empty() { "someone" } else { author }.to_owned(),
            state,
            at: at.to_owned(),
            updated: updated
                .filter(|text| !text.is_empty())
                .unwrap_or(at)
                .to_owned(),
            body: shorten(body.trim(), MAX_BODY),
            path: None,
            line: None,
        }
    }

    fn on(mut self, path: Option<&str>, line: Option<i64>) -> Self {
        self.path = path.filter(|path| !path.is_empty()).map(str::to_owned);
        self.line = line.filter(|line| *line > 0);
        self
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Snapshot {
    PullRequest {
        host: Host,
        number: i64,
        title: String,
        url: String,
        state: &'static str,
        head: String,
        checks: Vec<Check>,
        reviews: Vec<Note>,
        comments: Vec<Note>,
        review_decision: Option<String>,
        mergeable: Option<String>,
    },
    Checks {
        host: Host,
        sha: String,
        checks: Vec<Check>,
    },
    Command {
        exit_code: Option<i32>,
        output: String,
    },
    File {
        exists: bool,
        size: u64,
        modified: i64,
        matches: usize,
        last_match_end: Option<u64>,
        line: Option<String>,
    },
    Process {
        running: bool,
    },
    Url {
        status: Option<u16>,
        error: Option<String>,
    },
}

/// How the target stands now. `folder` is where a command runs and where the
/// repository and its host are found.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn watch_snapshot(target: Target, folder: Option<PathBuf>) -> Result<Snapshot, String> {
    crate::app::async_runtime::spawn_blocking(move || snapshot(target, folder))
        .await
        .map_err(|_| "rcode couldn't read it.".to_owned())?
}

/// Why a command the agent wants repeated needs the person's approval first,
/// by the same rules as Full access.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn watch_command_risk(command: String, folders: Vec<String>) -> Option<String> {
    Guard::new(&folders)
        .command(&command, None)
        .map(str::to_owned)
}

fn snapshot(target: Target, folder: Option<PathBuf>) -> Result<Snapshot, String> {
    let workspace = folder
        .as_deref()
        .filter(|folder| folder.is_absolute() && folder.is_dir());
    if matches!(target, Target::Command { .. }) && folder.is_some() && workspace.is_none() {
        return Err("The chat's workspace folder is unavailable.".into());
    }
    let folder = workspace;
    match target {
        Target::PullRequest { pr, host } => {
            let pr = pr.trim().trim_start_matches(['#', '!']);
            if !remote::is_pull_request(pr) {
                return Err("That isn't a pull request number or link.".into());
            }
            let repository = remote::locate(host, Some(pr), folder);
            match repository.host {
                Host::Github => github::pull_request(pr, &repository, folder),
                Host::Gitlab => gitlab::merge_request(pr, &repository, folder),
                Host::Bitbucket => bitbucket::pull_request(pr, &repository),
                Host::Origin => origin::change(pr, folder),
                Host::Forgejo | Host::BitbucketDataCenter => {
                    self_hosted::pull_request(pr, &repository)
                }
                Host::Azure => azure::pull_request(pr, &repository),
            }
        }
        Target::Checks { reference, host } => {
            let is_safe = !reference.is_empty()
                && reference.len() < 256
                && !reference.starts_with('-')
                && !reference.contains(char::is_whitespace);
            if !is_safe {
                return Err("That isn't a branch, tag or commit.".into());
            }
            let folder =
                folder.ok_or("Checks are read from the chat's folder, and it has none.")?;
            let repository = remote::locate(host, None, Some(folder));
            match repository.host {
                Host::Github => github::checks(&reference, folder),
                Host::Gitlab => gitlab::checks(&reference, folder),
                Host::Bitbucket => bitbucket::checks(&reference, &repository),
                Host::Origin => origin::checks(&reference, folder),
                Host::Forgejo | Host::BitbucketDataCenter => {
                    self_hosted::checks(&reference, &repository)
                }
                Host::Azure => azure::checks(&reference, &repository),
            }
        }
        Target::Command { command } => run_command(&command, folder),
        Target::File { path, text } => read_file(Path::new(&path), text.as_deref()),
        Target::Process { pid } => read_process(pid),
        Target::Url { url } => read_url(&url),
    }
}

/// Runs a host's CLI. Every argument is its own, so nothing in it is read by
/// a shell, and callers check that none starts with `-` where a value goes.
fn run_cli(
    binary: &str,
    host: &str,
    folder: Option<&Path>,
    args: &[String],
) -> Result<String, String> {
    let env = environment::get(false);
    let path = env
        .resolve(binary)
        .ok_or_else(|| format!("{host}'s CLI ({binary}) isn't installed."))?;
    let mut command = env.command(&path);
    if let Some(folder) = folder {
        command.current_dir(folder);
    }
    command
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_PROMPT", "1")
        .args(args);
    let result = process::run(
        command,
        CLI_TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or_else(|| format!("{host}'s CLI couldn't start."))?;
    if !result.success() {
        let message = String::from_utf8_lossy(&result.stderr);
        let line = message
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .map(|line| shorten(line, 300));
        return Err(line.unwrap_or_else(|| format!("{host} couldn't be read.")));
    }
    Ok(result.text())
}

/// A JSON value as text, or empty.
fn text(value: &serde_json::Value) -> &str {
    value.as_str().unwrap_or_default()
}

/// A rerun lists the same check again, and only its latest run counts.
fn dedupe(mut checks: Vec<Check>) -> Vec<Check> {
    let mut seen = std::collections::HashSet::new();
    checks.reverse();
    checks.retain(|check| seen.insert(check.name.clone()));
    checks.reverse();
    checks
}

/// Puts one segment of an API path into a form that can't change the path.
fn encode(segment: &str) -> String {
    segment
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

#[cfg(windows)]
fn run_command(_script: &str, _folder: Option<&Path>) -> Result<Snapshot, String> {
    Err("Command watches are not supported on Windows.".into())
}

#[cfg(not(windows))]
fn run_command(script: &str, folder: Option<&Path>) -> Result<Snapshot, String> {
    if script.trim().is_empty() {
        return Err("There is no command to run.".into());
    }
    let env = environment::get(false);
    let mut command = env.command(Path::new("/bin/sh"));
    command.arg("-c").arg(script);
    if let Some(folder) = folder {
        command.current_dir(folder);
    }
    let result = process::run(
        command,
        COMMAND_TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or("The command couldn't start.")?;
    let output = result.combined();
    Ok(Snapshot::Command {
        // A command that ran out of time has no exit code.
        exit_code: result.status.and_then(|status| status.code()),
        output: tail(output.trim(), MAX_OUTPUT),
    })
}

fn read_file(path: &Path, text: Option<&str>) -> Result<Snapshot, String> {
    if !path.is_absolute() {
        return Err("A watched file needs its absolute path.".into());
    }
    let Ok(metadata) = path.metadata() else {
        return Ok(Snapshot::File {
            exists: false,
            size: 0,
            modified: 0,
            matches: 0,
            last_match_end: None,
            line: None,
        });
    };
    if metadata.is_dir() {
        return Err("That's a folder, not a file.".into());
    }
    let modified = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |time| time.as_millis() as i64);
    let (matches, line, last_match_end) = match text.filter(|text| !text.is_empty()) {
        Some(text) => search(path, metadata.len(), text),
        None => (0, None, None),
    };
    Ok(Snapshot::File {
        exists: true,
        size: metadata.len(),
        modified,
        matches,
        line,
        last_match_end,
    })
}

/// Counts the lines with `text` near the end of the file, and the last one.
fn search(path: &Path, size: u64, text: &str) -> (usize, Option<String>, Option<u64>) {
    let Ok(mut file) = File::open(path) else {
        return (0, None, None);
    };
    let start = size.saturating_sub(MAX_SEARCHED);
    if file.seek(SeekFrom::Start(start)).is_err() {
        return (0, None, None);
    }
    let mut bytes = Vec::new();
    if file.take(MAX_SEARCHED).read_to_end(&mut bytes).is_err() {
        return (0, None, None);
    }
    let mut count = 0;
    let mut line = None;
    let mut last_end = None;
    let mut offset = start;
    let needle = text.as_bytes();
    for row in bytes.split_inclusive(|byte| *byte == b'\n') {
        if let Some(index) = row.windows(needle.len()).rposition(|part| part == needle) {
            count += 1;
            last_end = Some(offset + (index + needle.len()) as u64);
            line = Some(shorten(String::from_utf8_lossy(row).trim(), 300));
        }
        offset += row.len() as u64;
    }
    (count, line, last_end)
}

fn read_process(pid: u32) -> Result<Snapshot, String> {
    if pid <= 1 || pid > i32::MAX as u32 {
        return Err("That isn't a process id.".into());
    }
    Ok(Snapshot::Process {
        running: is_running(pid)?,
    })
}

#[cfg(unix)]
fn is_running(pid: u32) -> Result<bool, String> {
    // SAFETY: signal 0 checks that the process exists without touching it.
    let result = unsafe { libc::kill(pid as i32, 0) };
    Ok(result == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
}

/// Windows has no signal to check with, so this asks its own process list.
#[cfg(not(unix))]
fn is_running(pid: u32) -> Result<bool, String> {
    let mut command = std::process::Command::new("tasklist");
    command.args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"]);
    let result = process::run(
        command,
        CLI_TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .filter(process::Capture::success)
    .ok_or("The running processes couldn't be read.")?;
    // Without a match it prints a sentence, in the language of the system.
    Ok(result.text().contains(&format!("\"{pid}\"")))
}

fn read_url(url: &str) -> Result<Snapshot, String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only http and https addresses can be watched.".into());
    }
    let client = reqwest::blocking::Client::builder()
        .user_agent("rcode")
        .timeout(URL_TIMEOUT)
        .redirect(reqwest::redirect::Policy::limited(5))
        .build()
        .map_err(|_| "rcode couldn't make the request.")?;
    Ok(match client.get(url).send() {
        Ok(response) => Snapshot::Url {
            status: Some(response.status().as_u16()),
            error: None,
        },
        // Not answering yet is what a watch on a server that starts waits for.
        Err(error) => Snapshot::Url {
            status: None,
            error: Some(if error.is_timeout() {
                "It didn't answer in time.".into()
            } else if error.is_connect() {
                "Nothing answered.".into()
            } else {
                "The request failed.".into()
            }),
        },
    })
}

fn shorten(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_owned(),
    }
}

fn tail(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text.to_owned();
    }
    let start = text.char_indices().nth(count - max).map_or(0, |(at, _)| at);
    format!("…{}", &text[start..])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_what_isnt_a_pull_request_or_ref() {
        for bad in [
            "",
            "--web",
            "17 --web",
            "https://github.com/me/app",
            "12345678901",
        ] {
            let target = Target::PullRequest {
                pr: bad.into(),
                host: None,
            };
            assert!(snapshot(target, None).is_err(), "{bad}");
        }
        let target = Target::Checks {
            reference: "--help".into(),
            host: None,
        };
        assert!(snapshot(target, Some(PathBuf::from("/"))).is_err());
    }

    #[test]
    fn encodes_a_path_segment() {
        assert_eq!(encode("feat/x y"), "feat%2Fx%20y");
        assert_eq!(encode("group/app"), "group%2Fapp");
    }

    #[test]
    fn notes_fall_back_to_when_they_were_written() {
        let note = Note::new("1".into(), "", "commented".into(), "t1", Some(""), " hi ");
        assert_eq!(
            (
                note.author.as_str(),
                note.updated.as_str(),
                note.body.as_str()
            ),
            ("someone", "t1", "hi")
        );
        let inline = note.on(Some("src/a.rs"), Some(0));
        assert_eq!(
            (inline.path.as_deref(), inline.line),
            (Some("src/a.rs"), None)
        );
    }

    #[test]
    fn checks_never_keep_a_link_that_isnt_https() {
        assert_eq!(Check::new("a", "passed", Some("file:///etc")).url, None);
        let checks = dedupe(vec![
            Check::new("build", "failed", None),
            Check::new("lint", "passed", None),
            Check::new("build", "queued", None),
        ]);
        let names: Vec<_> = checks
            .iter()
            .map(|check| (check.name.as_str(), check.status))
            .collect();
        assert_eq!(names, [("lint", "passed"), ("build", "queued")]);
    }

    #[test]
    fn finds_text_in_a_file_and_notices_it_missing() {
        let dir = std::env::temp_dir().join(format!("rcode-watch-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("build.log");
        std::fs::write(&path, "starting\nready on :3000\nready on :3001\n").unwrap();
        let Snapshot::File {
            exists,
            matches,
            line,
            ..
        } = read_file(&path, Some("ready")).unwrap()
        else {
            panic!("not a file");
        };
        assert!(exists);
        assert_eq!((matches, line.as_deref()), (2, Some("ready on :3001")));
        let gone = read_file(&dir.join("none.log"), None).unwrap();
        assert!(matches!(gone, Snapshot::File { exists: false, .. }));
        assert!(read_file(Path::new("relative.log"), None).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn knows_whether_a_process_runs() {
        let running = read_process(std::process::id()).unwrap();
        assert_eq!(running, Snapshot::Process { running: true });
        assert!(read_process(1).is_err());
        assert!(read_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn reports_how_a_command_ended() {
        let Snapshot::Command { exit_code, output } = run_command("echo hi; exit 3", None).unwrap()
        else {
            panic!("not a command");
        };
        assert_eq!((exit_code, output.as_str()), (Some(3), "hi"));
    }

    #[test]
    fn asks_before_repeating_a_risky_command() {
        let folders = vec!["/work/app".to_owned()];
        assert!(watch_command_risk("gh run list".into(), folders.clone()).is_none());
        assert!(watch_command_risk("rm -rf ~".into(), folders).is_some());
    }

    #[test]
    fn keeps_the_end_of_long_output() {
        assert_eq!(tail("abcdef", 3), "…def");
        assert_eq!(shorten("abcdef", 3), "abc…");
        assert_eq!(tail("ab", 3), "ab");
    }
}

#[cfg(test)]
mod live_check {
    #[test]
    #[ignore]
    fn live_watch_reads_this_repository() {
        let folder = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let target = super::Target::PullRequest {
            pr: "15".into(),
            host: None,
        };
        let snapshot = super::snapshot(target, Some(folder.clone())).unwrap();
        println!(
            "{}",
            serde_json::to_string(&snapshot)
                .unwrap()
                .chars()
                .take(600)
                .collect::<String>()
        );
        let target = super::Target::Checks {
            reference: "main".into(),
            host: None,
        };
        println!(
            "{:?}",
            super::snapshot(target, Some(folder)).map(|_| "checks ok")
        );
    }
}
