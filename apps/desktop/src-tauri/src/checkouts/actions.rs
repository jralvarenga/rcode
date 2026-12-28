//! What a paired device can do in a checkout: branches, commits, pushes and
//! pull requests. Nothing here ever forces git past a refusal.
use super::{
    DIFF, READ_TIMEOUT, Scratch, checked, commit_of, current_branch, cut, default_reference,
    empty_tree, has_reference, must, read, remotes, require_root, run,
    status::{porcelain, status},
};
use crate::workspaces::{blocking, default_branch, switch};
use serde::Serialize;
use std::{io::Write, time::Duration};

/// Hooks can run tests, and a push can have a lot to send.
const WRITE_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// What an agent reads to write a commit message or a pull request.
const MOST_SUMMARY: usize = 20_000;
const MOST_PATCH: usize = 50_000;

fn config(root: &str, key: &str) -> Option<String> {
    read(root, &["config", "--get", key])
}

/// Where a branch is pushed: its own remote, or else the usual one.
pub(super) fn remote_of(root: &str, branch: Option<&str>) -> Option<String> {
    let all = remotes(root);
    let known = |name: String| all.contains(&name).then_some(name);
    branch
        .and_then(|branch| {
            config(root, &format!("branch.{branch}.pushRemote"))
                .and_then(known)
                .or_else(|| config(root, "remote.pushDefault").and_then(known))
                .or_else(|| config(root, &format!("branch.{branch}.remote")).and_then(known))
        })
        .or_else(|| known("origin".into()))
        .or_else(|| all.first().cloned())
}

/// The branch on the remote that this one goes to, when it was pushed before.
/// One that only starts from the default branch must never be pushed to it.
fn upstream_of(root: &str, branch: &str, remote: &str) -> Option<String> {
    if config(root, &format!("branch.{branch}.remote"))? != remote {
        return None;
    }
    let merge = config(root, &format!("branch.{branch}.merge"))?;
    let name = merge.strip_prefix("refs/heads/")?;
    let is_foreign = name != branch && default_branch(root).ok().flatten().as_deref() == Some(name);
    (!is_foreign && has_reference(root, &format!("refs/remotes/{remote}/{name}")))
        .then(|| name.to_owned())
}

fn require_branch(root: &str, expected: Option<&str>) -> Result<Option<String>, String> {
    let branch = current_branch(root);
    match expected {
        Some(expected) if branch.as_deref() != Some(expected) => Err(format!(
            "{expected} is no longer checked out. Nothing was changed."
        )),
        _ => Ok(branch),
    }
}

fn require_name(root: &str, name: &str) -> Result<(), String> {
    let is_fine = !name.starts_with('-')
        && run(
            root,
            &["check-ref-format", &format!("refs/heads/{name}")],
            READ_TIMEOUT,
            None,
        )?
        .success();
    is_fine
        .then_some(())
        .ok_or_else(|| "That isn't a valid branch name.".into())
}

#[tauri::command]
pub async fn checkout_init(folder: String) -> Result<(), String> {
    blocking(move || {
        if super::root_of(&folder)?.is_some() {
            return Ok(());
        }
        must(&folder, &["init"], READ_TIMEOUT, None).map(|_| ())
    })
    .await
}

/// Checks a branch out, and says which one it's on then.
#[tauri::command]
pub async fn checkout_switch(folder: String, name: String) -> Result<Option<String>, String> {
    blocking(move || switch_to(&folder, &name)).await
}

pub(super) fn switch_to(folder: &str, name: &str) -> Result<Option<String>, String> {
    let root = require_root(folder)?;
    require_name(&root, name)?;
    if has_reference(&root, &format!("refs/heads/{name}")) {
        switch(&root, name, false)?;
        return Ok(current_branch(&root));
    }
    let remote = remotes(&root)
        .into_iter()
        .filter(|remote| {
            name.strip_prefix(remote.as_str())
                .is_some_and(|rest| rest.starts_with('/'))
        })
        .max_by_key(String::len)
        .filter(|_| has_reference(&root, &format!("refs/remotes/{name}")))
        .ok_or_else(|| format!("There is no branch called {name}."))?;
    let own = &name[remote.len() + 1..];
    if has_reference(&root, &format!("refs/heads/{own}")) {
        switch(&root, own, false)?;
    } else {
        let start = format!("refs/remotes/{name}");
        let args = ["switch", "--track", "-c", own, &start];
        must(&root, &args, WRITE_TIMEOUT, None)?;
    }
    Ok(current_branch(&root))
}

