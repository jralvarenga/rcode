//! Real repositories in temporary folders, with local bare remotes. Nothing
//! here reaches a host.
use super::hosts::{self, Call, Place, Request};
use super::publish::{self, Made, Visibility};
use super::status::{FileStatus, Operation, parse, read_status};
use super::{READ_TIMEOUT, branch, commit, commits, push, run};
use crate::watches::remote::Host;
use serde_json::{Value, json};
use std::{fs, path::Path};
use tempfile::TempDir;

fn git(root: &Path, args: &[&str]) -> String {
    let result = run(root.to_str().unwrap(), args, None, READ_TIMEOUT).unwrap();
    assert!(
        result.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&result.stderr)
    );
    result.text().trim().to_owned()
}

fn settle(root: &Path) {
    for (key, value) in [
        ("user.name", "t"),
        ("user.email", "t@example.com"),
        ("commit.gpgsign", "false"),
        ("core.hooksPath", ".git/hooks"),
        ("init.defaultBranch", "main"),
    ] {
        git(root, &["config", key, value]);
    }
}

/// A repository on `main` with one commit of `a.txt` and `b.txt`.
fn repository() -> (TempDir, String) {
    let dir = TempDir::new().unwrap();
    let root = dir.path();
    git(root, &["init", "-q", "-b", "main"]);
    settle(root);
    fs::write(root.join("a.txt"), "a\n").unwrap();
    fs::write(root.join("b.txt"), "b\n").unwrap();
    git(root, &["add", "."]);
    git(root, &["commit", "-q", "-m", "first"]);
    let path = fs::canonicalize(root).unwrap().to_str().unwrap().to_owned();
    (dir, path)
}

/// A bare remote and a clone of it with one commit on `main`.
fn with_remote() -> (TempDir, String, String) {
    let dir = TempDir::new().unwrap();
    let base = fs::canonicalize(dir.path()).unwrap();
    let remote = base.join("remote.git");
    git(
        &base,
        &[
            "init",
            "-q",
            "--bare",
            "-b",
            "main",
            remote.to_str().unwrap(),
        ],
    );
    let seed = base.join("seed");
    git(
        &base,
        &[
            "clone",
            "-q",
            remote.to_str().unwrap(),
            seed.to_str().unwrap(),
        ],
    );
    settle(&seed);
    fs::write(seed.join("a.txt"), "a\n").unwrap();
    git(&seed, &["add", "."]);
    git(&seed, &["commit", "-q", "-m", "first"]);
    git(&seed, &["push", "-q", "origin", "main"]);
    let work = base.join("work");
    git(
        &base,
        &[
            "clone",
            "-q",
            remote.to_str().unwrap(),
            work.to_str().unwrap(),
        ],
    );
    settle(&work);
    (
        dir,
        work.to_str().unwrap().to_owned(),
        remote.to_str().unwrap().to_owned(),
    )
}

fn strings(paths: &[&str]) -> Vec<String> {
    paths.iter().map(|path| (*path).to_owned()).collect()
}

fn files(folder: &str) -> Vec<(String, FileStatus)> {
    read_status(folder)
        .unwrap()
        .unwrap()
        .files
        .into_iter()
        .map(|file| (file.path, file.status))
        .collect()
}

#[test]
fn a_partial_commit_keeps_what_else_was_staged() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    fs::write(path.join("a.txt"), "a2\n").unwrap();
    fs::write(path.join("b.txt"), "b2\n").unwrap();
    git(path, &["add", "b.txt"]);
    commit::commit(&root, "only a", &strings(&["a.txt"]), "main").unwrap();
    assert_eq!(
        git(path, &["show", "--name-only", "--format=", "HEAD"]),
        "a.txt"
    );
    assert_eq!(git(path, &["diff", "--cached", "--name-only"]), "b.txt");
    assert_eq!(files(&root), [("b.txt".into(), FileStatus::Modified)]);
    assert_eq!(git(path, &["log", "-1", "--format=%s"]), "only a");
}

#[test]
fn commits_renames_with_both_names_and_deletions() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    git(path, &["mv", "a.txt", "moved.txt"]);
    let status = read_status(&root).unwrap().unwrap();
    assert_eq!(status.files[0].status, FileStatus::Renamed);
    assert_eq!(status.files[0].previous_path.as_deref(), Some("a.txt"));
    commit::commit(&root, "move", &strings(&["moved.txt"]), "main").unwrap();
    assert_eq!(
        git(path, &["ls-tree", "--name-only", "HEAD"]),
        "b.txt\nmoved.txt"
    );

    // Moved outside git: a deletion and a new file, chosen together.
    fs::rename(path.join("b.txt"), path.join("c.txt")).unwrap();
    assert_eq!(
        files(&root),
        [
            ("b.txt".into(), FileStatus::Deleted),
            ("c.txt".into(), FileStatus::Untracked)
        ]
    );
    commit::commit(&root, "again", &strings(&["b.txt", "c.txt"]), "main").unwrap();
    assert_eq!(
        git(path, &["ls-tree", "--name-only", "HEAD"]),
        "c.txt\nmoved.txt"
    );

    fs::remove_file(path.join("c.txt")).unwrap();
    commit::commit(&root, "gone", &strings(&["c.txt"]), "main").unwrap();
    assert_eq!(git(path, &["ls-tree", "--name-only", "HEAD"]), "moved.txt");
    assert!(files(&root).is_empty());
}

