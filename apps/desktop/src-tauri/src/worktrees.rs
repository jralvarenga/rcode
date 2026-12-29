//! A repository's git worktrees, so several chats can work on it without
//! sharing a checkout (FR-PR-2).
use crate::app::AppHandle;
use crate::{
    cli::{
        environment,
        process::{self, Capture},
    },
    workspace_changes::resolve_base,
    workspaces::{blocking, default_branch, git, git_error, run_git},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError, atomic::AtomicBool},
    time::Duration,
};

/// Checking out a large repository, or its submodules, takes a while.
const CHECKOUT_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// A remote that doesn't answer mustn't hold a new chat back for long.
const FETCH_TIMEOUT: Duration = Duration::from_secs(60);
const LIST_TIMEOUT: Duration = Duration::from_secs(30);
/// How many of the branches used in a worktree are listed.
const MAX_BRANCHES: usize = 20;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    /// The root of the checkout, which is what git removes.
    path: String,
    /// The asked folder's place in it, which is where an agent works. They
    /// differ when the project is a folder inside its repository.
    folder: String,
    /// `None` when it isn't on a branch.
    branch: Option<String>,
    head: String,
    /// The repository's own checkout, which can't be removed.
    is_main: bool,
    /// Whether the asked folder is in this one.
    is_current: bool,
    is_locked: bool,
    /// Whether git still lists it, but its folder is gone.
    is_missing: bool,
    /// When its last commit was made, in milliseconds.
    committed_at: Option<i64>,
    subject: Option<String>,
}

/// What removing a worktree could lose.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeStatus {
    /// Files that aren't committed, new ones included.
    changed: usize,
    /// Commits its base doesn't have.
    commits: usize,
    base: Option<String>,
}

/// What became of the worktree of chats that settled.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cleaned {
    is_removed: bool,
    /// The branch that was checked out, which stays.
    branch: Option<String>,
    /// The files that aren't committed, when it was kept for them.
    changed: usize,
}

/// A branch that was checked out in a worktree and can be again.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeBranch {
    name: String,
    is_current: bool,
    /// When its last commit was made, in milliseconds.
    committed_at: Option<i64>,
}

/// An open pull request of the repository.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPullRequest {
    number: u32,
    title: String,
    url: String,
    head_ref_name: String,
    is_draft: bool,
    /// Whether its branch is in a fork.
    is_cross_repository: bool,
    created_at: String,
    /// `MERGEABLE`, `CONFLICTING`, or `UNKNOWN` while GitHub works it out.
    mergeable: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewWorktree {
    folder: String,
    /// Its folder's name. Without one, it's called like its branch.
    #[serde(default)]
    name: Option<String>,
    /// Checks this pull request out, instead of `branch`.
    #[serde(default)]
    pull_request: Option<u32>,
    #[serde(default)]
    branch: String,
    /// The branch to start from, or the main one.
    base: Option<String>,
    /// Starts from the remote's latest commit instead of the local one.
    from_remote: bool,
    /// Where worktrees are kept. It can start with `~`.
    location: String,
    /// Picks another name when the branch exists, instead of opening it.
    is_unique: bool,
}

/// Lists a repository's worktrees, its own checkout first, or `None` when git
/// doesn't track the folder.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn list_worktrees(folder: String) -> Result<Option<Vec<Worktree>>, String> {
    blocking(move || list(&folder)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn worktree_status(folder: String) -> Result<WorktreeStatus, String> {
    blocking(move || status(&folder)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_worktree(app: AppHandle, worktree: NewWorktree) -> Result<Worktree, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    blocking(move || create(&home, &worktree)).await
}

/// Removes a worktree's folder. Without `force`, git refuses when files in it
/// aren't committed.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remove_worktree(
    folder: String,
    path: String,
    force: bool,
    delete_branch: bool,
) -> Result<(), String> {
    blocking(move || remove(&folder, &path, force, delete_branch)).await
}

/// Deletes the worktree of chats that settled, when nothing can be lost with
/// it. Its branch stays, so it can come back. `locations` are where rcode makes
/// worktrees: one anywhere else isn't its to delete. `force` gives up the files
/// that aren't committed, and nothing else.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn clean_worktree(
    app: AppHandle,
    folder: String,
    worktree: String,
    branches: Vec<String>,
    locations: Vec<String>,
    force: bool,
) -> Result<Cleaned, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    blocking(move || clean(&home, &folder, &worktree, &branches, &locations, force)).await
}

/// The branches a worktree has had checked out, the latest first.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn worktree_branches(folder: String) -> Result<Vec<WorktreeBranch>, String> {
    blocking(move || used_branches(&folder)).await
}

