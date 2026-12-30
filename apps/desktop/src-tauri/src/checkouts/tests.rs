use super::{
    actions::*,
    review::{
        Change, FileRequest, Kind, Request, commits, contents, cut_patch, diffs, parse_files,
    },
    status::{references, status},
    *,
};
use std::{fs, path::Path, sync::atomic::AtomicBool};

struct Repo {
    _folder: tempfile::TempDir,
    base: PathBuf,
}

impl Repo {
    /// A checkout with one commit on `main`, pushed to a remote of its own.
    fn new() -> Self {
        let folder = tempfile::tempdir().unwrap();
        let base = folder.path().canonicalize().unwrap();
        let repo = Self {
            _folder: folder,
            base,
        };
        fs::create_dir(repo.base.join("here")).unwrap();
        repo.git(&["init", "-q", "--bare", "-b", "main", "../remote"]);
        repo.git(&["init", "-q", "-b", "main"]);
        for (key, value) in [
            ("user.name", "t"),
            ("user.email", "t@example.com"),
            ("commit.gpgsign", "false"),
            ("core.hooksPath", "/dev/null"),
        ] {
            repo.git(&["config", key, value]);
        }
        repo.write("a.txt", "one\ntwo\n");
        repo.git(&["add", "-A"]);
        repo.git(&["commit", "-qm", "First"]);
        repo.git(&["remote", "add", "origin", "../remote"]);
        repo.git(&["push", "-qu", "origin", "main"]);
        repo.git(&["remote", "set-head", "origin", "main"]);
        repo
    }

    fn here(&self) -> String {
        self.base.join("here").to_str().unwrap().to_owned()
    }

    fn git(&self, args: &[&str]) -> String {
        let result = must(&self.here(), args, READ_TIMEOUT, None);
        match result {
            Ok(result) => result.text().trim().to_owned(),
            Err(error) => panic!("{args:?}: {error}"),
        }
    }

