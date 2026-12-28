//! What a paired device can do in a checkout: branches, commits, pushes and
//! pull requests. Nothing here ever forces git past a refusal.
use super::{
    DIFF, READ_TIMEOUT, Scratch, checked, commit_of, current_branch, cut, default_reference,
    empty_tree, has_reference, holds_home, must, read, remotes, require_root, run, run_until,
    status::porcelain,
};
use crate::workspaces::{blocking, default_branch, switch};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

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

/// Where a push goes: a remote's name, or an address when the branch has one
/// of its own, as `gh pr checkout` sets for a pull request from a fork.
fn push_target(root: &str, branch: &str) -> Option<String> {
    config(root, &format!("branch.{branch}.pushRemote"))
        .or_else(|| config(root, "remote.pushDefault"))
        .or_else(|| config(root, &format!("branch.{branch}.remote")))
        // `.` is this repository, for a branch that follows another one here.
        .filter(|name| name != ".")
        .or_else(|| remote_of(root, None))
}

/// The branch on the remote that this one goes to, when it was pushed before.
/// One that only starts from another branch follows it as well, and must never
/// be pushed to it, unless git was told to push that way.
fn upstream_of(root: &str, branch: &str, remote: &str) -> Option<String> {
    if config(root, &format!("branch.{branch}.remote"))? != remote {
        return None;
    }
    let merge = config(root, &format!("branch.{branch}.merge"))?;
    let name = merge.strip_prefix("refs/heads/")?;
    if !remotes(root).iter().any(|known| known == remote) {
        // An address has no branches here to look at, and was set on purpose.
        return Some(name.to_owned());
    }
    let is_foreign = name != branch
        && (!matches!(
            config(root, "push.default").as_deref(),
            Some("upstream" | "tracking")
        ) || default_branch(root).ok().flatten().as_deref() == Some(name));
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

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn checkout_init(folder: String) -> Result<(), String> {
    blocking(move || {
        if holds_home(Path::new(&folder), crate::terminals::home().as_deref()) {
            return Err("rcode doesn't make a repository of your home folder.".into());
        }
        if super::root_of(&folder)?.is_some() {
            return Ok(());
        }
        must(&folder, &["init"], READ_TIMEOUT, None).map(|_| ())
    })
    .await
}

/// Checks a branch out, and says which one it's on then.
#[cfg_attr(feature = "desktop", tauri::command)]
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
#[cfg_attr(feature = "desktop", tauri::command)]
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
#[cfg_attr(feature = "desktop", tauri::command)]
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
#[cfg_attr(feature = "desktop", tauri::command)]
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
#[cfg_attr(feature = "desktop", tauri::command)]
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

/// The person's index as it was, to put back when a commit isn't made.
struct Staged {
    index: PathBuf,
    /// `None` when there was no index yet.
    before: Option<Vec<u8>>,
    head: Option<String>,
}

impl Staged {
    fn keep(root: &str) -> Result<Self, String> {
        let index = read(
            root,
            &["rev-parse", "--path-format=absolute", "--git-path", "index"],
        )
        .map(PathBuf::from)
        .ok_or("Git couldn't find its index.")?;
        let before = index
            .is_file()
            .then(|| fs::read(&index))
            .transpose()
            .map_err(|error| error.to_string())?;
        let head = commit_of(root, "HEAD");
        Ok(Self {
            index,
            before,
            head,
        })
    }

    /// Goes through git's own lock, so it never writes over another git.
    fn put_back(&self, root: &str) {
        let Some(before) = &self.before else { return };
        // One that was stopped late can have made the commit after all.
        if commit_of(root, "HEAD") != self.head {
            return;
        }
        let mut lock = self.index.clone().into_os_string();
        lock.push(".lock");
        let Ok(mut file) = fs::File::create_new(&lock) else {
            return;
        };
        let is_written = file.write_all(before).and_then(|()| file.sync_all());
        drop(file);
        if is_written.is_err() || fs::rename(&lock, &self.index).is_err() {
            let _ = fs::remove_file(&lock);
        }
    }
}

/// The ones `git add` can take. A file whose rename or removal is staged is
/// neither here nor in the index, and `git add` fails for all of them then.
pub(crate) fn addable(root: &str, paths: &[String]) -> Result<Vec<String>, String> {
    let is_here = |path: &&String| Path::new(root).join(path).symlink_metadata().is_ok();
    let (mut found, gone): (Vec<_>, Vec<_>) = paths.iter().partition(is_here);
    let mut tracked = Vec::new();
    for some in gone.chunks(200) {
        let mut args = vec!["--literal-pathspecs", "ls-files", "-z", "--"];
        args.extend(some.iter().map(|path| path.as_str()));
        let list = must(root, &args, READ_TIMEOUT, None)?.text();
        tracked.extend(list.split('\0').map(str::to_owned));
    }
    found.extend(gone.into_iter().filter(|path| tracked.contains(path)));
    Ok(found.into_iter().cloned().collect())
}

/// The chosen files that were only removed from git, as `git rm --cached`
/// does, and are still in the folder. Committed by name, git adds them again.
/// So all that is staged is committed for them, which has to be chosen too.
pub(crate) fn forgotten(root: &str, paths: &[String]) -> Result<Vec<String>, String> {
    let staged = |filter: &[&str]| {
        let mut args = vec!["diff", "--cached", "--name-only", "--no-renames", "-z"];
        args.extend(filter);
        let list = must(root, &args, READ_TIMEOUT, None)?.text();
        Ok::<Vec<String>, String>(list.split_terminator('\0').map(str::to_owned).collect())
    };
    let is_file = |path: &str| {
        Path::new(root)
            .join(path)
            .symlink_metadata()
            .is_ok_and(|found| !found.is_dir())
    };
    let mut found = staged(&["--diff-filter=D"])?;
    found.retain(|path| paths.contains(path) && is_file(path));
    if let Some(first) = found.first()
        && let Some(other) = staged(&[])?.iter().find(|path| !paths.contains(path))
    {
        return Err(format!(
            "{first} was removed from git but is still in the folder. Git can only commit that along with everything that is staged, so choose {other} too."
        ));
    }
    Ok(found)
}

/// Commits everything, or only some files, whatever was staged before. `None`
/// when there is nothing to commit.
#[cfg_attr(feature = "desktop", tauri::command)]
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
    let staged = Staged::keep(&root)?;
    let made = add_and_commit(&root, message, paths);
    if made.is_err() {
        staged.put_back(&root);
    }
    made
}

