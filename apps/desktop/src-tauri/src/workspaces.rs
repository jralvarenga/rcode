//! The folders chats work in, and their git branches (FR-CH-1).
use crate::cli::{environment, process};
use serde::Serialize;
use std::{path::PathBuf, sync::atomic::AtomicBool, time::Duration};

const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// Checking out a large repository takes a while, and stopping it halfway
/// leaves the folder half changed.
const SWITCH_TIMEOUT: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branches {
    /// `None` when it isn't on a branch.
    current: Option<String>,
    /// The default one, which new branches start from.
    main: Option<String>,
    /// The ones with the latest commits first.
    names: Vec<String>,
}

/// Lists a folder's local branches, or `None` when git doesn't track it.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn workspace_branches(folder: String) -> Result<Option<Branches>, String> {
    blocking(move || branches(&folder)).await
}

/// Switches branches the way `git switch` does. Git refuses when that would
/// lose changes, and its reason is returned. A new branch starts from the
/// default one, whatever is checked out.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn switch_branch(folder: String, name: String, create: bool) -> Result<(), String> {
    blocking(move || switch(&folder, &name, create)).await
}

/// The branch a folder was on at some moment (in milliseconds), from what git
/// remembers of switching between them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn workspace_branch_at(folder: String, at: i64) -> Result<Option<String>, String> {
    blocking(move || branch_at(&folder, at / 1000)).await
}

pub(crate) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "Git didn't answer. Try again.".to_owned())?
}

pub(crate) fn git(folder: &str, args: &[&str]) -> Result<process::Capture, String> {
    git_for(READ_TIMEOUT, folder, args)
}

fn git_for(timeout: Duration, folder: &str, args: &[&str]) -> Result<process::Capture, String> {
    run_git(timeout, folder, args, None)
}

pub(crate) fn run_git(
    timeout: Duration,
    folder: &str,
    args: &[&str],
    index: Option<&std::path::Path>,
) -> Result<process::Capture, String> {
    let path = PathBuf::from(folder);
    if !path.is_absolute() || !path.is_dir() {
        return Err(format!("{folder} doesn't exist anymore."));
    }
    let env = environment::get(false);
    let git = env.resolve("git").ok_or("Git isn't installed.")?;
    let mut command = env.command(&git);
    if let Some(index) = index {
        command.args(["-c", "core.splitIndex=false"]);
        command.env("GIT_INDEX_FILE", index);
    }
    command.args(args).current_dir(path);
    process::run(
        command,
        timeout,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or_else(|| "Git couldn't start.".to_owned())
}

/// The files of a repository whose path ends with this one, relative to the
/// folder. Ignored files are left out.
pub fn files_ending_with(folder: &str, path: &str) -> Vec<String> {
    let mut pattern = String::from(":(glob)**/");
    for ch in path.chars() {
        // Names such as `[id].tsx` aren't patterns.
        if matches!(ch, '*' | '?' | '[' | ']' | '\\') {
            pattern.push('\\');
        }
        pattern.push(ch);
    }
    let args = [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--deduplicate",
        "--",
        &pattern,
    ];
    match git(folder, &args) {
        Ok(list) if list.success() => list
            .text()
            .split('\0')
            .filter(|name| !name.is_empty())
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    }
}

fn branches(folder: &str) -> Result<Option<Branches>, String> {
    let head = git(folder, &["branch", "--show-current"])?;
    if !head.success() {
        return Ok(None);
    }
    let list = git(
        folder,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname:lstrip=2)",
            "refs/heads",
        ],
    )?;
    if !list.success() {
        return Err("Git couldn't list the branches. Try again.".into());
    }
    let current = Some(head.text().trim().to_owned()).filter(|name| !name.is_empty());
    let mut names: Vec<_> = list.text().lines().map(str::to_owned).collect();
    // A repository without commits has a branch that isn't listed yet.
    if let Some(current) = current.as_ref().filter(|name| !names.contains(name)) {
        names.insert(0, current.clone());
    }
    Ok(Some(Branches {
        current,
        main: default_branch(folder)?,
        names,
    }))
}

/// The repository's default branch: the one its remote says, or else a local
/// `main` or `master`.
pub(crate) fn default_branch(folder: &str) -> Result<Option<String>, String> {
    let head = git(
        folder,
        &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    )?;
    // It can still name a branch that was renamed since.
    if let Some(main) = head.text().trim().strip_prefix("refs/remotes/origin/")
        && find_branch(folder, main).is_some()
    {
        return Ok(Some(main.to_owned()));
    }
    Ok(["main", "master"]
        .into_iter()
        .find(|name| exists(folder, &format!("refs/heads/{name}")))
        .map(str::to_owned))
}

/// A branch here or else on the remote, as a full reference, so a tag with the
/// same name can't take its place.
pub(crate) fn find_branch(folder: &str, name: &str) -> Option<String> {
    [
        format!("refs/heads/{name}"),
        format!("refs/remotes/origin/{name}"),
    ]
    .into_iter()
    .find(|reference| exists(folder, reference))
}

fn exists(folder: &str, reference: &str) -> bool {
    let args = ["show-ref", "--verify", "--quiet", reference];
    git(folder, &args).is_ok_and(|found| found.success())
}