#[test]
fn file_names_are_never_patterns_or_options() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    let odd = [
        "with space.txt",
        "ünïcödé.txt",
        "-dash.txt",
        "[g]*?.txt",
        "tab\tname.txt",
    ];
    for name in odd {
        fs::write(path.join(name), "x\n").unwrap();
    }
    // A glob of `[g]*?.txt` would take this one too.
    fs::write(path.join("gx.txt"), "x\n").unwrap();
    commit::commit(&root, "odd", &strings(&odd), "main").unwrap();
    let tree = git(path, &["ls-tree", "-z", "--name-only", "HEAD"]);
    for name in odd {
        assert!(tree.split('\0').any(|entry| entry == name), "{name}");
    }
    assert_eq!(files(&root), [("gx.txt".into(), FileStatus::Untracked)]);
    let message = commit::commit(&root, "x", &strings(&["nope.txt"]), "main").unwrap_err();
    assert!(message.contains("no changes"), "{message}");
}

#[test]
fn a_failing_hook_is_shown_and_untracked_files_stay_untracked() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    let hook = path.join(".git/hooks/pre-commit");
    fs::create_dir_all(hook.parent().unwrap()).unwrap();
    fs::write(&hook, "#!/bin/sh\necho 'lint: 3 problems' >&2\nexit 1\n").unwrap();
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    fs::write(path.join("new.txt"), "n\n").unwrap();
    fs::write(path.join("a.txt"), "a2\n").unwrap();
    let message = commit::commit(&root, "x", &strings(&["new.txt", "a.txt"]), "main").unwrap_err();
    assert!(message.contains("lint: 3 problems"), "{message}");
    assert_eq!(git(path, &["diff", "--cached", "--name-only"]), "");
    assert!(files(&root).contains(&("new.txt".into(), FileStatus::Untracked)));
    assert_eq!(git(path, &["rev-list", "--count", "HEAD"]), "1");
}

#[test]
fn refuses_the_wrong_branch_an_empty_message_and_a_detached_head() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    fs::write(path.join("a.txt"), "a2\n").unwrap();
    let chosen = strings(&["a.txt"]);
    assert!(
        commit::commit(&root, "x", &chosen, "other")
            .unwrap_err()
            .contains("on main now")
    );
    assert!(commit::commit(&root, "  ", &chosen, "main").is_err());
    git(path, &["switch", "-q", "--detach"]);
    let status = read_status(&root).unwrap().unwrap();
    assert_eq!(status.branch, None);
    assert!(status.head.is_some());
    assert!(
        commit::commit(&root, "x", &chosen, "main")
            .unwrap_err()
            .contains("isn't on a branch")
    );
    assert!(push::push(&root, "main").is_err());
}

#[test]
fn a_merge_needs_its_conflicts_resolved_and_every_file() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    git(path, &["switch", "-q", "-c", "other"]);
    fs::write(path.join("a.txt"), "theirs\n").unwrap();
    fs::write(path.join("d.txt"), "d\n").unwrap();
    git(path, &["add", "."]);
    git(path, &["commit", "-q", "-m", "theirs"]);
    git(path, &["switch", "-q", "main"]);
    fs::write(path.join("a.txt"), "ours\n").unwrap();
    git(path, &["commit", "-q", "-am", "ours"]);
    let merge = run(&root, &["merge", "other"], None, READ_TIMEOUT).unwrap();
    assert!(!merge.success());

    let status = read_status(&root).unwrap().unwrap();
    assert_eq!(status.operation, Some(Operation::Merge));
    assert!(status.has_conflicts());
    let both = strings(&["a.txt", "d.txt"]);
    assert!(
        commit::commit(&root, "merge", &both, "main")
            .unwrap_err()
            .contains("conflicts")
    );

    fs::write(path.join("a.txt"), "both\n").unwrap();
    git(path, &["add", "a.txt"]);
    let partial = commit::commit(&root, "merge", &strings(&["d.txt"]), "main").unwrap_err();
    assert!(partial.contains("Choose all of them"), "{partial}");
    commit::commit(&root, "merge", &both, "main").unwrap();
    assert_eq!(
        git(path, &["rev-list", "--parents", "-1", "HEAD"])
            .split(' ')
            .count(),
        3
    );
    assert_eq!(read_status(&root).unwrap().unwrap().operation, None);
}