/// Makes a branch without switching to it, from the default one as always.
#[tauri::command]
pub async fn checkout_create_branch(folder: String, name: String) -> Result<(), String> {
    blocking(move || create_branch(&folder, &name)).await
}

pub(super) fn create_branch(folder: &str, name: &str) -> Result<(), String> {
    let root = require_root(folder)?;
    require_name(&root, name)?;
    // As `switch_branch` picks it: the one here before the remote's.
    let start = default_branch(&root)?
        .and_then(|main| {
            [
                format!("refs/heads/{main}"),
                format!("refs/remotes/origin/{main}"),
            ]
            .into_iter()
            .find(|reference| has_reference(&root, reference))
        })
        .or_else(|| current_branch(&root).map(|name| format!("refs/heads/{name}")))
        .unwrap_or_else(|| "HEAD".into());
    must(
        &root,
        &["branch", "--no-track", name, &start],
        READ_TIMEOUT,
        None,
    )?;
    keep_base(&root, name, &start);
    Ok(())
}

/// Remembers what a branch started from, which its diffs compare it with.
fn keep_base(root: &str, name: &str, base: &str) {
    // The branch is there even if the repository's config can't be written.
    let _ = run(
        root,
        &["config", &format!("branch.{name}.rcode-base"), base],
        READ_TIMEOUT,
        None,
    );
}

/// Moves what isn't committed to a new branch, from what is checked out.
#[tauri::command]
pub async fn checkout_feature_branch(
    folder: String,
    name: String,
    expected_branch: Option<String>,
) -> Result<String, String> {
    blocking(move || feature_branch(&folder, &name, expected_branch.as_deref())).await
}