fn branch_at(folder: &str, at: i64) -> Result<Option<String>, String> {
    let log = git(
        folder,
        &[
            "reflog",
            "show",
            "--date=unix",
            "--format=%gd%x09%gs",
            "HEAD",
        ],
    )?;
    if log.success()
        && let Some(name) = left_after(&log.text(), at)
    {
        // Without a branch, git notes the commit it was on.
        let is_commit = name.len() >= 40 && name.chars().all(|ch| ch.is_ascii_hexdigit());
        return Ok((!is_commit).then_some(name));
    }
    Ok(branches(folder)?.and_then(|branches| branches.current))
}

/// The branch that the first switch after a moment left. The latest are first.
fn left_after(log: &str, at: i64) -> Option<String> {
    log.lines().rev().find_map(|line| {
        let (entry, action) = line.split_once('\t')?;
        let time: i64 = entry
            .strip_prefix("HEAD@{")?
            .strip_suffix('}')?
            .parse()
            .ok()?;
        let (from, _) = action
            .strip_prefix("checkout: moving from ")?
            .split_once(" to ")?;
        (time > at).then(|| from.to_owned())
    })
}

pub(crate) fn switch(folder: &str, name: &str, create: bool) -> Result<(), String> {
    if name.is_empty() || name.starts_with('-') {
        return Err("That isn't a valid branch name.".into());
    }
    let start = if create {
        default_branch(folder)?.and_then(|main| find_branch(folder, &main))
    } else {
        None
    };
    let mut args = vec!["switch"];
    if create {
        args.extend(["--no-track", "-c", name]);
        args.extend(start.as_deref());
    } else {
        args.extend(["--no-guess", name]);
    }
    // Without a default branch, it starts from what is checked out.
    let parent = if create && start.is_none() {
        let result = git(folder, &["symbolic-ref", "--quiet", "HEAD"])?;
        result.success().then(|| result.text().trim().to_owned())
    } else {
        start.clone()
    };
    let result = git_for(SWITCH_TIMEOUT, folder, &args)?;
    if result.success() {
        if let Some(parent) = parent {
            // The checkout succeeded even if the repository config is read-only.
            let _ = git(
                folder,
                &["config", &format!("branch.{name}.rcode-base"), &parent],
            );
        }
        return Ok(());
    }
    if result.status.is_none() {
        return Err(
            "Git took too long, so rcode stopped it. Check the folder in a terminal.".into(),
        );
    }
    Err(git_error(&result))
}

/// Git's own reason, without the word it starts with. Progress can come first.
pub(crate) fn git_error(result: &process::Capture) -> String {
    let error = String::from_utf8_lossy(&result.stderr);
    let error = error.trim();
    ["fatal: ", "error: "]
        .iter()
        .find_map(|mark| {
            let start = error.find(mark)?;
            (start == 0 || error[..start].ends_with('\n')).then(|| &error[start + mark.len()..])
        })
        .unwrap_or(error)
        .to_owned()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn knows_the_branch_of_a_moment() {
        let log = "HEAD@{30}\tcheckout: moving from b to c\nHEAD@{25}\tcommit: x\nHEAD@{20}\tcheckout: moving from a to b\n";
        assert_eq!(left_after(log, 10).as_deref(), Some("a"));
        assert_eq!(left_after(log, 20).as_deref(), Some("b"));
        assert_eq!(left_after(log, 30), None);
    }

    #[test]
    fn lists_creates_and_switches_branches() {
        let root = std::env::temp_dir().join(format!("rcode-branches-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let folder = root.to_str().unwrap();
        assert!(branches(folder).unwrap().is_none());

        assert!(git(folder, &["init", "-b", "main"]).unwrap().success());
        let unborn = branches(folder).unwrap().unwrap();
        assert_eq!(unborn.names, ["main"]);
        let commit = [
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.com",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-m",
            "a",
        ];
        assert!(git(folder, &commit).unwrap().success());

        switch(folder, "feat/a", true).unwrap();
        assert_eq!(
            branches(folder).unwrap().unwrap().current.as_deref(),
            Some("feat/a")
        );
        // A new branch starts from the default one, not from what is there.
        assert!(git(folder, &commit).unwrap().success());
        switch(folder, "feat/b", true).unwrap();
        let read = |args: &[&str]| git(folder, args).unwrap().text().trim().to_owned();
        assert_eq!(
            read(&["rev-parse", "HEAD"]),
            read(&["rev-parse", "refs/heads/main"])
        );
        assert_eq!(
            read(&["config", "branch.feat/b.rcode-base"]),
            "refs/heads/main"
        );
        // The remote's default branch wins, unless it was renamed since.
        let head = ["symbolic-ref", "refs/remotes/origin/HEAD"];
        let point = |name: &str| {
            let remote = format!("refs/remotes/origin/{name}");
            assert!(git(folder, &[head[0], head[1], &remote]).unwrap().success());
            default_branch(folder).unwrap()
        };
        assert_eq!(point("feat/a").as_deref(), Some("feat/a"));
        assert_eq!(point("gone").as_deref(), Some("main"));
        // A tag with the same name must not change what the branch is called.
        assert!(git(folder, &["tag", "feat/a"]).unwrap().success());
        switch(folder, "main", false).unwrap();
        assert_eq!(
            branch_at(folder, i64::MAX).unwrap().as_deref(),
            Some("main")
        );
        assert!(
            branches(folder)
                .unwrap()
                .unwrap()
                .names
                .contains(&"feat/a".into())
        );
        assert_eq!(branches(folder).unwrap().unwrap().names.len(), 3);
        assert!(switch(folder, "missing", false).is_err());
        assert!(switch(folder, "--detach", false).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