fn add_and_commit(
    root: &str,
    message: &str,
    paths: Option<&[String]>,
) -> Result<Option<Committed>, String> {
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
    let forgotten = forgotten(root, paths.unwrap_or_default())?;
    let adds = paths
        .map(|paths| {
            let mut paths = paths.to_vec();
            paths.retain(|path| !forgotten.contains(path));
            addable(root, &paths)
        })
        .transpose()?
        .map(|paths| paths.join("\0"));
    // An empty list would add nothing, which git calls a mistake.
    if adds.as_deref() != Some("") {
        let args = with_paths(&["add", "-A"]);
        must(root, &args, WRITE_TIMEOUT, adds.as_deref())?;
    }

    let mut check = vec!["--literal-pathspecs", "diff", "--cached", "--quiet", "--"];
    // `git diff` takes no list of files, so past some it looks at everything.
    if let Some(paths) = paths.filter(|paths| paths.len() <= 500) {
        check.extend(paths.iter().map(String::as_str));
    }
    let is_merging = read(root, &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).is_some();
    if !is_merging && run(root, &check, READ_TIMEOUT, None)?.success() {
        return Ok(None);
    }

    let mut file = tempfile::NamedTempFile::new().map_err(|error| error.to_string())?;
    file.write_all(message.as_bytes())
        .map_err(|error| error.to_string())?;
    let file = file.path().to_string_lossy().into_owned();
    let mut args = if input.is_some() && forgotten.is_empty() {
        with_paths(&["commit", "--only"])
    } else {
        vec!["commit"]
    };
    args.extend(["--quiet", "-F", &file]);
    must(root, &args, WRITE_TIMEOUT, input)?;
    Ok(Some(Committed {
        sha: commit_of(root, "HEAD").ok_or("Git didn't make the commit.")?,
        subject: read(root, &["log", "-1", "--format=%s"]).unwrap_or_default(),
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

/// The pushes that run, by the action they are part of.
static PUSHES: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(Mutex::default);

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn checkout_push(
    folder: String,
    expected_branch: String,
    action_id: String,
) -> Result<Pushed, String> {
    let cancel = Arc::new(AtomicBool::new(false));
    PUSHES
        .lock()
        .unwrap()
        .insert(action_id.clone(), cancel.clone());
    let pushed = blocking(move || push(&folder, &expected_branch, &cancel)).await;
    PUSHES.lock().unwrap().remove(&action_id);
    pushed
}

/// Stops an action's push, when one runs.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn checkout_cancel_push(action_id: String) {
    if let Some(cancel) = PUSHES.lock().unwrap().get(&action_id) {
        cancel.store(true, Ordering::SeqCst);
    }
}

pub(super) fn push(folder: &str, expected: &str, cancel: &AtomicBool) -> Result<Pushed, String> {
    let root = require_root(folder)?;
    require_branch(&root, Some(expected))?;
    if commit_of(&root, "HEAD").is_none() {
        return Err("There are no commits to push yet.".into());
    }
    let remote = push_target(&root, expected)
        .ok_or("This repository has no remote to push to. Add one first.")?;
    let has_name = remotes(&root).contains(&remote);
    // What a branch pulls from stays when it's pushed somewhere else.
    let follows = config(&root, &format!("branch.{expected}.remote"));
    let known = upstream_of(&root, expected, &remote);
    let target = known.clone().unwrap_or_else(|| expected.to_owned());
    let sets_upstream = has_name
        && known.is_none()
        && follows.is_none_or(|follows| follows == remote || follows == ".");
    // An address can have a token in it, so it's never shown.
    let shown = if has_name {
        format!("{remote}/{target}")
    } else {
        target.clone()
    };
    let done = |is_up_to_date| Pushed {
        is_up_to_date,
        branch: expected.to_owned(),
        upstream: shown.clone(),
        is_new_upstream: sets_upstream,
    };
    if has_name && known.is_some() {
        let range = format!("refs/remotes/{remote}/{target}..HEAD");
        if read(&root, &["rev-list", "--count", &range, "--"]).as_deref() == Some("0") {
            return Ok(done(true));
        }
    }
    let spec = format!("refs/heads/{expected}:refs/heads/{target}");
    let mut args = vec!["push", "--quiet"];
    if sets_upstream {
        args.push("--set-upstream");
    }
    args.extend(["--end-of-options", &remote, &spec]);
    let result = run_until(&root, &args, WRITE_TIMEOUT, None, cancel)?;
    let said = String::from_utf8_lossy(&result.stderr).into_owned();
    if !result.success() && (said.contains("(fetch first)") || said.contains("(non-fast-forward)"))
    {
        return Err(format!(
            "{shown} has commits that aren't here. Pull them first."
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

/// What a pull request of this branch would have, and where it goes: `base`,
/// or what the branch started from.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn checkout_pull_request_context(
    folder: String,
    base: Option<String>,
) -> Result<PullRequestContext, String> {
    blocking(move || pull_request_context(&folder, base)).await
}

pub(super) fn pull_request_context(
    folder: &str,
    chosen: Option<String>,
) -> Result<PullRequestContext, String> {
    let root = require_root(folder)?;
    let branch =
        current_branch(&root).ok_or("This checkout isn't on a branch. Switch to one first.")?;
    let remote = remote_of(&root, None).ok_or("This repository has no remote.")?;
    let prefix = format!("refs/remotes/{remote}/");
    // What it started from, unless that was never pushed.
    let started_from = || {
        ["rcode-base", "gh-merge-base"].iter().find_map(|key| {
            let base = config(&root, &format!("branch.{branch}.{key}"))?;
            let name = base
                .strip_prefix(&prefix)
                .or_else(|| base.strip_prefix("refs/heads/"))
                .unwrap_or(&base);
            (name != branch && has_reference(&root, &format!("{prefix}{name}")))
                .then(|| name.to_owned())
        })
    };
    let base = chosen
        .or_else(started_from)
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

/// Who has the repository at an address: `someone` in
/// `https://github.com/someone/app.git` and `git@github.com:someone/app.git`.
pub(super) fn owner_of(address: &str) -> Option<&str> {
    let address = address.trim_end_matches('/');
    let (before, _) = address.rsplit_once('/')?;
    let owner = before.rsplit(['/', ':']).next()?;
    (!owner.is_empty() && (address.contains("://") || address.contains('@'))).then_some(owner)
}

/// The branch as GitHub finds it: with its owner when it's in a fork.
pub(super) fn head_for(root: &str, branch: &str) -> String {
    let Some(target) = push_target(root, branch) else {
        return branch.to_owned();
    };
    let name = upstream_of(root, branch, &target).unwrap_or_else(|| branch.to_owned());
    let all = remotes(root);
    let address = |remote: &str| {
        if all.iter().any(|known| known == remote) {
            read(root, &["remote", "get-url", "--push", remote])
        } else {
            Some(remote.to_owned())
        }
    };
    // The one `gh` opens pull requests in, chosen the way it does.
    let base = all
        .iter()
        .find(|remote| config(root, &format!("remote.{remote}.gh-resolved")).is_some())
        .map(String::as_str)
        .or_else(|| {
            ["upstream", "github", "origin"]
                .into_iter()
                .find(|name| all.iter().any(|known| known == name))
        });
    let into = base.and_then(address);
    let from = address(&target);
    match (
        from.as_deref().and_then(owner_of),
        into.as_deref().and_then(owner_of),
    ) {
        (Some(from), Some(into)) if !from.eq_ignore_ascii_case(into) => format!("{from}:{name}"),
        _ => name,
    }
}

/// Opens a pull request on GitHub, and answers with its link.
#[cfg_attr(feature = "desktop", tauri::command)]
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
        // It can have another name on the remote.
        let head = head_for(&root, &head);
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