pub(super) fn feature_branch(
    folder: &str,
    name: &str,
    expected: Option<&str>,
) -> Result<String, String> {
    let root = require_root(folder)?;
    let before = require_branch(&root, expected)?;
    require_name(&root, name)?;
    let remote = remote_of(&root, None);
    let is_taken = |name: &str| {
        before.as_deref() == Some(name)
            || has_reference(&root, &format!("refs/heads/{name}"))
            || remote.as_ref().is_some_and(|remote| {
                has_reference(&root, &format!("refs/remotes/{remote}/{name}"))
            })
    };
    let free = std::iter::once(name.to_owned())
        .chain((2..100).map(|number| format!("{name}-{number}")))
        .find(|name| !is_taken(name))
        .ok_or("There are too many branches with this name.")?;
    must(
        &root,
        &["switch", "--no-track", "-c", &free],
        WRITE_TIMEOUT,
        None,
    )?;
    if let Some(before) = before {
        keep_base(&root, &free, &format!("refs/heads/{before}"));
    }
    Ok(free)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pulled {
    pub is_up_to_date: bool,
    pub branch: String,
    pub upstream: Option<String>,
}

/// Brings the remote's commits in, only when nothing has to be merged.
#[tauri::command]
pub async fn checkout_pull(folder: String) -> Result<Pulled, String> {
    blocking(move || pull(&folder)).await
}

pub(super) fn pull(folder: &str) -> Result<Pulled, String> {
    let root = require_root(folder)?;
    let branch =
        current_branch(&root).ok_or("This checkout isn't on a branch. Switch to one first.")?;
    let upstream = read(
        &root,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .ok_or_else(|| format!("{branch} has nothing to pull from. Push it first."))?;
    let before = commit_of(&root, "HEAD");
    let args = ["pull", "--no-rebase", "--ff-only", "--quiet"];
    let result = run(&root, &args, WRITE_TIMEOUT, None)?;
    let said = String::from_utf8_lossy(&result.stderr).into_owned();
    if said.contains("Not possible to fast-forward") {
        return Err(format!(
            "{branch} and {upstream} each have commits of their own. Merge them on the computer."
        ));
    }
    checked(result)?;
    Ok(Pulled {
        is_up_to_date: before == commit_of(&root, "HEAD"),
        branch,
        upstream: Some(upstream),
    })
}

#[derive(Debug, Serialize)]
pub struct CommitContext {
    pub summary: String,
    pub patch: String,
}

/// What a commit would have, for the agent that writes its message.
#[tauri::command]
pub async fn checkout_commit_context(
    folder: String,
    paths: Option<Vec<String>>,
) -> Result<Option<CommitContext>, String> {
    blocking(move || commit_context(&folder, paths.as_deref())).await
}

pub(super) fn commit_context(
    folder: &str,
    paths: Option<&[String]>,
) -> Result<Option<CommitContext>, String> {
    let root = require_root(folder)?;
    let head = commit_of(&root, "HEAD");
    let scratch = Scratch::new(&root, head.as_deref())?;
    let base = match head {
        Some(head) => head,
        None => empty_tree(&root)?,
    };
    let specs = literal(paths.unwrap_or_default());
    let diff = |mode: &str| {
        let mut args = DIFF.to_vec();
        args.extend([mode, base.as_str(), "--"]);
        args.extend(specs.iter().map(String::as_str));
        scratch.run(&args).map(|result| result.text())
    };
    let summary = diff("--name-status")?;
    if summary.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(CommitContext {
        summary: cut(&summary, MOST_SUMMARY).to_owned(),
        patch: cut(&diff("--patch")?, MOST_PATCH).to_owned(),
    }))
}

/// Paths as git should take them: from the top, and never as patterns.
pub(super) fn literal(paths: &[String]) -> Vec<String> {
    paths
        .iter()
        .map(|path| format!(":(top,literal){path}"))
        .collect()
}

#[derive(Debug, Serialize)]
pub struct Committed {
    pub sha: String,
    pub subject: String,
}

/// Commits everything, or only some files, whatever was staged before. `None`
/// when there is nothing to commit.
#[tauri::command]
pub async fn checkout_commit(
    folder: String,
    message: String,
    paths: Option<Vec<String>>,
    expected_branch: Option<String>,
) -> Result<Option<Committed>, String> {
    blocking(move || {
        commit(
            &folder,
            &message,
            paths.as_deref(),
            expected_branch.as_deref(),
        )
    })
    .await
}

pub(super) fn commit(
    folder: &str,
    message: &str,
    paths: Option<&[String]>,
    expected: Option<&str>,
) -> Result<Option<Committed>, String> {
    let root = require_root(folder)?;
    require_branch(&root, expected)?;
    // Adding them would commit the marks of the conflict as they are.
    if porcelain(&root)?.has_conflicts {
        return Err("There are conflicts here. Resolve them first.".into());
    }
    // There can be more of them than fit in a command.
    let list = paths.map(|paths| paths.join("\0"));
    let input = list.as_deref();
    let with_paths = |args: &[&'static str]| {
        let mut all = vec!["--literal-pathspecs"];
        all.extend(args);
        if input.is_some() {
            all.extend(["--pathspec-from-file=-", "--pathspec-file-nul"]);
        }
        all
    };
    must(&root, &with_paths(&["add", "-A"]), WRITE_TIMEOUT, input)?;

    let mut check = vec!["--literal-pathspecs", "diff", "--cached", "--quiet", "--"];
    // `git diff` takes no list of files, so past some it looks at everything.
    if let Some(paths) = paths.filter(|paths| paths.len() <= 500) {
        check.extend(paths.iter().map(String::as_str));
    }
    let is_merging = read(&root, &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).is_some();
    if !is_merging && run(&root, &check, READ_TIMEOUT, None)?.success() {
        return Ok(None);
    }

    let mut file = tempfile::NamedTempFile::new().map_err(|error| error.to_string())?;
    file.write_all(message.as_bytes())
        .map_err(|error| error.to_string())?;
    let file = file.path().to_string_lossy().into_owned();
    let mut args = with_paths(if input.is_some() {
        &["commit", "--only"]
    } else {
        &["commit"]
    });
    args.extend(["--quiet", "-F", &file]);
    must(&root, &args, WRITE_TIMEOUT, input)?;
    Ok(Some(Committed {
        sha: commit_of(&root, "HEAD").ok_or("Git didn't make the commit.")?,
        subject: read(&root, &["log", "-1", "--format=%s"]).unwrap_or_default(),
    }))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pushed {
    pub is_up_to_date: bool,
    pub branch: String,
    pub upstream: String,
    pub is_new_upstream: bool,
}

#[tauri::command]
pub async fn checkout_push(folder: String, expected_branch: String) -> Result<Pushed, String> {
    blocking(move || push(&folder, &expected_branch)).await
}

pub(super) fn push(folder: &str, expected: &str) -> Result<Pushed, String> {
    let root = require_root(folder)?;
    require_branch(&root, Some(expected))?;
    if commit_of(&root, "HEAD").is_none() {
        return Err("There are no commits to push yet.".into());
    }
    let remote = remote_of(&root, Some(expected))
        .ok_or("This repository has no remote to push to. Add one first.")?;
    let known = upstream_of(&root, expected, &remote);
    let target = known.clone().unwrap_or_else(|| expected.to_owned());
    let done = |is_up_to_date| Pushed {
        is_up_to_date,
        branch: expected.to_owned(),
        upstream: format!("{remote}/{target}"),
        is_new_upstream: known.is_none(),
    };
    if known.is_some() {
        let range = format!("refs/remotes/{remote}/{target}..HEAD");
        if read(&root, &["rev-list", "--count", &range, "--"]).as_deref() == Some("0") {
            return Ok(done(true));
        }
    }
    let spec = format!("refs/heads/{expected}:refs/heads/{target}");
    let mut args = vec!["push", "--quiet"];
    if known.is_none() {
        args.push("--set-upstream");
    }
    args.extend(["--end-of-options", &remote, &spec]);
    let result = run(&root, &args, WRITE_TIMEOUT, None)?;
    let said = String::from_utf8_lossy(&result.stderr).into_owned();
    if !result.success() && (said.contains("(fetch first)") || said.contains("(non-fast-forward)"))
    {
        return Err(format!(
            "{remote}/{target} has commits that aren't here. Pull them first."
        ));
    }
    checked(result)?;
    Ok(done(false))
}

#[derive(Debug, Serialize)]
pub struct PullRequestContext {
    pub base: String,
    pub commits: String,
    pub summary: String,
    pub patch: String,
}

/// What a pull request of this branch would have, and where it goes.
#[tauri::command]
pub async fn checkout_pull_request_context(folder: String) -> Result<PullRequestContext, String> {
    blocking(move || pull_request_context(&folder)).await
}

pub(super) fn pull_request_context(folder: &str) -> Result<PullRequestContext, String> {
    let root = require_root(folder)?;
    let branch =
        current_branch(&root).ok_or("This checkout isn't on a branch. Switch to one first.")?;
    let remote = remote_of(&root, None).ok_or("This repository has no remote.")?;
    let prefix = format!("refs/remotes/{remote}/");
    // What it started from, unless that was never pushed.
    let base = ["rcode-base", "gh-merge-base"]
        .iter()
        .find_map(|key| {
            let base = config(&root, &format!("branch.{branch}.{key}"))?;
            let name = base
                .strip_prefix(&prefix)
                .or_else(|| base.strip_prefix("refs/heads/"))
                .unwrap_or(&base);
            (name != branch && has_reference(&root, &format!("{prefix}{name}")))
                .then(|| name.to_owned())
        })
        .or(default_branch(&root)?)
        .ok_or("rcode can't tell which branch the pull request goes into.")?;
    let onto = [format!("{prefix}{base}"), format!("refs/heads/{base}")]
        .into_iter()
        .find(|reference| has_reference(&root, reference))
        .or_else(|| default_reference(&root))
        .ok_or("rcode can't tell which branch the pull request goes into.")?;
    let from = read(&root, &["merge-base", &onto, "HEAD"])
        .ok_or_else(|| format!("{branch} and {base} have nothing in common."))?;
    let range = format!("{from}..HEAD");
    let commits = read(&root, &["log", "--format=- %s%n%b", &range, "--"])
        .ok_or_else(|| format!("{branch} has no commits that {base} doesn't have."))?;
    let diff = |mode: &str| {
        let mut args = DIFF.to_vec();
        args.extend([mode, &range, "--"]);
        must(&root, &args, READ_TIMEOUT, None).map(|result| result.text())
    };
    Ok(PullRequestContext {
        commits: cut(&commits, MOST_SUMMARY).to_owned(),
        summary: cut(&diff("--stat")?, MOST_SUMMARY).to_owned(),
        patch: cut(&diff("--patch")?, MOST_PATCH).to_owned(),
        base,
    })
}

/// Opens a pull request on GitHub, and answers with its link.
#[tauri::command]
pub async fn checkout_open_pull_request(
    folder: String,
    title: String,
    body: String,
    base: String,
    head: String,
) -> Result<String, String> {
    blocking(move || {
        let root = require_root(&folder)?;
        require_branch(&root, Some(&head))?;
        let known = status(&root)?.is_some_and(|status| status.has_upstream);
        // It can have another name on the remote.
        let head = remote_of(&root, Some(&head))
            .filter(|_| known)
            .and_then(|remote| upstream_of(&root, &head, &remote))
            .unwrap_or(head);
        // Joined, so a title that starts with a dash is still a title.
        let args = [
            "pr".to_owned(),
            "create".to_owned(),
            format!("--title={title}"),
            format!("--body={body}"),
            format!("--base={base}"),
            format!("--head={head}"),
        ];
        let args: Vec<_> = args.iter().map(String::as_str).collect();
        let made = crate::worktrees::gh(&root, &args, Duration::from_secs(60))?;
        made.text()
            .lines()
            .rev()
            .map(str::trim)
            .find(|line| line.starts_with("https://"))
            .map(str::to_owned)
            .ok_or_else(|| "GitHub didn't say where the pull request is.".into())
    })
    .await
}