#[test]
fn a_merge_that_removes_a_file_is_committed() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    git(path, &["switch", "-q", "-c", "other"]);
    git(path, &["rm", "-q", "b.txt"]);
    git(path, &["commit", "-q", "-m", "theirs"]);
    git(path, &["switch", "-q", "main"]);
    fs::write(path.join("a.txt"), "ours\n").unwrap();
    git(path, &["commit", "-q", "-am", "ours"]);
    git(path, &["merge", "-q", "--no-commit", "other"]);
    commit::commit(&root, "merge", &strings(&["b.txt"]), "main").unwrap();
    assert_eq!(git(path, &["ls-tree", "--name-only", "HEAD"]), "a.txt");
    assert_eq!(read_status(&root).unwrap().unwrap().operation, None);
}

#[test]
fn a_file_only_removed_from_git_is_committed_as_removed() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    git(path, &["rm", "-q", "--cached", "b.txt"]);
    fs::write(path.join(".gitignore"), "b.txt\n").unwrap();
    commit::commit(&root, "x", &strings(&[".gitignore", "b.txt"]), "main").unwrap();
    assert_eq!(
        git(path, &["ls-tree", "--name-only", "HEAD"]),
        ".gitignore\na.txt"
    );
    assert!(path.join("b.txt").is_file());

    // What is staged but wasn't chosen never goes along.
    git(path, &["rm", "-q", "--cached", "a.txt"]);
    fs::write(path.join("c.txt"), "c\n").unwrap();
    git(path, &["add", "c.txt"]);
    let refused = commit::commit(&root, "x", &strings(&["a.txt"]), "main").unwrap_err();
    assert!(refused.contains("choose c.txt too"), "{refused}");
}

#[test]
fn a_push_to_another_remote_keeps_what_the_branch_pulls_from() {
    let (_dir, work, remote) = with_remote();
    let path = Path::new(&work);
    let mine = Path::new(&remote).with_file_name("mine.git");
    git(
        path,
        &["init", "-q", "--bare", "-b", "main", mine.to_str().unwrap()],
    );
    git(path, &["remote", "add", "mine", mine.to_str().unwrap()]);
    git(path, &["config", "branch.main.pushRemote", "mine"]);
    assert_eq!(
        push::push(&work, "main").unwrap(),
        ("mine".into(), "main".into())
    );
    assert_eq!(git(path, &["config", "branch.main.remote"]), "origin");
}

#[test]
fn a_merge_request_needs_an_account_on_its_host() {
    let accounts = [("gitlab.com".to_owned(), None)];
    assert!(hosts::require_account("GitLab.com", &accounts).is_ok());
    let refused = hosts::require_account("gitlab.evil.example", &accounts).unwrap_err();
    assert!(refused.contains("Sign in to gitlab.evil.example"));
}

#[test]
fn the_first_commit_of_an_empty_repository() {
    let dir = TempDir::new().unwrap();
    let root = fs::canonicalize(dir.path()).unwrap();
    git(&root, &["init", "-q", "-b", "main"]);
    settle(&root);
    let root = root.to_str().unwrap().to_owned();
    fs::write(Path::new(&root).join("first.txt"), "1\n").unwrap();
    let status = read_status(&root).unwrap().unwrap();
    assert_eq!(
        (status.branch.as_deref(), status.head.as_deref()),
        (Some("main"), None)
    );
    assert!(!status.has_remote);
    commit::commit(&root, "first", &strings(&["first.txt"]), "main").unwrap();
    assert_eq!(
        git(Path::new(&root), &["ls-tree", "--name-only", "HEAD"]),
        "first.txt"
    );
}

#[test]
fn a_branch_made_from_main_pushes_to_its_own_name() {
    let (_dir, work, remote) = with_remote();
    let path = Path::new(&work);
    git(
        path,
        &["switch", "-q", "-c", "feat", "--track", "origin/main"],
    );
    fs::write(path.join("f.txt"), "f\n").unwrap();
    commit::commit(&work, "feat", &strings(&["f.txt"]), "feat").unwrap();
    let before = read_status(&work).unwrap().unwrap();
    assert_eq!(before.remote.as_deref(), Some("origin"));
    assert!(!before.is_published);
    assert_eq!(before.ahead, 1);

    assert_eq!(
        push::push(&work, "feat").unwrap(),
        ("origin".into(), "feat".into())
    );
    let bare = Path::new(&remote);
    assert_eq!(
        git(bare, &["rev-parse", "refs/heads/feat"]),
        git(path, &["rev-parse", "HEAD"])
    );
    assert_ne!(
        git(bare, &["rev-parse", "refs/heads/main"]),
        git(path, &["rev-parse", "HEAD"])
    );
    let after = read_status(&work).unwrap().unwrap();
    assert!(after.is_published);
    assert_eq!((after.ahead, after.behind), (0, 0));
    assert_eq!(
        git(path, &["config", "branch.feat.merge"]),
        "refs/heads/feat"
    );
}