/// The open pull requests of a folder's repository on GitHub.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn repository_pull_requests(folder: String) -> Result<Vec<OpenPullRequest>, String> {
    blocking(move || {
        let fields = "number,title,url,headRefName,isDraft,isCrossRepository,createdAt,mergeable";
        let args = ["pr", "list", "--limit", "100", "--json", fields];
        let list = gh(&folder, &args, LIST_TIMEOUT)?;
        serde_json::from_str(&list.text()).map_err(|_| "GitHub couldn't be read.".into())
    })
    .await
}

/// Checks a pull request's branch out in a folder, forks included.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn checkout_pull_request(folder: String, number: u32) -> Result<(), String> {
    blocking(move || open_pull_request(&folder, number)).await
}

/// Brings back a chat's worktree that was removed, from its branch. Returns
/// whether it had to.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn restore_worktree(
    folder: String,
    worktree: String,
    branch: Option<String>,
) -> Result<bool, String> {
    blocking(move || restore(&folder, &worktree, branch.as_deref())).await
}

/// Whether a folder is the same place of the repository in another worktree.
pub(crate) fn is_worktree_of(project_folder: &str, folder: &str) -> bool {
    matches!(list(project_folder), Ok(Some(all)) if all.iter().any(|tree| tree.folder == folder))
}

fn list(folder: &str) -> Result<Option<Vec<Worktree>>, String> {
    let prefix = git(folder, &["rev-parse", "--show-prefix"])?;
    if !prefix.success() {
        return match prefix.status {
            None => Err("Git took too long to read the repository.".into()),
            Some(_) => Ok(None),
        };
    }
    let prefix = prefix.text();
    let prefix = prefix.trim_end_matches(['\r', '\n']).trim_end_matches('/');
    let mut output = git(folder, &["worktree", "list", "--porcelain", "-z"])?;
    let mut text = output.text();
    if !output.success() {
        // Git before 2.36 doesn't know `-z`.
        output = git(folder, &["worktree", "list", "--porcelain"])?;
        text = output.text().replace('\n', "\0");
    }
    if !output.success() {
        return Err(git_error(&output));
    }
    let mut worktrees = parse(&text, prefix);
    let here = real(Path::new(folder));
    for worktree in &mut worktrees {
        worktree.is_missing = !Path::new(&worktree.path).is_dir();
        worktree.is_current = !worktree.is_missing && real(Path::new(&worktree.folder)) == here;
    }
    describe_commits(folder, &mut worktrees);
    Ok(Some(worktrees))
}

pub(crate) fn real(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_owned())
}

/// Reads git's own list, where an empty field ends each worktree.
fn parse(text: &str, prefix: &str) -> Vec<Worktree> {
    text.split("\0\0")
        .enumerate()
        .filter_map(|(index, record)| {
            let mut fields = record.split('\0').filter(|field| !field.is_empty());
            let path = fields.next()?.strip_prefix("worktree ")?.to_owned();
            let folder = if prefix.is_empty() {
                path.clone()
            } else {
                Path::new(&path).join(prefix).to_string_lossy().into_owned()
            };
            let mut worktree = Worktree {
                path,
                folder,
                branch: None,
                head: String::new(),
                is_main: index == 0,
                is_current: false,
                is_locked: false,
                is_missing: false,
                committed_at: None,
                subject: None,
            };
            for field in fields {
                match field.split_once(' ').unwrap_or((field, "")) {
                    // A repository without a checkout has nothing to show.
                    ("bare", _) => return None,
                    ("HEAD", head) => worktree.head = head.to_owned(),
                    ("branch", branch) => {
                        let name = branch.strip_prefix("refs/heads/").unwrap_or(branch);
                        worktree.branch = Some(name.to_owned());
                    }
                    ("locked", _) => worktree.is_locked = true,
                    _ => {}
                }
            }
            Some(worktree)
        })
        .collect()
}

/// Adds each one's last commit, read with one command for all of them.
fn describe_commits(folder: &str, worktrees: &mut [Worktree]) {
    let is_born = |head: &str| head.chars().any(|ch| ch != '0');
    let mut args = vec!["log", "--no-walk=unsorted", "--format=%H%x09%ct%x09%s"];
    args.extend(
        worktrees
            .iter()
            .map(|worktree| worktree.head.as_str())
            .filter(|head| is_born(head)),
    );
    if args.len() == 3 {
        return;
    }
    let Ok(log) = git(folder, &args) else { return };
    let text = log.text();
    let commits: HashMap<_, _> = text
        .lines()
        .filter_map(|line| {
            let (head, rest) = line.split_once('\t')?;
            let (time, subject) = rest.split_once('\t')?;
            Some((head, (time.parse::<i64>().ok()? * 1000, subject)))
        })
        .collect();
    for worktree in worktrees {
        if let Some((time, subject)) = commits.get(worktree.head.as_str()) {
            worktree.committed_at = Some(*time);
            worktree.subject = Some((*subject).to_owned());
        }
    }
}

