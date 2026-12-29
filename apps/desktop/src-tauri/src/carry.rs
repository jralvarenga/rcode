//! Carries the state of a repository to another computer (FR-RM-3): the commits
//! its remote doesn't have, and the files that aren't committed yet. Nothing is
//! pushed, and no branch or file of either computer is changed.
use crate::workspaces::{blocking, default_branch, git, git_error, run_git};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};

/// It travels in one message, and both computers hold it in memory.
const LARGEST: u64 = 40 * 1024 * 1024;
const PATIENCE: Duration = Duration::from_secs(60);
/// Where the commits are kept while they travel, out of sight of `git branch`.
const PLACE: &str = "refs/rcode/work";

/// Where a repository's work stands, for a computer that has the same one.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    /// Which repository it is, whatever the way each computer reaches it.
    repository: Option<String>,
    branch: Option<String>,
    head: String,
    /// A commit with what wasn't committed, on top of `head`.
    changes: Option<String>,
    /// The commits the remote doesn't have, as a git bundle in Base64.
    bundle: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Received {
    branch: String,
    /// Whether it was made for this work, and not brought up to date.
    is_new: bool,
}

/// Which repository a folder is of, to find the same one on another computer.
/// `None` without a remote.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn repository_key(folder: String) -> Result<Option<String>, String> {
    blocking(move || key_of(&folder)).await
}

/// Where a folder can be cloned from.
#[derive(Debug, PartialEq, Serialize)]
pub struct Remote {
    url: String,
    /// The folder's place in the repository, when it isn't all of it.
    path: Option<String>,
}

/// Where another computer can get a folder from, or `None` when it has no
/// remote that others reach. Fails when the folder can't be read.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn folder_remote(folder: String) -> Result<Option<Remote>, String> {
    blocking(move || remote_of(&folder)).await
}

/// Packs what a computer with the same repository needs to go on from here.
/// `with_changes` takes along what isn't committed, and `since` is a commit the
/// other one is known to have.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pack_work(
    folder: String,
    with_changes: bool,
    since: Option<String>,
) -> Result<Work, String> {
    blocking(move || pack(&folder, with_changes, since.as_deref())).await
}

/// Makes a branch with the work another computer packed, without checking it
/// out. It gets another name when there is a different one already. With
/// `commits_changes` what wasn't committed there is its last commit.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn receive_work(
    folder: String,
    work: Work,
    branch: String,
    commits_changes: bool,
) -> Result<Received, String> {
    blocking(move || receive(&folder, &work, &branch, commits_changes)).await
}

/// Puts what wasn't committed there in a checkout that has nothing of its own.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn apply_work(folder: String, changes: String) -> Result<(), String> {
    blocking(move || apply(&folder, &changes)).await
}

fn key_of(folder: &str) -> Result<Option<String>, String> {
    let url = git(folder, &["remote", "get-url", "origin"])?;
    Ok(url.success().then(|| key(url.text().trim())).flatten())
}

fn remote_of(folder: &str) -> Result<Option<Remote>, String> {
    if !Path::new(folder).is_dir() {
        return Err(format!("{folder} isn't there."));
    }
    let url = git(folder, &["remote", "get-url", "origin"])?;
    if !url.success() {
        return Ok(None);
    }
    let url = without_sign_in(url.text().trim());
    if crate::projects::check_url(&url).is_err() {
        return Ok(None);
    }
    let path = read(folder, &["rev-parse", "--show-prefix"])?;
    let path = path.trim_end_matches('/');
    Ok(Some(Remote {
        url,
        path: (!path.is_empty()).then(|| path.to_owned()),
    }))
}

/// Leaves out the name and password an https address can hold.
fn without_sign_in(url: &str) -> String {
    let Some(rest) = url.strip_prefix("https://") else {
        return url.to_owned();
    };
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let host = host.rsplit('@').next().unwrap_or_default();
    format!("https://{host}/{path}")
}