#[test]
fn a_rejected_push_is_never_forced() {
    let (dir, work, remote) = with_remote();
    let other = fs::canonicalize(dir.path()).unwrap().join("other");
    git(
        dir.path(),
        &["clone", "-q", &remote, other.to_str().unwrap()],
    );
    settle(&other);
    fs::write(other.join("theirs.txt"), "t\n").unwrap();
    git(&other, &["add", "."]);
    git(&other, &["commit", "-q", "-m", "theirs"]);
    git(&other, &["push", "-q", "origin", "main"]);

    let path = Path::new(&work);
    fs::write(path.join("ours.txt"), "o\n").unwrap();
    commit::commit(&work, "ours", &strings(&["ours.txt"]), "main").unwrap();
    let message = push::push(&work, "main").unwrap_err();
    assert!(message.contains("remote has commits"), "{message}");
    assert_eq!(
        git(Path::new(&remote), &["rev-parse", "refs/heads/main"]),
        git(&other, &["rev-parse", "HEAD"])
    );
}

#[test]
fn a_branch_made_here_keeps_commits_and_files_and_leaves_main() {
    let (_dir, work, _remote) = with_remote();
    let path = Path::new(&work);
    fs::write(path.join("local.txt"), "l\n").unwrap();
    commit::commit(&work, "local", &strings(&["local.txt"]), "main").unwrap();
    let head = git(path, &["rev-parse", "HEAD"]);
    fs::write(path.join("a.txt"), "edited\n").unwrap();

    branch::create_here(&work, "rcode/fix-it").unwrap();
    let status = read_status(&work).unwrap().unwrap();
    assert_eq!(status.branch.as_deref(), Some("rcode/fix-it"));
    assert_eq!(status.head.as_deref(), Some(head.as_str()));
    assert_eq!(status.files[0].path, "a.txt");
    assert_eq!(status.ahead, 1);
    assert_eq!(git(path, &["rev-parse", "refs/heads/main"]), head);
    assert_eq!(
        git(path, &["config", "branch.rcode/fix-it.rcode-base"]),
        "refs/heads/main"
    );
    assert!(branch::create_here(&work, "rcode/fix-it").is_err());
    assert!(branch::create_here(&work, "-x").is_err());
    assert!(branch::create_here(&work, "bad..name").is_err());
}

#[test]
fn outside_git_there_is_no_status() {
    let dir = TempDir::new().unwrap();
    let folder = fs::canonicalize(dir.path()).unwrap();
    assert!(read_status(folder.to_str().unwrap()).unwrap().is_none());
}

#[test]
fn reads_porcelain_v2() {
    let output = [
        "# branch.oid 1234",
        "# branch.head feat/x",
        "1 .M N... 100644 100644 100644 aa bb with space.txt",
        "1 A. N... 000000 100644 100644 00 cc new.txt",
        "1 .D N... 100644 100644 000000 aa aa gone.txt",
        "2 R. N... 100644 100644 100644 aa aa R100 to.txt",
        "from.txt",
        "u UU N... 100644 100644 100644 100644 aa bb cc conflict.txt",
        "? untracked file.txt",
        "",
    ]
    .join("\0");
    let parsed = parse(&output);
    assert_eq!(parsed.branch.as_deref(), Some("feat/x"));
    assert_eq!(parsed.head.as_deref(), Some("1234"));
    let read: Vec<_> = parsed
        .files
        .iter()
        .map(|file| {
            (
                file.path.as_str(),
                file.previous_path.as_deref(),
                file.status,
            )
        })
        .collect();
    assert_eq!(
        read,
        [
            ("with space.txt", None, FileStatus::Modified),
            ("new.txt", None, FileStatus::Added),
            ("gone.txt", None, FileStatus::Deleted),
            ("to.txt", Some("from.txt"), FileStatus::Renamed),
            ("conflict.txt", None, FileStatus::Conflicted),
            ("untracked file.txt", None, FileStatus::Untracked),
        ]
    );
    let detached = parse("# branch.oid (initial)\0# branch.head (detached)\0");
    assert_eq!((detached.branch, detached.head), (None, None));
}

#[test]
fn explains_a_refused_push() {
    let rejected = "To x\n!\trefs/heads/main:refs/heads/main\t[rejected] (fetch first)\nDone\n";
    assert!(
        push::explain(rejected)
            .unwrap()
            .contains("remote has commits")
    );
    let protected =
        "!\trefs/heads/main:refs/heads/main\t[remote rejected] (protected branch hook declined)\n";
    assert_eq!(
        push::explain(protected).unwrap(),
        "The remote refused the push: protected branch hook declined."
    );
    assert!(push::explain("=\trefs/heads/a:refs/heads/a\t[up to date]\n").is_none());
    assert_eq!(
        push::arguments("origin", "feat", true),
        [
            "push",
            "--porcelain",
            "--set-upstream",
            "origin",
            "refs/heads/feat:refs/heads/feat"
        ]
    );
}

fn request(title: &str, draft: bool) -> Request {
    Request {
        title: title.into(),
        body: "-body with `{owner}` and :id and @file".into(),
        base: "main".into(),
        draft,
        upstream: None,
    }
}