fn status(folder: &str) -> Result<WorktreeStatus, String> {
    // Without its lock, looking never gets in the way of an agent's git.
    let files = git(
        folder,
        &[
            "--no-optional-locks",
            "status",
            "--porcelain",
            "--untracked-files=normal",
        ],
    )?;
    if !files.success() {
        return Err(git_error(&files));
    }
    let branch = git(folder, &["branch", "--show-current"])?.text();
    let branch = Some(branch.trim()).filter(|name| !name.is_empty());
    let base = resolve_base(folder, branch, None);
    let commits = base.as_ref().and_then(|(_, commit)| {
        let range = format!("{commit}..HEAD");
        let count = git(folder, &["rev-list", "--count", &range]).ok()?;
        count.text().trim().parse().ok()
    });
    Ok(WorktreeStatus {
        changed: files.text().lines().count(),
        commits: commits.unwrap_or(0),
        base: base.map(|(name, _)| name),
    })
}

/// Reads them from the worktree's own log of `HEAD`. Ones that were deleted,
/// or that another worktree has now, are left out.
fn used_branches(folder: &str) -> Result<Vec<WorktreeBranch>, String> {
    let current = git(folder, &["branch", "--show-current"])?;
    if !current.success() {
        return Err(git_error(&current));
    }
    let current = current.text().trim().to_owned();
    let refs = git(
        folder,
        &[
            "for-each-ref",
            "--format=%(refname:lstrip=2)%09%(committerdate:unix)%09%(worktreepath)",
            "refs/heads",
        ],
    )?;
    if !refs.success() {
        return Err(git_error(&refs));
    }
    let refs = refs.text();
    let free: HashMap<_, _> = refs
        .lines()
        .filter_map(|line| {
            let mut fields = line.splitn(3, '\t');
            let (name, time) = (fields.next()?, fields.next()?);
            let is_free = fields.next()?.is_empty();
            (is_free || name == current).then_some((name, time.parse::<i64>().ok()))
        })
        .collect();
    // A repository without commits has no log yet.
    let log = git(folder, &["reflog", "show", "--format=%gs", "HEAD"])?;
    let log = if log.success() {
        log.text()
    } else {
        String::new()
    };
    let mut names = vec![current.as_str()];
    for line in log.lines() {
        let Some((from, to)) = line
            .strip_prefix("checkout: moving from ")
            .and_then(|moved| moved.split_once(" to "))
        else {
            continue;
        };
        for name in [to, from] {
            if free.contains_key(name) && !names.contains(&name) {
                names.push(name);
            }
        }
    }
    Ok(names
        .into_iter()
        .filter(|name| !name.is_empty())
        .take(MAX_BRANCHES)
        .map(|name| WorktreeBranch {
            name: name.to_owned(),
            is_current: name == current,
            committed_at: free.get(name).copied().flatten().map(|time| time * 1000),
        })
        .collect())
}