/// The same for every address of a repository, and never with the name or the
/// password an address can hold.
fn key(url: &str) -> Option<String> {
    let place = match url.split_once("://") {
        Some((_, rest)) => rest.to_owned(),
        // `git@github.com:owner/name.git`
        None => match url.split_once(':') {
            Some((host, path)) if !host.contains('/') => {
                format!("{host}/{}", path.trim_start_matches('/'))
            }
            _ => url.to_owned(),
        },
    };
    let (host, path) = place.split_once('/').unwrap_or((&place, ""));
    let host = host.rsplit('@').next().unwrap_or_default();
    // A port says how to reach it, not which one it is.
    let host = host.split(':').next().unwrap_or_default();
    let path = path.trim_end_matches('/').trim_end_matches(".git");
    (!path.is_empty()).then(|| format!("{host}/{path}").to_lowercase())
}

fn read(folder: &str, args: &[&str]) -> Result<String, String> {
    let output = run_git(PATIENCE, folder, args, None)?;
    if output.success() {
        Ok(output.text().trim().to_owned())
    } else {
        Err(git_error(&output))
    }
}

/// Refuses what could be read as an option or a range.
fn commit(id: &str) -> Result<&str, String> {
    if matches!(id.len(), 40 | 64) && id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(id)
    } else {
        Err("That isn't a commit.".into())
    }
}

fn has(folder: &str, id: &str) -> bool {
    git(folder, &["cat-file", "-e", &format!("{id}^{{commit}}")])
        .is_ok_and(|output| output.success())
}