    fn write(&self, path: &str, text: &str) {
        let path = self.base.join("here").join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
}

fn request(kinds: &[Kind]) -> Request {
    Request {
        kinds: kinds.to_vec(),
        base: None,
        merge_base: None,
        commit: None,
        ignores_whitespace: false,
        lists_only: false,
        paths: Vec::new(),
    }
}

#[test]
fn says_how_a_checkout_stands() {
    let repo = Repo::new();
    let clean = status(&repo.here()).unwrap().unwrap();
    assert_eq!(clean.branch.as_deref(), Some("main"));
    assert!(clean.is_default && clean.has_remote && clean.has_upstream);
    assert!(clean.files.is_empty());

    repo.write("a.txt", "one\nthree\nfour\n");
    repo.write("new dir/b.txt", "x\ny");
    let changed = status(&repo.here()).unwrap().unwrap();
    let files: Vec<_> = changed
        .files
        .iter()
        .map(|file| (file.path.as_str(), file.insertions, file.deletions))
        .collect();
    assert_eq!(files, [("a.txt", 2, 1), ("new dir/b.txt", 2, 0)]);
    assert_eq!((changed.insertions, changed.deletions), (4, 1));

    let elsewhere = tempfile::tempdir().unwrap();
    assert!(
        status(elsewhere.path().to_str().unwrap())
            .unwrap()
            .is_none()
    );
}

#[test]
fn commits_pushes_and_never_reaches_the_default_branch() {
    let repo = Repo::new();
    let here = repo.here();
    // It only started there, though git says main is its upstream.
    repo.git(&["switch", "-q", "--track", "-c", "work", "origin/main"]);
    repo.write("a.txt", "changed\n");
    repo.write("b[1].txt", "b\n");
    repo.write("b1.txt", "not this one\n");
    repo.git(&["add", "b1.txt"]);

    let context = commit_context(&here, Some(&["b[1].txt".into()]))
        .unwrap()
        .unwrap();
    assert!(context.summary.contains("b[1].txt") && !context.summary.contains("b1.txt"));
    assert_eq!(repo.git(&["diff", "--cached", "--name-only"]), "b1.txt");

    let paths = ["b[1].txt".to_owned()];
    let made = commit(&here, "# Add b\n\nBody", Some(&paths), Some("work"))
        .unwrap()
        .unwrap();
    assert_eq!(made.subject, "# Add b");
    assert_eq!(
        repo.git(&["show", "--name-only", "--format=", "HEAD"]),
        "b[1].txt"
    );
    // What was staged before still is.
    assert_eq!(repo.git(&["diff", "--cached", "--name-only"]), "b1.txt");
    assert!(commit(&here, "x", Some(&paths), None).unwrap().is_none());
    assert!(commit(&here, "x", None, Some("main")).is_err());

    commit(&here, "The rest", None, None).unwrap().unwrap();
    assert!(commit(&here, "Nothing", None, None).unwrap().is_none());
    let main = repo.git(&["ls-remote", "origin", "refs/heads/main"]);
    let pushed = push(&here, "work", &AtomicBool::new(false)).unwrap();
    assert!(pushed.is_new_upstream && !pushed.is_up_to_date);
    assert_eq!(pushed.upstream, "origin/work");
    assert_eq!(repo.git(&["ls-remote", "origin", "refs/heads/main"]), main);
    assert!(
        push(&here, "work", &AtomicBool::new(false))
            .unwrap()
            .is_up_to_date
    );

    let context = pull_request_context(&here, None).unwrap();
    assert_eq!(context.base, "main");
    assert!(context.commits.contains("- The rest") && context.patch.contains("+changed"));
}

#[test]
fn a_push_that_would_need_force_is_refused() {
    let repo = Repo::new();
    let here = repo.here();
    repo.write("a.txt", "theirs\n");
    commit(&here, "Theirs", None, None).unwrap().unwrap();
    push(&here, "main", &AtomicBool::new(false)).unwrap();
    repo.git(&["reset", "-q", "--hard", "HEAD~1"]);
    let pulled = pull(&here).unwrap();
    assert!(!pulled.is_up_to_date);
    assert!(pull(&here).unwrap().is_up_to_date);
    repo.git(&["reset", "-q", "--hard", "HEAD~1"]);
    repo.write("a.txt", "mine\n");
    commit(&here, "Mine", None, None).unwrap().unwrap();
    assert!(
        push(&here, "main", &AtomicBool::new(false))
            .unwrap_err()
            .contains("Pull them first")
    );
    assert!(pull(&here).unwrap_err().contains("commits of their own"));
}

#[test]
fn conflicts_are_never_committed() {
    let repo = Repo::new();
    let here = repo.here();
    repo.git(&["switch", "-qc", "other"]);
    repo.write("a.txt", "other\n");
    commit(&here, "Other", None, None).unwrap().unwrap();
    repo.git(&["switch", "-q", "main"]);
    repo.write("a.txt", "main\n");
    commit(&here, "Main", None, None).unwrap().unwrap();
    assert!(
        !run(&here, &["merge", "other"], READ_TIMEOUT, None)
            .unwrap()
            .success()
    );
    assert!(
        commit(&here, "x", None, None)
            .unwrap_err()
            .contains("conflicts")
    );
}

#[test]
fn makes_lists_and_switches_branches() {
    let repo = Repo::new();
    let here = repo.here();
    repo.write("a.txt", "wip\n");
    let branch = feature_branch(&here, "feat/x", Some("main")).unwrap();
    assert_eq!(branch, "feat/x");
    assert_eq!(
        fs::read_to_string(Path::new(&here).join("a.txt")).unwrap(),
        "wip\n"
    );
    commit(&here, "Wip", None, None).unwrap().unwrap();
    // The name is taken now.
    assert_eq!(feature_branch(&here, "feat/x", None).unwrap(), "feat/x-2");

    create_branch(&here, "plain").unwrap();
    assert_eq!(
        repo.git(&["rev-parse", "plain"]),
        repo.git(&["rev-parse", "main"])
    );
    assert_eq!(current_branch(&here).as_deref(), Some("feat/x-2"));
    for bad in ["--orphan", "a..b", ""] {
        assert!(create_branch(&here, bad).is_err());
        assert!(switch_to(&here, bad).is_err());
    }

    repo.git(&["push", "-q", "origin", "feat/x:only-there"]);
    assert_eq!(
        switch_to(&here, "origin/only-there").unwrap().as_deref(),
        Some("only-there")
    );
    switch_to(&here, "main").unwrap();
    // The one here is used instead of making another.
    assert_eq!(
        switch_to(&here, "origin/only-there").unwrap().as_deref(),
        Some("only-there")
    );
    assert!(switch_to(&here, "origin/missing").is_err());

    let list = references(&here).unwrap().unwrap().refs;
    let find = |name: &str| list.iter().find(|one| one.name == name).unwrap();
    assert!(find("only-there").is_current);
    assert_eq!(
        find("only-there").upstream.as_deref(),
        Some("refs/remotes/origin/only-there")
    );
    assert_eq!(find("only-there").worktree.as_deref(), Some(here.as_str()));
    assert!(find("main").is_default && find("origin/main").is_default);
    assert_eq!(find("origin/main").remote.as_deref(), Some("origin"));
    assert!(!list.iter().any(|one| one.name.ends_with("HEAD")));
}

#[test]
fn a_repository_without_commits_works() {
    let folder = tempfile::tempdir().unwrap();
    let here = folder.path().canonicalize().unwrap();
    let here = here.to_str().unwrap();
    must(here, &["init", "-qb", "main"], READ_TIMEOUT, None).unwrap();
    fs::write(folder.path().join("a.txt"), "a\n").unwrap();
    let found = status(here).unwrap().unwrap();
    assert!(found.head_sha.is_none());
    assert_eq!(found.insertions, 1);
    assert_eq!(references(here).unwrap().unwrap().refs.len(), 1);
    let sources = diffs(here, &request(&[Kind::WorkingTree, Kind::BranchRange])).unwrap();
    assert_eq!(sources[0].files.len(), 1);
    assert!(sources[1].files.is_empty());
    assert!(commit_context(here, None).unwrap().is_some());
    feature_branch(here, "feat/a", Some("main")).unwrap();
}

#[test]
fn compares_the_checkout_its_branch_and_a_commit() {
    let repo = Repo::new();
    let here = repo.here();
    repo.git(&["switch", "-qc", "work"]);
    repo.write("b.txt", "b\n");
    let made = commit(&here, "Add b", None, None).unwrap().unwrap();
    repo.write("a.txt", "one\nchanged\n");
    repo.write("c.txt", "c\n");
    let index = fs::read(Path::new(&here).join(".git/index")).unwrap();

    let sources = diffs(&here, &request(&[Kind::WorkingTree, Kind::BranchRange])).unwrap();
    let paths = |at: usize| -> Vec<&str> {
        sources[at]
            .files
            .iter()
            .map(|file| file.path.as_str())
            .collect()
    };
    assert_eq!(paths(0), ["a.txt", "c.txt"]);
    assert_eq!(paths(1), ["a.txt", "b.txt", "c.txt"]);
    assert_eq!(sources[0].files[1].change, Change::New);
    assert_eq!(sources[1].base.as_deref(), Some("origin/main"));
    assert_eq!(sources[1].head.as_deref(), Some("work"));
    assert!(sources[0].diff.contains("+changed") && !sources[0].is_cut);
    assert_eq!(
        fs::read(Path::new(&here).join(".git/index")).unwrap(),
        index
    );

    let lists = |repo: &Repo| {
        let request = Request {
            lists_only: true,
            ..request(&[Kind::WorkingTree])
        };
        diffs(&repo.here(), &request).unwrap().remove(0)
    };
    let before = lists(&repo);
    assert!(before.diff.is_empty() && before.files.len() == 2);
    assert_eq!(before.hash, lists(&repo).hash);
    repo.write("a.txt", "one\nCHANGED\n");
    assert_ne!(before.hash, lists(&repo).hash);

    let one = Request {
        commit: Some(made.sha[..8].to_owned()),
        ..request(&[Kind::Commit])
    };
    let source = diffs(&here, &one).unwrap().remove(0);
    assert_eq!(source.commit.as_ref(), Some(&made.sha));
    assert_eq!(source.subject.as_deref(), Some("Add b"));
    assert_eq!(source.files.len(), 1);

    let only = Request {
        paths: vec!["c.txt".into()],
        ..request(&[Kind::WorkingTree])
    };
    assert_eq!(diffs(&here, &only).unwrap()[0].files.len(), 1);

    let list = commits(&here, None).unwrap().commits;
    assert_eq!(list.len(), 1);
    assert_eq!(
        (&list[0].sha, list[0].subject.as_str()),
        (&made.sha, "Add b")
    );
    assert!(commits(&here, Some("--all".into())).is_err());
}

#[test]
fn reads_both_sides_of_a_file_and_nothing_else() {
    let repo = Repo::new();
    let here = repo.here();
    repo.write("a.txt", "now\n");
    repo.write(".gitignore", ".env\n");
    repo.write(".env", "KEY=1\n");
    fs::write(repo.base.join("outside.txt"), "outside").unwrap();
    std::os::unix::fs::symlink(&repo.base, Path::new(&here).join("link")).unwrap();
    let ask = |change, path: &str| {
        contents(
            &here,
            &FileRequest {
                kind: Kind::WorkingTree,
                change,
                base: Some("HEAD".into()),
                head: None,
                old_path: path.into(),
                new_path: path.into(),
            },
        )
    };
    let both = ask(Change::Edited, "a.txt").unwrap();
    assert_eq!(
        (both.before.as_str(), both.after.as_str()),
        ("one\ntwo\n", "now\n")
    );
    repo.write("app/.env", "KEY=2\n");
    std::os::unix::fs::symlink("app", Path::new(&here).join("current")).unwrap();
    std::os::unix::fs::symlink(".git", Path::new(&here).join("own")).unwrap();
    // Another repository in this one, as a submodule is.
    repo.write("module/.gitignore", ".env\n");
    repo.write("module/.env", "KEY=3\n");
    must(
        &format!("{here}/module"),
        &["init", "-q"],
        READ_TIMEOUT,
        None,
    )
    .unwrap();
    for path in [
        "app/.env",
        "current/.env",
        "own/config",
        "module/.env",
        "../outside.txt",
        "link/outside.txt",
        ".git/config",
        ".GIT/config",
        ".env",
        "/etc/hosts",
    ] {
        assert!(ask(Change::New, path).is_err(), "{path}");
    }
}

#[test]
fn reads_lists_and_cuts_between_files() {
    let files = parse_files(
        ":100644 100644 a b R090\0old.ts\0new.ts\0:100644 000000 a 0 D\0gone.ts\x003\t1\t\0old.ts\0new.ts\0-\t-\tgone.ts\0",
    );
    assert_eq!(files[0].change, Change::RenameChanged);
    assert_eq!(files[0].previous_path.as_deref(), Some("old.ts"));
    assert_eq!((files[0].additions, files[0].deletions), (3, 1));
    assert_eq!(files[1].change, Change::Deleted);

    let first = "diff --git a/a b/a\n+a\n";
    let patch = format!("{first}diff --git a/b b/b\n+ñññññññ\n");
    assert_eq!(cut_patch(patch.clone(), 45), (first.to_owned(), true));
    assert_eq!(cut_patch(patch.clone(), 1000), (patch, false));
}

#[test]
fn a_repository_of_the_home_folder_is_never_used() {
    let folder = tempfile::tempdir().unwrap();
    let home = folder.path().join("me");
    fs::create_dir_all(home.join("app")).unwrap();
    assert!(holds_home(&home, Some(&home)));
    assert!(holds_home(folder.path(), Some(&home)));
    assert!(!holds_home(&home.join("app"), Some(&home)));
    assert!(!holds_home(&home, None));
}

#[test]
fn commits_files_whose_rename_or_removal_is_staged() {
    let repo = Repo::new();
    let here = repo.here();
    repo.write("gone.txt", "gone\n");
    repo.write("later.txt", "later\n");
    commit(&here, "More", None, None).unwrap().unwrap();
    repo.git(&["mv", "a.txt", "b.txt"]);
    repo.git(&["rm", "-q", "gone.txt"]);
    fs::remove_file(Path::new(&here).join("later.txt")).unwrap();
    let paths = ["a.txt", "b.txt", "gone.txt", "later.txt"].map(str::to_owned);
    commit(&here, "Move", Some(&paths), None).unwrap().unwrap();
    assert_eq!(repo.git(&["ls-files"]), "b.txt");
    assert_eq!(repo.git(&["status", "--porcelain"]), "");

    // With nothing left to add, a removal alone is still committed.
    repo.git(&["rm", "-q", "b.txt"]);
    commit(&here, "Remove", Some(&["b.txt".into()]), None)
        .unwrap()
        .unwrap();
    assert_eq!(repo.git(&["ls-files"]), "");
}

#[test]
fn commits_the_removal_of_a_file_that_stays_in_the_folder() {
    let repo = Repo::new();
    let here = repo.here();
    repo.write("secret.txt", "s\n");
    commit(&here, "Secret", None, None).unwrap().unwrap();
    repo.git(&["rm", "-q", "--cached", "secret.txt"]);
    repo.write(".gitignore", "secret.txt\n");
    let paths = [".gitignore", "secret.txt"].map(str::to_owned);
    commit(&here, "Forget", Some(&paths), None)
        .unwrap()
        .unwrap();
    assert_eq!(
        repo.git(&["ls-tree", "--name-only", "HEAD"]),
        ".gitignore\na.txt"
    );
    assert!(Path::new(&here).join("secret.txt").is_file());
    assert_eq!(repo.git(&["status", "--porcelain"]), "");

    // Git would take the file as it is, or everything that is staged.
    repo.git(&["rm", "-q", "--cached", "a.txt"]);
    repo.write("other.txt", "o\n");
    repo.git(&["add", "other.txt"]);
    let paths = ["a.txt".to_owned()];
    assert!(
        commit(&here, "x", Some(&paths), None)
            .unwrap_err()
            .contains("other.txt")
    );
    assert_eq!(repo.git(&["log", "-1", "--format=%s"]), "Forget");
}

#[test]
fn a_refused_commit_leaves_what_was_staged() {
    use std::os::unix::fs::PermissionsExt;
    let repo = Repo::new();
    let here = repo.here();
    let hook = repo.base.join("hooks/pre-commit");
    fs::create_dir(repo.base.join("hooks")).unwrap();
    fs::write(&hook, "#!/bin/sh\necho no >&2\nexit 1\n").unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    repo.git(&["config", "core.hooksPath", "../hooks"]);
    repo.write("a.txt", "staged\n");
    repo.git(&["add", "a.txt"]);
    repo.write("a.txt", "not staged\n");
    let paths = ["a.txt".to_owned()];
    for paths in [None, Some(&paths[..])] {
        assert!(commit(&here, "x", paths, None).unwrap_err().contains("no"));
        assert_eq!(repo.git(&["show", ":a.txt"]), "staged");
        assert!(!Path::new(&here).join(".git/index.lock").exists());
    }
}

#[test]
fn a_branch_from_a_fork_is_pushed_there() {
    let repo = Repo::new();
    let here = repo.here();
    repo.git(&["init", "-q", "--bare", "-b", "main", "../fork"]);
    let fork = repo.base.join("fork").to_str().unwrap().to_owned();
    // As `gh pr checkout` leaves it, here with the fork's own main.
    repo.git(&["switch", "-qc", "theirs"]);
    repo.git(&["push", "-q", &fork, "theirs:main"]);
    repo.git(&["config", "branch.theirs.remote", &fork]);
    repo.git(&["config", "branch.theirs.merge", "refs/heads/main"]);
    repo.write("a.txt", "fixed\n");
    let made = commit(&here, "Fix", None, None).unwrap().unwrap();
    let pushed = push(&here, "theirs", &AtomicBool::new(false)).unwrap();
    assert_eq!(
        (pushed.upstream.as_str(), pushed.is_new_upstream),
        ("main", false)
    );
    assert!(
        repo.git(&["ls-remote", &fork, "main"])
            .starts_with(&made.sha)
    );
    assert_eq!(repo.git(&["ls-remote", "origin", "theirs"]), "");
    assert_eq!(repo.git(&["config", "branch.theirs.remote"]), fork);
}

#[test]
fn a_branch_is_never_pushed_to_the_one_it_started_from() {
    let repo = Repo::new();
    let here = repo.here();
    repo.git(&["push", "-q", "origin", "main:develop"]);
    repo.git(&["fetch", "-q"]);
    let develop = repo.git(&["ls-remote", "origin", "develop"]);
    // Git follows develop from here on.
    repo.git(&["checkout", "-q", "-b", "feature", "origin/develop"]);
    repo.write("a.txt", "feature\n");
    commit(&here, "Feature", None, None).unwrap().unwrap();
    assert_eq!(head_for(&here, "feature"), "feature");
    let pushed = push(&here, "feature", &AtomicBool::new(false)).unwrap();
    assert_eq!(pushed.upstream, "origin/feature");
    assert_eq!(repo.git(&["ls-remote", "origin", "develop"]), develop);

    // Unless that is how the person has git push.
    repo.git(&["checkout", "-q", "-b", "topic", "origin/develop"]);
    repo.git(&["config", "push.default", "upstream"]);
    repo.write("a.txt", "topic\n");
    commit(&here, "Topic", None, None).unwrap().unwrap();
    let pushed = push(&here, "topic", &AtomicBool::new(false)).unwrap();
    assert_eq!(pushed.upstream, "origin/develop");
    assert_ne!(repo.git(&["ls-remote", "origin", "develop"]), develop);
}

#[test]
fn pushing_somewhere_else_keeps_what_a_branch_pulls_from() {
    let repo = Repo::new();
    let here = repo.here();
    repo.git(&["init", "-q", "--bare", "-b", "main", "../fork"]);
    repo.git(&["remote", "add", "fork", "../fork"]);
    repo.git(&["config", "remote.pushDefault", "fork"]);
    repo.git(&["switch", "-q", "--track", "-c", "work", "origin/main"]);
    repo.write("a.txt", "work\n");
    commit(&here, "Work", None, None).unwrap().unwrap();
    let pushed = push(&here, "work", &AtomicBool::new(false)).unwrap();
    assert_eq!(
        (pushed.upstream.as_str(), pushed.is_new_upstream),
        ("fork/work", false)
    );
    assert_eq!(repo.git(&["config", "branch.work.remote"]), "origin");
    assert_ne!(repo.git(&["ls-remote", "fork", "work"]), "");

    repo.git(&[
        "remote",
        "set-url",
        "origin",
        "https://github.com/team/app.git",
    ]);
    repo.git(&["remote", "set-url", "fork", "git@github.com:me/app.git"]);
    assert_eq!(head_for(&here, "work"), "me:work");
    repo.git(&["config", "--unset", "remote.pushDefault"]);
    assert_eq!(head_for(&here, "work"), "work");
}

#[test]
fn reads_who_has_a_repository() {
    for (address, owner) in [
        ("https://github.com/me/app.git", Some("me")),
        ("git@github.com:me/app.git", Some("me")),
        ("ssh://git@github.com/me/app/", Some("me")),
        ("../remote", None),
    ] {
        assert_eq!(owner_of(address), owner, "{address}");
    }
}

#[test]
fn a_canceled_push_sends_nothing() {
    let repo = Repo::new();
    repo.git(&["switch", "-qc", "work"]);
    let error = push(&repo.here(), "work", &AtomicBool::new(true)).unwrap_err();
    assert_eq!(error, "Canceled.");
    assert_eq!(repo.git(&["ls-remote", "origin", "work"]), "");
}