pub(crate) fn gh(folder: &str, args: &[&str], timeout: Duration) -> Result<Capture, String> {
    if !Path::new(folder).is_dir() {
        return Err(format!("{folder} doesn't exist anymore."));
    }
    let env = environment::get(false);
    let gh = env.resolve("gh").ok_or("GitHub's CLI isn't installed.")?;
    let mut command = env.command(&gh);
    command
        .current_dir(folder)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args(args);
    let result = process::run(
        command,
        timeout,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or("GitHub's CLI couldn't start.")?;
    if result.success() {
        Ok(result)
    } else if result.status.is_none() {
        Err("GitHub took too long to answer.".into())
    } else {
        Err(git_error(&result))
    }
}

fn open_pull_request(folder: &str, number: u32) -> Result<(), String> {
    let number = number.to_string();
    gh(folder, &["pr", "checkout", &number], CHECKOUT_TIMEOUT).map(|_| ())
}

/// Two chats started together could pick the same name.
static CREATING: Mutex<()> = Mutex::new(());

fn create(home: &Path, new: &NewWorktree) -> Result<Worktree, String> {
    let folder = new.folder.as_str();
    let _creating = CREATING.lock().unwrap_or_else(PoisonError::into_inner);
    let worktrees =
        list(folder)?.ok_or("Git doesn't track this folder, so it has no worktrees.")?;
    let exists = |reference: &str| {
        let args = ["show-ref", "--verify", "--quiet", reference];
        git(folder, &args).is_ok_and(|found| found.success())
    };
    if !git(folder, &["rev-parse", "--verify", "--quiet", "HEAD"])?.success() {
        return Err("This repository has no commits yet. Make one, then create a worktree.".into());
    }
    let place = new.name.as_deref().map(str::trim).unwrap_or_default();
    if place.starts_with('.')
        || place.contains(['/', '\\', ':'])
        || place.contains(char::is_control)
    {
        return Err(format!("“{place}” can't be a folder's name."));
    }
    let place = |other: &str| {
        if place.is_empty() {
            other.replace('/', "-")
        } else {
            place.to_owned()
        }
    };
    let parent = parent_folder(home, new, &worktrees)?;
    if let Some(number) = new.pull_request {
        let path = free_path(&parent, &place(&format!("pr-{number}")));
        let path = path
            .to_str()
            .ok_or("That location has a name git can't use.")?;
        checkout(folder, &["worktree", "add", "--detach", "--", path, "HEAD"])?;
        if let Err(error) = open_pull_request(path, number) {
            // It was just made, so nothing in it can be lost.
            let _ = checkout(folder, &["worktree", "remove", "--force", "--", path]);
            return Err(error);
        }
        return finish(folder, path);
    }
    let name = new.branch.as_str();
    if name.starts_with('-') || !git(folder, &["check-ref-format", "--branch", name])?.success() {
        return Err(format!("“{name}” isn't a valid branch name."));
    }

    let mut branch = name.to_owned();
    let mut opens_branch = exists(&format!("refs/heads/{branch}"));
    if new.is_unique {
        let mut count = 2;
        while opens_branch {
            branch = format!("{name}-{count}");
            opens_branch = exists(&format!("refs/heads/{branch}"));
            count += 1;
        }
    }

    let path = free_path(&parent, &place(&branch));
    let path = path
        .to_str()
        .ok_or("That location has a name git can't use.")?;

    if opens_branch {
        checkout(folder, &["worktree", "add", "--", path, &branch])?;
    } else {
        let start = start_point(folder, new, &exists)?;
        checkout(
            folder,
            &[
                "worktree",
                "add",
                "--no-track",
                "-b",
                &branch,
                "--",
                path,
                &start,
            ],
        )?;
        if start.starts_with("refs/") {
            // What its changes are compared with. It works without it too.
            let _ = git(
                folder,
                &["config", &format!("branch.{branch}.rcode-base"), &start],
            );
        }
    }
    finish(folder, path)
}

/// The folder a repository's worktrees go in, made when it's missing.
fn parent_folder(
    home: &Path,
    new: &NewWorktree,
    worktrees: &[Worktree],
) -> Result<PathBuf, String> {
    let repository = worktrees
        .first()
        .and_then(|main| Path::new(&main.path).file_name())
        .map_or_else(|| "repository".into(), |name| name.to_os_string());
    let parent = location(home, &new.location)?.join(repository);
    fs::create_dir_all(&parent)
        .map_err(|error| format!("Couldn't create {}. {error}", parent.display()))?;
    Ok(real(&parent))
}

/// Gets a new worktree's submodules, and describes it.
fn finish(folder: &str, path: &str) -> Result<Worktree, String> {
    if Path::new(path).join(".gitmodules").is_file() {
        // A module that can't be cloned leaves the rest usable.
        let args = ["submodule", "update", "--init", "--recursive"];
        let _ = run_git(CHECKOUT_TIMEOUT, path, &args, None);
    }
    list(folder)?
        .into_iter()
        .flatten()
        .find(|worktree| worktree.path == path)
        .ok_or_else(|| "Git created the worktree, but doesn't list it.".into())
}

/// The commit a new branch starts from, as a full reference when it's a
/// branch, so a tag with the same name can't take its place.
fn start_point(
    folder: &str,
    new: &NewWorktree,
    exists: &impl Fn(&str) -> bool,
) -> Result<String, String> {
    let base = match new.base.as_deref().filter(|base| !base.is_empty()) {
        Some(base) => base.to_owned(),
        None => match default_branch(folder)? {
            Some(main) => main,
            None => git(folder, &["branch", "--show-current"])?
                .text()
                .trim()
                .to_owned(),
        },
    };
    if base.is_empty() {
        return Ok("HEAD".into());
    }
    let local = format!("refs/heads/{base}");
    // It can be named with its remote, like `origin/main`.
    let full = format!("refs/remotes/{base}");
    if !exists(&local) && !base.starts_with("origin/") && exists(&full) {
        return Ok(full);
    }
    let own = base
        .strip_prefix("origin/")
        .filter(|_| !exists(&local))
        .unwrap_or(&base);
    let remote = format!("refs/remotes/origin/{own}");
    if new.from_remote {
        // Offline, what was fetched last is still a good start.
        let refspec = format!("+refs/heads/{own}:{remote}");
        let args = ["fetch", "--quiet", "--no-tags", "origin", &refspec];
        let _ = run_git(FETCH_TIMEOUT, folder, &args, None);
        if exists(&remote) {
            return Ok(remote);
        }
    }
    [local, remote]
        .into_iter()
        .find(|reference| exists(reference))
        .ok_or_else(|| format!("The branch “{base}” doesn't exist anymore."))
}

fn location(home: &Path, setting: &str) -> Result<PathBuf, String> {
    let setting = setting.trim();
    let path = match setting.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            home.join(rest.trim_start_matches(['/', '\\']))
        }
        _ => PathBuf::from(setting),
    };
    if !path.is_absolute() || path.parent().is_none() {
        return Err("Choose a full path for worktrees in Settings, like ~/worktrees.".into());
    }
    Ok(path)
}