fn pack(folder: &str, with_changes: bool, since: Option<&str>) -> Result<Work, String> {
    let head = read(folder, &["rev-parse", "--verify", "HEAD^{commit}"])
        .map_err(|_| "This repository has no commits yet.")?;
    let branch = git(folder, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    let changes = if with_changes {
        commit_changes(folder, &head)?
    } else {
        None
    };
    let tip = changes.as_deref().unwrap_or(&head);
    Ok(Work {
        repository: key_of(folder)?,
        branch: branch
            .success()
            .then(|| branch.text().trim().to_owned())
            .filter(|name| !name.is_empty()),
        bundle: bundle(folder, tip, since)?,
        head,
        changes,
    })
}

/// Commits everything git doesn't ignore without touching the index, the branch
/// or a file.
fn commit_changes(folder: &str, head: &str) -> Result<Option<String>, String> {
    let place = tempfile::tempdir().map_err(|error| error.to_string())?;
    let index = place.path().join("index");
    let run = |args: &[&str]| {
        let output = run_git(PATIENCE, folder, args, Some(&index))?;
        if output.success() {
            Ok(output.text().trim().to_owned())
        } else {
            Err(git_error(&output))
        }
    };
    run(&["read-tree", head])?;
    run(&["add", "-A", ":/"])?;
    let tree = run(&["write-tree"])?;
    if tree == read(folder, &["rev-parse", &format!("{head}^{{tree}}")])? {
        return Ok(None);
    }
    // Someone who never set a name can still take their work along.
    let message = "Work that wasn't committed";
    let commit = run(&[
        "-c",
        "user.name=rcode",
        "-c",
        "user.email=rcode@localhost",
        "commit-tree",
        &tree,
        "-p",
        head,
        "-m",
        message,
    ])?;
    Ok(Some(commit))
}

/// The commits up to `tip` that the other computer can't get by itself, or
/// `None` when it can get them all.
fn bundle(folder: &str, tip: &str, since: Option<&str>) -> Result<Option<String>, String> {
    let main = default_branch(folder)?.map(|name| format!("refs/remotes/origin/{name}"));
    let known = match (since, main) {
        (Some(since), _) => vec![commit(since)?.to_owned()],
        // Other branches can be gone from the remote.
        (None, Some(main))
            if git(folder, &["rev-parse", "--verify", "--quiet", &main])?.success() =>
        {
            vec![main]
        }
        _ => vec!["--remotes=origin".to_owned()],
    };
    let mut left_out = vec!["--not"];
    left_out.extend(known.iter().map(String::as_str));
    let mut count = vec!["rev-list", "--count", tip];
    count.extend(&left_out);
    if read(folder, &count)? == "0" {
        return Ok(None);
    }
    let place = tempfile::tempdir().map_err(|error| error.to_string())?;
    let file = place.path().join("work.bundle");
    // A bundle only holds what has a name.
    let name = format!("{PLACE}-{tip}");
    read(folder, &["update-ref", &name, tip])?;
    let path = file.to_string_lossy();
    let mut args = vec!["bundle", "create", "--quiet", &path, &name];
    args.extend(&left_out);
    let made = read(folder, &args);
    let _ = git(folder, &["update-ref", "-d", &name]);
    made?;
    let size = file.metadata().map_err(|error| error.to_string())?.len();
    if size > LARGEST {
        return Err(format!(
            "{} MB of this work isn’t on the remote, which is too much to send. Push the branch first.",
            size / 1024 / 1024
        ));
    }
    let bytes = std::fs::read(&file).map_err(|error| error.to_string())?;
    Ok(Some(STANDARD.encode(bytes)))
}

fn receive(
    folder: &str,
    work: &Work,
    branch: &str,
    commits_changes: bool,
) -> Result<Received, String> {
    let head = commit(&work.head)?;
    let changes = work.changes.as_deref().map(commit).transpose()?;
    if !git(folder, &["check-ref-format", "--branch", branch])?.success() {
        return Err(format!("“{branch}” can't be the name of a branch."));
    }
    if let Some(bundle) = &work.bundle {
        let place = tempfile::tempdir().map_err(|error| error.to_string())?;
        let file = place.path().join("work.bundle");
        let bytes = STANDARD
            .decode(bundle)
            .map_err(|_| "The work arrived broken. Try again.")?;
        std::fs::write(&file, bytes).map_err(|error| error.to_string())?;
        unpack(folder, &file)?;
    } else if !has(folder, head) {
        fetch(folder)?;
    }
    if !has(folder, head) || changes.is_some_and(|changes| !has(folder, changes)) {
        return Err("This computer couldn't get every commit of that work.".into());
    }
    let tip = changes.filter(|_| commits_changes).unwrap_or(head);
    let (name, is_new) = make_branch(folder, branch, tip)?;
    // Only there when it was pushed.
    let _ = git(
        folder,
        &[
            "branch",
            "--quiet",
            &format!("--set-upstream-to=origin/{name}"),
            &name,
        ],
    );
    Ok(Received {
        branch: name,
        is_new,
    })
}

fn fetch(folder: &str) -> Result<(), String> {
    read(folder, &["fetch", "--quiet", "--no-tags", "origin"])
        .map(|_| ())
        .map_err(|error| format!("This computer couldn't get the latest commits. {error}"))
}

/// Reads the commits of a bundle, which nothing names afterwards. Git keeps
/// them for weeks, and a branch is made of them right away.
fn unpack(folder: &str, file: &Path) -> Result<(), String> {
    let path = file.to_string_lossy();
    let unbundle = || read(folder, &["bundle", "unbundle", &path]);
    if unbundle().is_err() {
        // It builds on commits this computer hasn't seen yet.
        fetch(folder)?;
        unbundle().map_err(|error| format!("The work couldn't be read. {error}"))?;
    }
    Ok(())
}

/// Makes the branch, or brings one that is only behind up to date. One with
/// work of its own, or that is checked out, stays as it is.
fn make_branch(folder: &str, branch: &str, tip: &str) -> Result<(String, bool), String> {
    let mut last = String::new();
    for number in 1..100 {
        let name = if number == 1 {
            branch.to_owned()
        } else {
            format!("{branch}-{number}")
        };
        let place = format!("refs/heads/{name}");
        let is_new = !git(folder, &["show-ref", "--verify", "--quiet", &place])?.success();
        // Unlike `git branch --force`, this refuses to lose anything.
        let update = format!("{tip}:{place}");
        let args = [
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-write-fetch-head",
            ".",
            &update,
        ];
        match read(folder, &args) {
            Ok(_) => return Ok((name, is_new)),
            Err(error) => last = error,
        }
    }
    Err(last)
}

fn apply(folder: &str, changes: &str) -> Result<(), String> {
    let changes = commit(changes)?;
    if !read(folder, &["status", "--porcelain"])?.is_empty() {
        return Err("This checkout has changes of its own.".into());
    }
    let root = read(folder, &["rev-parse", "--show-toplevel"])?;
    read(&root, &["read-tree", "--reset", "-u", changes])?;
    // Back to how it was there: changed, and not committed.
    read(&root, &["reset", "--quiet"]).map(|_| ())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, path::PathBuf};

    /// A remote and two computers' clones of it.
    struct Fixture {
        _root: tempfile::TempDir,
        here: String,
        there: String,
    }

    fn run(folder: &str, args: &[&str]) -> String {
        let named = [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "-c",
            "commit.gpgSign=false",
        ];
        read(folder, &[&named[..], args].concat()).unwrap()
    }

    fn write(folder: &str, name: &str, text: &str) {
        fs::write(Path::new(folder).join(name), text).unwrap();
    }

    fn text(folder: &str, name: &str) -> Option<String> {
        fs::read_to_string(Path::new(folder).join(name)).ok()
    }

    fn save(folder: &str, message: &str) {
        run(folder, &["add", "-A"]);
        run(folder, &["commit", "-qm", message]);
    }

    fn fixture() -> Fixture {
        let root = tempfile::tempdir().unwrap();
        let place = |name: &str| -> PathBuf { root.path().canonicalize().unwrap().join(name) };
        let path = |name: &str| place(name).to_str().unwrap().to_owned();
        let (here, there, remote) = (path("here"), path("there"), path("remote.git"));
        fs::create_dir_all(&here).unwrap();
        run(&here, &["init", "-qb", "main"]);
        write(&here, "a.txt", "a\n");
        write(&here, "gone.txt", "gone\n");
        write(&here, ".gitignore", "secret\n");
        save(&here, "First");
        let base = root.path().to_str().unwrap();
        run(base, &["clone", "-q", "--bare", &here, &remote]);
        run(&here, &["remote", "add", "origin", &remote]);
        run(&here, &["fetch", "-q", "origin"]);
        run(base, &["clone", "-q", &remote, &there]);
        Fixture {
            _root: root,
            here,
            there,
        }
    }

    #[test]
    fn every_address_of_a_repository_is_the_same_one() {
        for url in [
            "https://github.com/Owner/App.git",
            "https://someone:password@github.com/owner/app",
            "git@github.com:owner/app.git",
            "ssh://git@github.com:22/owner/app.git/",
        ] {
            assert_eq!(key(url).as_deref(), Some("github.com/owner/app"), "{url}");
        }
        assert_eq!(key("https://github.com"), None);
    }

    #[test]
    fn work_that_was_never_pushed_goes_on_there() {
        let Fixture { here, there, _root } = fixture();
        run(&here, &["switch", "-qc", "fix"]);
        write(&here, "a.txt", "committed\n");
        save(&here, "Fix");
        write(&here, "a.txt", "changed\n");
        write(&here, "new.txt", "new\n");
        write(&here, "secret", "key\n");
        fs::remove_file(Path::new(&here).join("gone.txt")).unwrap();
        let before = run(&here, &["status", "--porcelain"]);

        let work = pack(&here, true, None).unwrap();
        assert_eq!(run(&here, &["status", "--porcelain"]), before);
        assert_eq!(run(&here, &["for-each-ref", "refs/rcode"]), "");

        let received = receive(&there, &work, "fix", false).unwrap();
        assert!(received.branch == "fix" && received.is_new);
        // One that is there already isn't this work's to delete.
        assert!(!receive(&there, &work, "fix", false).unwrap().is_new);
        assert_eq!(run(&there, &["rev-parse", "fix"]), work.head);
        // Its own checkout stays as it is.
        assert_eq!(text(&there, "a.txt").as_deref(), Some("a\n"));

        run(&there, &["switch", "-q", "fix"]);
        apply(&there, work.changes.as_deref().unwrap()).unwrap();
        assert_eq!(run(&there, &["status", "--porcelain"]), before);
        assert_eq!(text(&there, "a.txt").as_deref(), Some("changed\n"));
        assert_eq!(text(&there, "new.txt").as_deref(), Some("new\n"));
        assert_eq!(text(&there, "gone.txt"), None);
        // What git ignores can hold secrets, and stays here.
        assert_eq!(text(&there, "secret"), None);
        // It never writes over work that is there.
        assert!(apply(&there, work.changes.as_deref().unwrap()).is_err());
    }

    #[test]
    fn what_the_remote_has_is_fetched_from_it() {
        let Fixture { here, there, _root } = fixture();
        write(&here, "a.txt", "pushed\n");
        save(&here, "Second");
        run(&here, &["push", "-q", "origin", "main"]);
        let work = pack(&here, true, None).unwrap();
        assert!(work.bundle.is_none() && work.changes.is_none());
        let received = receive(&there, &work, "task", false).unwrap();
        assert_eq!(run(&there, &["rev-parse", &received.branch]), work.head);

        // One that builds on a commit only the remote has.
        write(&here, "a.txt", "third\n");
        save(&here, "Third");
        run(&here, &["push", "-q", "origin", "main"]);
        write(&here, "a.txt", "fourth\n");
        save(&here, "Fourth");
        let work = pack(&here, false, None).unwrap();
        assert!(work.bundle.is_some());
        receive(&there, &work, "next", false).unwrap();
        assert_eq!(run(&there, &["rev-parse", "next"]), work.head);
    }

    #[test]
    fn a_task_brings_back_only_what_it_did() {
        let Fixture { here, there, _root } = fixture();
        let start = run(&there, &["rev-parse", "HEAD"]);
        write(&there, "a.txt", "done\n");
        save(&there, "Done");
        write(&there, "note.txt", "left\n");
        let work = pack(&there, true, Some(&start)).unwrap();
        let received = receive(&here, &work, "rcode/task", true).unwrap();
        assert_eq!(run(&here, &["show", "rcode/task:a.txt"]), "done");
        assert_eq!(run(&here, &["show", "rcode/task:note.txt"]), "left");
        assert_eq!(received.branch, "rcode/task");
        assert_eq!(text(&here, "a.txt").as_deref(), Some("a\n"));
    }

    #[test]
    fn a_branch_with_other_work_is_never_moved() {
        let Fixture { here, there, _root } = fixture();
        run(&here, &["switch", "-qc", "fix"]);
        write(&here, "a.txt", "mine\n");
        save(&here, "Mine");
        run(&there, &["switch", "-qc", "fix"]);
        write(&there, "a.txt", "theirs\n");
        save(&there, "Theirs");
        let theirs = run(&there, &["rev-parse", "fix"]);
        let work = pack(&here, false, None).unwrap();
        let received = receive(&there, &work, "fix", false).unwrap();
        assert_eq!(received.branch, "fix-2");
        assert_eq!(run(&there, &["rev-parse", "fix"]), theirs);
    }

    #[test]
    fn what_isnt_a_commit_or_a_branch_is_refused() {
        let fixture = fixture();
        let here = fixture.here.clone();
        let mut work = pack(&here, false, None).unwrap();
        assert!(receive(&here, &work, "--force", false).is_err());
        work.head = "--upload-pack=touch".into();
        assert!(receive(&here, &work, "fix", false).is_err());
        assert!(apply(&here, "HEAD").is_err());
        assert!(pack(&here, false, Some("--all")).is_err());
    }

    #[test]
    fn a_folder_says_where_others_can_clone_it() {
        let root = tempfile::tempdir().unwrap();
        let repository = root.path().join("web");
        let inside = repository.join("apps/site");
        fs::create_dir_all(&inside).unwrap();
        let (repository, inside) = (repository.to_str().unwrap(), inside.to_str().unwrap());
        // Neither git's nor with a remote.
        assert_eq!(remote_of(repository), Ok(None));
        run(repository, &["init", "-q"]);
        assert_eq!(remote_of(repository), Ok(None));

        run(
            repository,
            &[
                "remote",
                "add",
                "origin",
                "https://me:secret@example.com/o/web.git",
            ],
        );
        let url = "https://example.com/o/web.git";
        let remote = |path: Option<&str>| {
            Ok(Some(Remote {
                url: url.into(),
                path: path.map(str::to_owned),
            }))
        };
        assert_eq!(remote_of(repository), remote(None));
        assert_eq!(remote_of(inside), remote(Some("apps/site")));

        // Another computer can't reach a folder of this one.
        run(repository, &["remote", "set-url", "origin", "/srv/web.git"]);
        assert_eq!(remote_of(repository), Ok(None));
        assert!(remote_of("/nowhere/at/all").is_err());
    }
}