fn place(url: &str) -> Place {
    hosts::locate(url).unwrap()
}

type Calls = std::rc::Rc<std::cell::RefCell<Vec<Call>>>;

/// Answers each call in turn and keeps what was asked.
fn fake(answers: Vec<Value>) -> (impl Fn(&Call) -> Result<Value, String>, Calls) {
    let calls = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
    let answers = std::cell::RefCell::new(answers.into_iter());
    let kept = calls.clone();
    let run = move |call: &Call| {
        kept.borrow_mut().push(Call {
            binary: call.binary,
            args: call.args.clone(),
            input: call.input.clone(),
        });
        Ok(answers.borrow_mut().next().unwrap())
    };
    (run, calls)
}

#[test]
fn locates_the_host_of_a_push_url() {
    assert_eq!(
        place("git@github.com:me/app.git"),
        Place {
            host: Host::Github,
            hostname: "github.com".into(),
            path: "me/app".into()
        }
    );
    assert_eq!(
        place("https://gitlab.example.com/group/sub/app.git").host,
        Host::Gitlab
    );
    assert_eq!(
        place("git@bitbucket.org:team/app.git").host,
        Host::Bitbucket
    );
    assert_eq!(
        place("https://origin.cursor.com/acme/rocket").host,
        Host::Origin
    );
    // GitHub Enterprise and odd paths aren't guessed at.
    assert!(hosts::locate("https://git.acme.dev/me/app").is_err());
    assert!(hosts::locate("git@github.com:me/{owner}.git").is_err());
    assert!(hosts::locate("/local/path").is_err());
}

#[test]
fn azure_opens_a_pull_request_with_its_text_in_files() {
    use crate::cli::azure::Repo;
    let found = place("https://acme@dev.azure.com/acme/My%20Platform/_git/web%20app");
    assert_eq!(found.host, Host::Azure);
    assert_eq!(
        place("git@ssh.dev.azure.com:v3/acme/My%20Platform/web").host,
        Host::Azure
    );
    assert!(hosts::locate("https://dev.azure.com/acme/_git").is_err());
    let repo = Repo::from_remote(&found.hostname, &found.path).unwrap();
    let open = hosts::azure::open(&repo, "feat/a");
    assert!(open.contains(&"--source-branch=refs/heads/feat/a".to_owned()));
    assert!(open.contains(&"--project=My Platform".to_owned()));
    assert!(open.contains(&"--organization=https://dev.azure.com/acme".to_owned()));
    let args = hosts::azure::make(
        &repo,
        "feat/a",
        &request("@etc/passwd", true),
        Path::new("/tmp/t.txt"),
        Path::new("/tmp/d.md"),
    );
    // The title and body never reach an argument, where `@` reads a file.
    assert!(args.contains(&"--title=@/tmp/t.txt".to_owned()));
    assert!(args.contains(&"--description=@/tmp/d.md".to_owned()));
    assert!(args.contains(&"--target-branch=refs/heads/main".to_owned()));
    assert!(args.contains(&"--draft=true".to_owned()));
    assert!(!args.iter().any(|arg| arg.contains("passwd")));
    let made = json!({ "pullRequestId": 9, "repository": { "name": "web app", "project": { "name": "My Platform" } } });
    assert_eq!(
        hosts::azure::link(&repo, &made).as_deref(),
        Some("https://dev.azure.com/acme/My%20Platform/_git/web%20app/pullrequest/9")
    );
    let other = json!({ "pullRequestId": 9, "repository": { "name": "other", "project": { "name": "My Platform" } } });
    assert_eq!(hosts::azure::link(&repo, &other), None);
    assert!(publish::check_place(Host::Azure, "dev.azure.com", "acme/app").is_err());
}

#[test]
fn github_opens_a_pull_request_with_its_text_in_the_body() {
    let place = place("git@github.com:me/app.git");
    let (run, calls) = fake(vec![
        json!({ "fork": false }),
        json!([]),
        json!({ "html_url": "https://github.com/me/app/pull/7" }),
    ]);
    let made = hosts::github::create(&place, "feat/x", &request("-rf title", true), run).unwrap();
    assert_eq!(made, ("https://github.com/me/app/pull/7".into(), false));
    let calls = calls.borrow();
    assert_eq!(calls[0].args, ["api", "repos/me/app"]);
    assert_eq!(
        calls[1].args,
        [
            "api",
            "--method",
            "GET",
            "repos/me/app/pulls?head=me%3Afeat%2Fx&state=open"
        ]
    );
    assert_eq!(
        calls[2].args,
        [
            "api",
            "--method",
            "POST",
            "repos/me/app/pulls",
            "--input",
            "-"
        ]
    );
    let body: Value = serde_json::from_str(calls[2].input.as_deref().unwrap()).unwrap();
    assert_eq!(
        body,
        json!({
            "title": "-rf title",
            "head": "feat/x",
            "base": "main",
            "body": "-body with `{owner}` and :id and @file",
            "draft": true,
        })
    );
    assert!(
        calls
            .iter()
            .all(|call| !call.args.iter().any(|arg| arg.contains("-rf")))
    );
}