fn free_path(parent: &Path, name: &str) -> PathBuf {
    let mut path = parent.join(name);
    let mut count = 2;
    while path.symlink_metadata().is_ok() {
        path = parent.join(format!("{name}-{count}"));
        count += 1;
    }
    path
}

fn checkout(folder: &str, args: &[&str]) -> Result<Capture, String> {
    let result = run_git(CHECKOUT_TIMEOUT, folder, args, None)?;
    if result.success() {
        return Ok(result);
    }
    if result.status.is_none() {
        return Err("Git took too long, so rcode stopped it.".into());
    }
    Err(git_error(&result))
}

fn remove(folder: &str, path: &str, force: bool, delete_branch: bool) -> Result<(), String> {
    let worktree = list(folder)?
        .into_iter()
        .flatten()
        .find(|worktree| worktree.path == path)
        .ok_or("This worktree isn't there anymore.")?;
    if worktree.is_main || worktree.is_current {
        return Err("This is the project's own checkout, so rcode never removes it.".into());
    }
    let mut args = vec![
        // Otherwise a setting could hide new files from git's own check.
        "-c",
        "status.showUntrackedFiles=normal",
        "worktree",
        "remove",
    ];
    if force {
        args.push("--force");
    }
    args.extend(["--", path]);
    checkout(folder, &args)?;
    if let Some(branch) = worktree.branch.filter(|_| delete_branch) {
        let result = git(folder, &["branch", "-D", "--", &branch])?;
        if !result.success() {
            return Err(format!(
                "The worktree is gone, but its branch stayed. {}",
                git_error(&result)
            ));
        }
    }
    Ok(())
}

/// What git keeps in its folder while an operation is paused. The files can
/// look clean meanwhile.
pub(crate) const PAUSED: [&str; 8] = [
    "rebase-merge",
    "rebase-apply",
    "MERGE_HEAD",
    "MERGE_AUTOSTASH",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "sequencer",
    "BISECT_LOG",
];

/// The rules follow T3 Code's: what isn't sure to be safe is kept.
fn clean(
    home: &Path,
    folder: &str,
    worktree: &str,
    branches: &[String],
    locations: &[String],
    force: bool,
) -> Result<Cleaned, String> {
    let kept = Cleaned::default();
    let all = list(folder)?.unwrap_or_default();
    let Some(tree) = all.iter().find(|tree| tree.folder == worktree) else {
        return Ok(kept);
    };
    // Commits made without a branch would have nothing left to hold them.
    let Some(branch) = tree.branch.clone() else {
        return Ok(kept);
    };
    if tree.is_main || tree.is_current || tree.is_locked || tree.is_missing {
        return Ok(kept);
    }
    let path = real(Path::new(&tree.path));
    let is_ours = locations
        .iter()
        .filter_map(|setting| location(home, setting).ok())
        .map(|root| real(&root))
        .any(|root| path != root && path.starts_with(&root));
    let holds_another = all
        .iter()
        .any(|other| other.path != tree.path && real(Path::new(&other.path)).starts_with(&path));
    if !is_ours || holds_another {
        return Ok(kept);
    }
    // A chat comes back on its own branch, so that has to be there.
    for name in branches {
        let reference = format!("refs/heads/{name}");
        if !git(folder, &["show-ref", "--verify", "--quiet", &reference])?.success() {
            return Ok(kept);
        }
    }
    let git_folder = git(&tree.path, &["rev-parse", "--absolute-git-dir"])?;
    if !git_folder.success() {
        return Err(git_error(&git_folder));
    }
    let git_folder = git_folder.text();
    let git_folder = Path::new(git_folder.trim_end_matches(['\r', '\n']));
    if PAUSED.iter().any(|state| git_folder.join(state).exists()) || hides_repository(&tree.path)? {
        return Ok(kept);
    }
    let changed = status(&tree.path)?.changed;
    if changed > 0 && !force {
        return Ok(Cleaned { changed, ..kept });
    }
    // Without `force`, git itself refuses when a file changed since.
    remove(folder, &tree.path, force, false)?;
    Ok(Cleaned {
        is_removed: true,
        branch: Some(branch),
        changed: 0,
    })
}

