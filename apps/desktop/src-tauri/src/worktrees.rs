//! A repository's git worktrees, so several chats can work on it without
//! sharing a checkout (FR-PR-2).
use crate::{
    cli::process::Capture,
    workspace_changes::resolve_base,
    workspaces::{blocking, git, git_error, run_git},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
    time::Duration,
};
use tauri::{AppHandle, Manager};

/// Checking out a large repository, or its submodules, takes a while.
const CHECKOUT_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// A remote that doesn't answer mustn't hold a new chat back for long.
const FETCH_TIMEOUT: Duration = Duration::from_secs(60);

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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewWorktree {
    folder: String,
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
#[tauri::command]
pub async fn list_worktrees(folder: String) -> Result<Option<Vec<Worktree>>, String> {
    blocking(move || list(&folder)).await
}

#[tauri::command]
pub async fn worktree_status(folder: String) -> Result<WorktreeStatus, String> {
    blocking(move || status(&folder)).await
}

#[tauri::command]
pub async fn create_worktree(app: AppHandle, worktree: NewWorktree) -> Result<Worktree, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    blocking(move || create(&home, &worktree)).await
}

/// Removes a worktree's folder. Without `force`, git refuses when files in it
/// aren't committed.
#[tauri::command]
pub async fn remove_worktree(
    folder: String,
    path: String,
    force: bool,
    delete_branch: bool,
) -> Result<(), String> {
    blocking(move || remove(&folder, &path, force, delete_branch)).await
}

/// Brings back a chat's worktree that was removed, from its branch.
#[tauri::command]
pub async fn restore_worktree(
    folder: String,
    worktree: String,
    branch: Option<String>,
) -> Result<(), String> {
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

fn real(path: &Path) -> PathBuf {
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

    let repository = worktrees
        .first()
        .and_then(|main| Path::new(&main.path).file_name())
        .map_or_else(|| "repository".into(), |name| name.to_os_string());
    let parent = location(home, &new.location)?.join(repository);
    fs::create_dir_all(&parent)
        .map_err(|error| format!("Couldn't create {}. {error}", parent.display()))?;
    let path = free_path(&real(&parent), &branch.replace('/', "-"));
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
        None => {
            let main = git(
                folder,
                &["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
            )?;
            match main.text().trim().strip_prefix("refs/remotes/origin/") {
                Some(main) => main.to_owned(),
                None => git(folder, &["branch", "--show-current"])?
                    .text()
                    .trim()
                    .to_owned(),
            }
        }
    };
    if base.is_empty() {
        return Ok("HEAD".into());
    }
    let local = format!("refs/heads/{base}");
    let remote = format!("refs/remotes/origin/{base}");
    if new.from_remote {
        // Offline, what was fetched last is still a good start.
        let refspec = format!("+{local}:{remote}");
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

fn restore(folder: &str, worktree: &str, branch: Option<&str>) -> Result<(), String> {
    if Path::new(worktree).is_dir() {
        return Ok(());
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
    // Forced, since git can still list the folder that is gone.
    checkout(folder, &["worktree", "add", "--force", "--", root, branch])?;
    Ok(())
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