#[test]
fn github_never_opens_on_a_forks_parent_unless_the_person_agreed() {
    let place = place("git@github.com:me/app.git");
    let answers = || {
        vec![
            json!({ "fork": true, "parent": { "full_name": "upstream/app" } }),
            json!([]),
            json!({ "html_url": "https://github.com/upstream/app/pull/4" }),
        ]
    };
    for upstream in [None, Some("other/app".to_owned())] {
        let (run, calls) = fake(answers());
        let asked = Request {
            upstream,
            ..request("t", false)
        };
        let error = hosts::github::create(&place, "feat", &asked, run).unwrap_err();
        assert!(error.contains("upstream/app"));
        // Nothing was created.
        assert_eq!(calls.borrow().len(), 2);
    }
    let (run, _) = fake(answers());
    let agreed = Request {
        upstream: Some("upstream/app".into()),
        ..request("t", false)
    };
    let made = hosts::github::create(&place, "feat", &agreed, run).unwrap();
    assert_eq!(made.0, "https://github.com/upstream/app/pull/4");
}

#[test]
fn github_opens_a_forks_pull_request_on_its_parent() {
    let place = place("git@github.com:me/app.git");
    let (run, calls) = fake(vec![
        json!({ "fork": true, "parent": { "full_name": "upstream/app" } }),
        json!([{ "html_url": "https://github.com/upstream/app/pull/3" }]),
    ]);
    let found = hosts::github::create(&place, "feat", &request("t", false), run).unwrap();
    assert_eq!(
        found,
        ("https://github.com/upstream/app/pull/3".into(), true)
    );
    assert_eq!(
        calls.borrow()[1].args[3],
        "repos/upstream/app/pulls?head=me%3Afeat&state=open"
    );
    let plan = hosts::github::plan(
        &place,
        "feat",
        &json!({ "fork": true, "parent": { "full_name": "upstream/app" } }),
    );
    let body: Value = serde_json::from_str(
        hosts::github::make(&plan, &request("t", false))
            .input
            .as_deref()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(
        (body["head"].as_str(), body["head_repo"].as_str()),
        (Some("me:feat"), Some("app"))
    );
}

#[test]
fn gitlab_opens_a_merge_request_on_the_remotes_host() {
    let place = place("git@gitlab.example.com:group/sub/app.git");
    let (run, calls) = fake(vec![
        json!({ "forked_from_project": null }),
        json!([]),
        json!({ "web_url": "https://gitlab.example.com/group/sub/app/-/merge_requests/4" }),
    ]);
    let made = hosts::gitlab::create(&place, "feat", &request("Fix it", true), run).unwrap();
    assert_eq!(
        made.0,
        "https://gitlab.example.com/group/sub/app/-/merge_requests/4"
    );
    let calls = calls.borrow();
    assert_eq!(
        calls[0].args,
        [
            "api",
            "--hostname",
            "gitlab.example.com",
            "projects/group%2Fsub%2Fapp"
        ]
    );
    assert_eq!(
        calls[1].args[5],
        "projects/group%2Fsub%2Fapp/merge_requests?state=opened&source_branch=feat"
    );
    let body: Value = serde_json::from_str(calls[2].input.as_deref().unwrap()).unwrap();
    assert_eq!(body["title"], "Draft: Fix it");
    assert_eq!(body["target_branch"], "main");
    assert_eq!(body["source_branch"], "feat");
    assert!(hosts::gitlab::refuse_fork(&json!({ "forked_from_project": { "id": 1 } })).is_err());
}

#[test]
fn bitbucket_finds_an_open_one_and_refuses_forks() {
    let place = place("git@bitbucket.org:team/app.git");
    let open = json!({ "values": [
        { "source": { "repository": { "full_name": "someone/app" } }, "links": { "html": { "href": "https://bitbucket.org/someone/app/pull-requests/1" } } },
        { "source": { "repository": { "full_name": "Team/App" } }, "links": { "html": { "href": "https://bitbucket.org/team/app/pull-requests/2" } } },
    ] });
    let (run, calls) = fake(vec![json!({}), open]);
    let found = hosts::bitbucket::create(&place, "a\"b", &request("t", false), run).unwrap();
    assert_eq!(
        found,
        (
            "https://bitbucket.org/team/app/pull-requests/2".into(),
            true
        )
    );
    assert_eq!(calls.borrow()[1].args[5], "q=source.branch.name=\"a\\\"b\"");
    let make = hosts::bitbucket::make(&place, "feat", &request("-t", true));
    assert_eq!(
        &make.args[..5],
        [
            "api",
            "/repositories/team/app/pullrequests",
            "--method",
            "POST",
            "--input"
        ]
    );
    let body: Value = serde_json::from_str(&make.args[5]).unwrap();
    assert_eq!(body["source"]["branch"]["name"], "feat");
    assert_eq!(body["destination"]["branch"]["name"], "main");
    assert_eq!(body["draft"], true);
    assert!(hosts::bitbucket::refuse_fork(&json!({ "parent": { "full_name": "x/y" } })).is_err());
}

#[test]
fn origin_uses_its_web_url_or_the_documented_form() {
    let place = place("https://origin.cursor.com/acme/rocket");
    let (run, calls) = fake(vec![
        json!({ "pullRequests": [] }),
        json!({ "number": "17", "webUrl": "https://cursor.com/codebase/acme/rocket/pull/17" }),
    ]);
    let made = hosts::origin::create(&place, "feat/{branch}", &request("t", false), run).unwrap();
    assert_eq!(
        made,
        (
            "https://cursor.com/codebase/acme/rocket/pull/17".into(),
            false
        )
    );
    assert_eq!(
        calls.borrow()[0].args[3],
        "/repos/acme/rocket/pulls?head=feat%2F%7Bbranch%7D&state=open"
    );
    let body: Value = serde_json::from_str(calls.borrow()[1].input.as_deref().unwrap()).unwrap();
    assert_eq!(body["head"], "feat/{branch}");
    assert_eq!(
        hosts::origin::url_of(&place, &json!({ "number": "9" })).as_deref(),
        Some("https://cursor.com/codebase/acme/rocket/pull/9")
    );
}

#[test]
fn reads_each_hosts_reason() {
    assert_eq!(
        hosts::reason_of(&json!({ "message": "Validation Failed", "errors": [{ "message": "No commits between main and feat" }] })).as_deref(),
        Some("No commits between main and feat")
    );
    assert_eq!(
        hosts::reason_of(&json!({ "message": ["Another open merge request already exists"] }))
            .as_deref(),
        Some("Another open merge request already exists")
    );
    assert_eq!(
        hosts::reason_of(&json!({ "type": "error", "error": { "message": "Bad branch" } }))
            .as_deref(),
        Some("Bad branch")
    );
}

#[test]
fn a_pull_request_needs_a_pushed_branch_that_isnt_the_default() {
    let (_dir, work, _remote) = with_remote();
    let path = Path::new(&work);
    let status = || read_status(&work).unwrap().unwrap();
    let ask = request("t", false);
    assert!(
        hosts::check(&status(), &ask, "main")
            .unwrap_err()
            .contains("default branch")
    );
    git(path, &["switch", "-q", "-c", "feat"]);
    fs::write(path.join("f.txt"), "f\n").unwrap();
    commit::commit(&work, "f", &strings(&["f.txt"]), "feat").unwrap();
    assert!(
        hosts::check(&status(), &ask, "feat")
            .unwrap_err()
            .contains("Push feat first")
    );
    push::push(&work, "feat").unwrap();
    assert_eq!(hosts::check(&status(), &ask, "feat").unwrap(), "feat");
    let same = Request {
        base: "feat".into(),
        ..request("t", false)
    };
    assert!(hosts::check(&status(), &same, "feat").is_err());
    assert!(hosts::check(&status(), &ask, "other").is_err());
}

#[test]
fn lists_the_commits_a_base_doesnt_have() {
    let (_dir, work, _remote) = with_remote();
    let path = Path::new(&work);
    git(path, &["switch", "-q", "-c", "feat"]);
    fs::write(path.join("f.txt"), "f\n").unwrap();
    commit::commit(
        &work,
        "Add f\n\nWhy it matters.",
        &strings(&["f.txt"]),
        "feat",
    )
    .unwrap();
    fs::write(path.join("g.txt"), "g\n").unwrap();
    commit::commit(&work, "Add g", &strings(&["g.txt"]), "feat").unwrap();
    let listed = commits(&work, "main").unwrap();
    let read: Vec<_> = listed
        .iter()
        .map(|commit| (commit.subject.as_str(), commit.body.as_str()))
        .collect();
    assert_eq!(read, [("Add g", ""), ("Add f", "Why it matters.")]);
    assert!(commits(&work, "missing").unwrap().is_empty());
}

/// Makes a repository with answers in order, and gives back what was called.
fn make(
    host: Host,
    repository: &str,
    visibility: Visibility,
    answers: &[Value],
) -> (Result<Made, String>, Vec<Call>) {
    let calls = std::cell::RefCell::new(Vec::new());
    let place = publish::check_place(host, "gitlab.com", repository).unwrap();
    let made = publish::make(&place, visibility, |call: &Call| {
        let mut calls = calls.borrow_mut();
        calls.push(Call {
            binary: call.binary,
            args: call.args.clone(),
            input: call.input.clone(),
        });
        answers
            .get(calls.len() - 1)
            .cloned()
            .ok_or_else(|| "no".to_owned())
    });
    (made, calls.into_inner())
}

fn body(call: &Call) -> Value {
    serde_json::from_str(call.input.as_deref().unwrap()).unwrap()
}

#[test]
fn a_github_repository_goes_to_the_account_or_the_organization() {
    let answer = json!({
        "full_name": "Me/app",
        "html_url": "https://github.com/Me/app",
        "clone_url": "https://github.com/Me/app.git",
        "ssh_url": "git@github.com:Me/app.git",
    });
    let answers = [json!({ "login": "Me" }), answer];
    let (made, calls) = make(Host::Github, "me/app", Visibility::Private, &answers);
    assert_eq!(made.unwrap().ssh.unwrap(), "git@github.com:Me/app.git");
    assert!(calls[1].args.contains(&"user/repos".to_owned()));
    assert_eq!(body(&calls[1]), json!({ "name": "app", "private": true }));

    let (_, calls) = make(Host::Github, "acme/app", Visibility::Public, &answers);
    assert!(calls[1].args.contains(&"orgs/acme/repos".to_owned()));
    assert_eq!(body(&calls[1])["private"], false);
}

#[test]
fn a_gitlab_project_goes_in_its_group() {
    let answers = [
        json!({ "id": 7 }),
        json!({
            "path_with_namespace": "acme/tools/app",
            "web_url": "https://gitlab.com/acme/tools/app",
            "http_url_to_repo": "https://gitlab.com/acme/tools/app.git",
            "ssh_url_to_repo": "git@gitlab.com:acme/tools/app.git",
        }),
    ];
    let (made, calls) = make(
        Host::Gitlab,
        "acme/tools/app",
        Visibility::Private,
        &answers,
    );
    assert_eq!(made.unwrap().repository, "acme/tools/app");
    assert!(
        calls[0]
            .args
            .contains(&"namespaces/acme%2Ftools".to_owned())
    );
    assert_eq!(body(&calls[1])["namespace_id"], 7);
    assert_eq!(body(&calls[1])["visibility"], "private");
}

#[test]
fn a_bitbucket_repository_has_a_lowercase_name() {
    let answers = [json!({
        "full_name": "acme/app",
        "links": {
            "html": { "href": "https://bitbucket.org/acme/app" },
            "clone": [
                { "name": "https", "href": "https://bitbucket.org/acme/app.git" },
                { "name": "ssh", "href": "git@bitbucket.org:acme/app.git" },
            ],
        },
    })];
    let (made, calls) = make(Host::Bitbucket, "acme/App", Visibility::Private, &answers);
    assert_eq!(made.unwrap().url, "https://bitbucket.org/acme/app");
    assert!(calls[0].args.contains(&"/repositories/acme/app".to_owned()));
}

#[test]
fn an_origin_repository_is_made_private_or_says_it_isnt() {
    let answers = [json!({}), json!({})];
    let (made, calls) = make(Host::Origin, "acme/app", Visibility::Private, &answers);
    assert_eq!(made.unwrap().ssh, None);
    assert_eq!(body(&calls[1]), json!({ "visibility": "private" }));

    let (made, _) = make(Host::Origin, "acme/app", Visibility::Private, &answers[..1]);
    assert!(made.unwrap_err().contains("your team can see it"));
}

#[test]
fn refuses_names_that_arent_a_repository() {
    for name in ["app", "/app", "me/", "me/-x", "me/a b", "me/..", "a/b/c"] {
        let place = publish::check_place(Host::Github, "github.com", name);
        assert!(place.is_err(), "{name}");
    }
}

#[test]
fn publishing_falls_back_to_https_and_pushes_the_default_branch_first() {
    let (_dir, root) = repository();
    let path = Path::new(&root);
    git(path, &["switch", "-q", "-c", "feat"]);
    let bare = TempDir::new().unwrap();
    git(bare.path(), &["init", "-q", "--bare", "-b", "other"]);
    // Nothing listens on port 1, like a host that SSH can't reach.
    let made = Made {
        repository: "me/app".into(),
        url: "https://example.com/me/app".into(),
        https: bare.path().to_str().unwrap().to_owned(),
        ssh: Some("ssh://git@127.0.0.1:1/me/app.git".into()),
    };
    git(
        path,
        &["remote", "add", "origin", made.ssh.as_deref().unwrap()],
    );
    publish::push_all(&root, "feat", Some("main"), &made).unwrap();
    assert_eq!(git(path, &["remote", "get-url", "origin"]), made.https);
    let status = read_status(&root).unwrap().unwrap();
    assert!(status.is_published);
    assert_eq!(status.ahead, 0);
    assert_eq!(
        git(bare.path(), &["for-each-ref", "--format=%(refname:short)"]),
        "feat\nmain"
    );
}

#[test]
fn never_publishes_a_repository_that_has_a_remote() {
    let (_dir, work, _) = with_remote();
    let refused = publish::publish(
        &work,
        Host::Github,
        "github.com",
        "me/app",
        Visibility::Private,
    );
    assert!(refused.unwrap_err().contains("has a remote already"));
}