/// Whether a folder git ignores holds a repository of its own, which git would
/// delete without a word.
fn hides_repository(path: &str) -> Result<bool, String> {
    let ignored = git(
        path,
        &[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "-z",
        ],
    )?;
    if !ignored.success() {
        return Err(git_error(&ignored));
    }
    Ok(ignored
        .text()
        .split('\0')
        .filter(|entry| entry.ends_with('/') && !entry.ends_with("node_modules/"))
        .any(|entry| holds_repository(&Path::new(path).join(entry), 2)))
}

/// Looks for a repository in a folder and `depth` levels under it.
fn holds_repository(folder: &Path, depth: usize) -> bool {
    if folder.join(".git").exists() {
        return true;
    }
    depth > 0
        && fs::read_dir(folder).is_ok_and(|entries| {
            entries
                .flatten()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .any(|entry| holds_repository(&entry.path(), depth - 1))
        })
}

fn restore(folder: &str, worktree: &str, branch: Option<&str>) -> Result<bool, String> {
    if Path::new(worktree).is_dir() {
        return Ok(false);
    }
    let gone =
        "This chat's worktree was removed, and its branch is gone too. Start a new chat to go on.";
    let branch = branch.filter(|name| !name.starts_with('-')).ok_or(gone)?;
    let reference = format!("refs/heads/{branch}");
    if !git(folder, &["show-ref", "--verify", "--quiet", &reference])?.success() {
        return Err(gone.into());
    }
    let prefix = git(folder, &["rev-parse", "--show-prefix"])?.text();
    let prefix = prefix.trim_end_matches(['\r', '\n']).trim_end_matches('/');
    let root = worktree
        .strip_suffix(prefix)
        .map_or(worktree, |root| root.trim_end_matches('/'));
    // Forced below, which would also take a branch that is open elsewhere.
    let others = list(folder)?.unwrap_or_default();
    if let Some(holder) = others
        .iter()
        .find(|tree| !tree.is_missing && tree.branch.as_deref() == Some(branch))
    {
        return Err(format!(
            "This chat's worktree was removed, and its branch {branch} is now checked out in {}. Switch that one to another branch, or start a new chat there.",
            holder.path
        ));
    }
    // Forced, since git can still list the folder that is gone.
    checkout(folder, &["worktree", "add", "--force", "--", root, branch])?;
    Ok(true)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    struct Fixture {
        _root: tempfile::TempDir,
        home: PathBuf,
        folder: String,
    }

    fn run(folder: &str, args: &[&str]) {
        let result = git(folder, args).unwrap();
        assert!(result.success(), "{args:?}: {}", git_error(&result));
    }

    fn commit(folder: &str, message: &str) {
        run(folder, &["add", "-A"]);
        run(
            folder,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "-c",
                "commit.gpgSign=false",
                "commit",
                "-qm",
                message,
            ],
        );
    }

    fn fixture() -> Fixture {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().canonicalize().unwrap();
        let folder = home.join("app").to_str().unwrap().to_owned();
        fs::create_dir_all(Path::new(&folder).join("web")).unwrap();
        run(&folder, &["init", "-qb", "main"]);
        fs::write(Path::new(&folder).join("web/a.txt"), "a\n").unwrap();
        commit(&folder, "First");
        Fixture {
            _root: root,
            home,
            folder,
        }
    }

    fn new(folder: &str, branch: &str) -> NewWorktree {
        NewWorktree {
            folder: folder.into(),
            name: None,
            pull_request: None,
            branch: branch.into(),
            base: None,
            from_remote: false,
            location: "~/trees".into(),
            is_unique: false,
        }
    }

    #[test]
    fn creates_lists_and_removes_a_worktree() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        let made = create(&home, &new(&folder, "feat/a")).unwrap();
        assert_eq!(made.path, home.join("trees/app/feat-a").to_str().unwrap());
        assert_eq!(made.branch.as_deref(), Some("feat/a"));
        assert_eq!(made.subject.as_deref(), Some("First"));

        let all = list(&folder).unwrap().unwrap();
        assert_eq!(all.len(), 2);
        assert!(all[0].is_main && all[0].is_current);
        assert!(!all[1].is_main && !all[1].is_current);

        assert!(remove(&folder, &folder, true, false).is_err());
        remove(&folder, &made.path, false, true).unwrap();
        assert!(!Path::new(&made.path).exists());
        assert_eq!(list(&folder).unwrap().unwrap().len(), 1);
        assert!(create(&home, &new(&folder, "--orphan")).is_err());
    }

    #[test]
    fn a_named_worktree_remembers_the_branches_it_had() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        let named = NewWorktree {
            name: Some("payments".into()),
            ..new(&folder, "feat/a")
        };
        let made = create(&home, &named).unwrap();
        assert_eq!(made.path, home.join("trees/app/payments").to_str().unwrap());
        run(&made.path, &["switch", "-qc", "feat/b"]);
        run(&made.path, &["switch", "-qc", "gone"]);
        run(&made.path, &["switch", "-q", "feat/a"]);
        run(&made.path, &["branch", "-qD", "gone"]);
        run(&folder, &["branch", "never-here"]);
        let names = |path: &str| -> Vec<_> {
            let used = used_branches(path).unwrap();
            assert!(used[0].is_current && used[0].committed_at.is_some());
            used.into_iter().map(|branch| branch.name).collect()
        };
        assert_eq!(names(&made.path), ["feat/a", "feat/b"]);
        // One that another worktree has can't be checked out here.
        run(&folder, &["switch", "-q", "feat/b"]);
        assert_eq!(names(&made.path), ["feat/a"]);
        assert_eq!(names(&folder), ["feat/b", "main"]);

        for bad in ["../up", ".git", "a/b"] {
            let wrong = NewWorktree {
                name: Some(bad.into()),
                ..new(&folder, "feat/c")
            };
            assert!(create(&home, &wrong).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_taken_name_gets_a_number_or_opens_its_branch() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        run(&folder, &["branch", "fix"]);
        let opened = create(&home, &new(&folder, "fix")).unwrap();
        assert_eq!(opened.branch.as_deref(), Some("fix"));
        let unique = NewWorktree {
            is_unique: true,
            ..new(&folder, "fix")
        };
        let made = create(&home, &unique).unwrap();
        assert_eq!(made.branch.as_deref(), Some("fix-2"));
        // It's checked out already, and git says so.
        assert!(create(&home, &new(&folder, "fix")).is_err());
    }

    #[test]
    fn work_that_isnt_committed_is_counted_and_kept() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        let made = create(&home, &new(&folder, "feat/a")).unwrap();
        fs::write(Path::new(&made.path).join("b.txt"), "b\n").unwrap();
        commit(&made.path, "Second");
        fs::write(Path::new(&made.path).join("c.txt"), "c\n").unwrap();
        assert_eq!(
            status(&made.folder).unwrap(),
            WorktreeStatus {
                changed: 1,
                commits: 1,
                base: Some("main".into()),
            }
        );
        assert!(remove(&folder, &made.path, false, false).is_err());
        assert!(Path::new(&made.path).join("c.txt").exists());
        remove(&folder, &made.path, true, false).unwrap();

        // Its branch stayed, so its chat can go on.
        restore(&folder, &made.folder, Some("feat/a")).unwrap();
        assert!(Path::new(&made.path).join("b.txt").exists());
        remove(&folder, &made.path, false, true).unwrap();
        assert!(restore(&folder, &made.folder, Some("feat/a")).is_err());
    }

    #[test]
    fn a_settled_worktree_goes_only_when_nothing_is_lost() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        let made = create(&home, &new(&folder, "feat/a")).unwrap();
        let tree = Path::new(&made.path);
        let ours = ["~/trees".to_owned()];
        let branches = ["feat/a".to_owned()];
        let clean = |force| clean(&home, &folder, &made.folder, &branches, &ours, force).unwrap();
        let kept = Cleaned::default();

        // One the person made somewhere else is theirs.
        let elsewhere = ["~/other".to_owned()];
        let theirs = super::clean(&home, &folder, &made.folder, &branches, &elsewhere, true);
        assert_eq!(theirs.unwrap(), kept);
        let gone = ["gone".to_owned()];
        let unnamed = super::clean(&home, &folder, &made.folder, &gone, &ours, true);
        assert_eq!(unnamed.unwrap(), kept);
        assert_eq!(
            super::clean(&home, &folder, &folder, &[], &["~/".into()], true).unwrap(),
            kept
        );

        fs::write(tree.join("new.txt"), "new\n").unwrap();
        assert_eq!(clean(false).changed, 1);
        fs::write(tree.join(".gitignore"), "clones/\nout/\n").unwrap();
        commit(&made.path, "Second");

        run(&made.path, &["switch", "-q", "--detach"]);
        assert_eq!(clean(true), kept);
        run(&made.path, &["switch", "-q", "feat/a"]);

        run(&folder, &["worktree", "lock", &made.path]);
        assert_eq!(clean(true), kept);
        run(&folder, &["worktree", "unlock", &made.path]);

        let clone = tree.join("clones/me/app");
        fs::create_dir_all(&clone).unwrap();
        run(clone.to_str().unwrap(), &["init", "-q"]);
        assert_eq!(clean(true), kept);
        fs::remove_dir_all(tree.join("clones")).unwrap();

        run(&made.path, &["bisect", "start"]);
        assert_eq!(clean(true), kept);
        run(&made.path, &["bisect", "reset"]);
        assert!(tree.join("new.txt").exists());

        // What git ignores can be made again.
        fs::create_dir(tree.join("out")).unwrap();
        fs::write(tree.join("out/a.js"), "a\n").unwrap();
        let removed = clean(false);
        assert!(removed.is_removed);
        assert_eq!(removed.branch.as_deref(), Some("feat/a"));
        assert!(!tree.exists());

        // Its commits stayed on the branch, so its chat can go on.
        assert!(restore(&folder, &made.folder, Some("feat/a")).unwrap());
        assert!(!restore(&folder, &made.folder, Some("feat/a")).unwrap());
        assert!(tree.join("new.txt").exists());

        fs::write(tree.join("new.txt"), "edited\n").unwrap();
        assert!(clean(true).is_removed);
    }

    #[test]
    fn a_folder_deleted_by_hand_is_missing_and_can_come_back() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        let made = create(&home, &new(&folder, "feat/a")).unwrap();
        fs::remove_dir_all(&made.path).unwrap();
        assert!(list(&folder).unwrap().unwrap()[1].is_missing);
        restore(&folder, &made.folder, Some("feat/a")).unwrap();
        assert!(!list(&folder).unwrap().unwrap()[1].is_missing);
        fs::remove_dir_all(&made.path).unwrap();
        remove(&folder, &made.path, false, false).unwrap();
        assert_eq!(list(&folder).unwrap().unwrap().len(), 1);
    }

    #[test]
    fn a_worktree_doesnt_come_back_while_its_branch_is_elsewhere() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        let made = create(&home, &new(&folder, "feat/a")).unwrap();
        remove(&folder, &made.path, false, false).unwrap();
        run(&folder, &["switch", "-q", "feat/a"]);
        let error = restore(&folder, &made.folder, Some("feat/a")).unwrap_err();
        assert!(error.contains(&folder), "{error}");
        assert!(!Path::new(&made.path).exists());
        run(&folder, &["switch", "-q", "main"]);
        restore(&folder, &made.folder, Some("feat/a")).unwrap();
        assert!(Path::new(&made.path).exists());
    }

    #[test]
    fn a_project_inside_its_repository_keeps_its_place() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        let inner = format!("{folder}/web");
        let made = create(&home, &new(&inner, "feat/a")).unwrap();
        assert_eq!(made.folder, format!("{}/web", made.path));
        assert!(is_worktree_of(&inner, &made.folder));
        assert!(!is_worktree_of(&inner, &made.path));
        remove(&inner, &made.path, false, false).unwrap();
        restore(&inner, &made.folder, Some("feat/a")).unwrap();
        assert!(Path::new(&made.folder).join("a.txt").exists());
    }

    #[test]
    fn starts_from_the_remotes_latest_commit() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        let clone = home.join("clone").to_str().unwrap().to_owned();
        run(&folder, &["clone", "-q", &folder, &clone]);
        fs::write(Path::new(&folder).join("new.txt"), "new\n").unwrap();
        commit(&folder, "Later");

        let local = create(&home, &new(&clone, "local")).unwrap();
        assert_eq!(local.subject.as_deref(), Some("First"));
        let latest = NewWorktree {
            from_remote: true,
            ..new(&clone, "latest")
        };
        let latest = create(&home, &latest).unwrap();
        assert_eq!(latest.subject.as_deref(), Some("Later"));
        assert_eq!(
            status(&latest.folder).unwrap().base.as_deref(),
            Some("origin/main")
        );
    }

    #[test]
    fn starts_from_a_branch_named_with_its_remote() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        run(&folder, &["branch", "there"]);
        let clone = home.join("clone").to_str().unwrap().to_owned();
        run(&folder, &["clone", "-q", &folder, &clone]);
        run(&clone, &["remote", "add", "team", &folder]);
        run(&clone, &["fetch", "-q", "team"]);
        for (index, (base, from_remote)) in [
            ("origin/there", false),
            ("origin/there", true),
            ("team/there", false),
        ]
        .into_iter()
        .enumerate()
        {
            let from = NewWorktree {
                base: Some(base.into()),
                from_remote,
                ..new(&clone, &format!("from-{index}"))
            };
            let made = create(&home, &from).unwrap();
            assert_eq!(made.subject.as_deref(), Some("First"), "{base}");
        }
    }

    #[test]
    fn folders_without_git_and_bad_locations_are_told_apart() {
        let Fixture {
            _root,
            home,
            folder,
        } = fixture();
        assert_eq!(list(home.to_str().unwrap()).unwrap(), None);
        for bad in ["worktrees", "/", "", "~other/trees"] {
            let wrong = NewWorktree {
                location: bad.into(),
                ..new(&folder, "feat/a")
            };
            assert!(create(&home, &wrong).is_err(), "{bad}");
        }
    }
}
