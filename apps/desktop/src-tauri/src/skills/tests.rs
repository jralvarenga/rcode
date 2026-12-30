use super::*;
use std::{fs, process::Command};
use tempfile::TempDir;

/// A computer with Claude and Codex, and a repository of skills.
struct Setup {
    root: TempDir,
    store: Store,
}

impl Setup {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let home = root.path().join("home");
        fs::create_dir_all(&home).unwrap();
        for name in ["claude", "codex"] {
            let path = home.join(name);
            fs::write(&path, "#!/bin/sh\n").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
        let env = Environment::fixture(&home);
        let store = Store::new(env, root.path().join("data/skills.json"), "file");
        let setup = Self { root, store };
        fs::create_dir_all(setup.repository()).unwrap();
        setup.git(&["init", "--quiet", "-b", "main"]);
        setup.publish("skills/alpha", "alpha", "One");
        setup.publish("skills/beta", "beta", "One");
        setup
    }

    fn repository(&self) -> PathBuf {
        self.root.path().join("repository")
    }

    fn url(&self) -> String {
        self.repository().display().to_string()
    }

    fn git(&self, args: &[&str]) {
        let status = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@localhost"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(self.repository())
            .status()
            .unwrap();
        assert!(status.success());
    }

    fn publish(&self, path: &str, name: &str, description: &str) {
        let folder = self.repository().join(path);
        fs::create_dir_all(folder.join("scripts")).unwrap();
        let text = format!("---\nname: {name}\ndescription: {description}\n---\n# {name}\n");
        fs::write(folder.join("SKILL.md"), text).unwrap();
        fs::write(folder.join("scripts/run.sh"), "echo hi\n").unwrap();
        self.git(&["add", "."]);
        self.git(&["commit", "--quiet", "-m", "Publish"]);
    }

    fn add(&self, name: &str) {
        self.store
            .install(&self.url(), None, &[name.to_owned()])
            .unwrap();
    }

    fn home(&self, path: &str) -> PathBuf {
        self.root.path().join("home").join(path)
    }

    fn status(&self, name: &str) -> Option<Status> {
        let skills = self.store.list().unwrap().skills;
        Some(skills.iter().find(|skill| skill.name == name)?.status)
    }

    fn has(&self, path: &str) -> bool {
        self.home(path).symlink_metadata().is_ok()
    }
}

fn wanted(source: &str) -> Wanted {
    Wanted {
        description: "Theirs".into(),
        source: source.into(),
        commit: "a".repeat(40),
    }
}

fn synced(name: &str, source: &str) -> BTreeMap<String, Wanted> {
    BTreeMap::from([(name.to_owned(), wanted(source))])
}

#[test]
fn a_skill_reaches_the_computer_and_every_agent_on_it() {
    let setup = Setup::new();
    setup.add("alpha");
    assert!(setup.home(".agents/skills/alpha/scripts/run.sh").is_file());
    assert!(setup.home(".claude/skills/alpha/SKILL.md").is_file());
    let skills = setup.store.list().unwrap().skills;
    assert_eq!(skills.len(), 1);
    assert_eq!(skills[0].status, Status::Installed);
    assert_eq!(skills[0].wanted.description, "One");
    assert_eq!(skills[0].agents, [ProviderId::Openai, ProviderId::Claude]);
}

#[test]
fn removing_one_takes_it_from_everywhere_and_leaves_the_rest() {
    let setup = Setup::new();
    setup.add("alpha");
    setup.add("beta");
    setup.store.remove("alpha").unwrap();
    assert!(!setup.has(".agents/skills/alpha"));
    assert!(!setup.has(".claude/skills/alpha"));
    assert_eq!(setup.status("alpha"), None);
    assert_eq!(setup.status("beta"), Some(Status::Installed));
}

#[test]
fn skills_rcode_didnt_add_are_listed_and_never_touched() {
    let setup = Setup::new();
    let mine = setup.home(".claude/skills/alpha");
    fs::create_dir_all(&mine).unwrap();
    fs::write(mine.join("SKILL.md"), "---\nname: alpha\n---\nMine").unwrap();

    let error = setup
        .store
        .install(&setup.url(), None, &["beta".into(), "alpha".into()])
        .unwrap_err();
    assert!(error.contains("already has a skill named alpha"), "{error}");
    assert!(!setup.has(".agents/skills/beta"));

    setup.store.remove("alpha").unwrap();
    assert!(mine.join("SKILL.md").is_file());
    let found = setup.store.list().unwrap().found;
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].agents, [ProviderId::Claude]);
    let offered = setup.store.look(&setup.url()).unwrap().skills;
    assert!(offered[0].is_taken && !offered[1].is_taken);
}

#[test]
fn one_from_another_computer_waits_until_its_allowed() {
    let setup = Setup::new();
    let theirs = "https://github.com/octocat/skills.git";
    setup.store.sync(synced("gamma", theirs), &[]).unwrap();
    assert_eq!(setup.status("gamma"), Some(Status::Waiting));
    assert!(!setup.has(".agents/skills/gamma"));
}

#[test]
fn a_synced_skill_cant_name_a_folder_or_a_command() {
    let setup = Setup::new();
    let good = "https://github.com/octocat/skills.git";
    setup.store.sync(synced("../evil", good), &[]).unwrap();
    setup.store.sync(synced("evil", "ext::sh"), &[]).unwrap();
    let mut other = synced("evil", good);
    other.get_mut("evil").unwrap().commit = "--upload-pack=x".into();
    setup.store.sync(other, &[]).unwrap();
    assert!(setup.store.list().unwrap().skills.is_empty());
}

#[test]
fn removing_one_elsewhere_removes_it_here() {
    let setup = Setup::new();
    setup.add("alpha");
    setup
        .store
        .sync(BTreeMap::new(), &["alpha".into()])
        .unwrap();
    assert_eq!(setup.status("alpha"), None);
    assert!(!setup.has(".agents/skills/alpha"));
    assert!(!setup.has(".claude/skills/alpha"));
}

#[test]
fn files_changed_here_are_never_lost_to_another_computer_or_an_update() {
    let setup = Setup::new();
    setup.add("alpha");
    let file = setup.home(".agents/skills/alpha/SKILL.md");
    fs::write(&file, "---\nname: alpha\n---\nMine").unwrap();
    assert_eq!(setup.status("alpha"), Some(Status::Changed));

    let update = setup.store.install(&setup.url(), None, &["alpha".into()]);
    assert!(update.unwrap_err().contains("You changed the files"));

    setup
        .store
        .sync(BTreeMap::new(), &["alpha".into()])
        .unwrap();
    assert!(fs::read_to_string(&file).unwrap().contains("Mine"));
    let skills = setup.store.list().unwrap();
    assert!(skills.skills.is_empty());
    assert_eq!(skills.found.len(), 1);
}

#[test]
fn an_update_replaces_the_files_and_a_commit_brings_the_old_ones_back() {
    let setup = Setup::new();
    setup.add("alpha");
    let first = setup.store.read().unwrap()["alpha"].wanted.commit.clone();
    fs::remove_file(setup.repository().join("skills/alpha/scripts/run.sh")).unwrap();
    fs::write(
        setup.repository().join("skills/alpha/SKILL.md"),
        "---\nname: alpha\ndescription: Two\n---\n",
    )
    .unwrap();
    setup.git(&["commit", "--quiet", "-am", "Change"]);

    setup.add("alpha");
    assert_eq!(
        setup.store.read().unwrap()["alpha"].wanted.description,
        "Two"
    );
    assert!(!setup.has(".agents/skills/alpha/scripts"));

    setup.git(&["config", "uploadpack.allowAnySHA1InWant", "true"]);
    setup
        .store
        .install(&setup.url(), Some(&first), &["alpha".into()])
        .unwrap();
    assert!(setup.home(".claude/skills/alpha/scripts/run.sh").is_file());
}

#[test]
fn a_newer_version_from_another_computer_waits_too() {
    let setup = Setup::new();
    setup.add("alpha");
    let source = "https://github.com/octocat/skills.git";
    setup.store.sync(synced("alpha", source), &[]).unwrap();
    assert_eq!(setup.status("alpha"), Some(Status::UpdateWaiting));
    assert!(setup.home(".agents/skills/alpha/SKILL.md").is_file());
}

#[test]
fn an_agent_installed_later_gets_the_skills_too() {
    let setup = Setup::new();
    fs::remove_file(setup.home("claude")).unwrap();
    let store = |setup: &Setup| {
        let env = Environment::fixture(&setup.home(""));
        Store::new(env, setup.store.file.clone(), "file")
    };
    store(&setup)
        .install(&setup.url(), None, &["alpha".into()])
        .unwrap();
    assert!(!setup.has(".claude"));

    fs::copy(setup.home("codex"), setup.home("claude")).unwrap();
    store(&setup).link_all();
    assert!(setup.home(".claude/skills/alpha/SKILL.md").is_file());
}

#[test]
fn a_folder_deleted_by_hand_shows_as_missing_and_can_come_back() {
    let setup = Setup::new();
    setup.add("alpha");
    fs::remove_dir_all(setup.home(".agents/skills/alpha")).unwrap();
    assert_eq!(setup.status("alpha"), Some(Status::Missing));
    setup.add("alpha");
    assert_eq!(setup.status("alpha"), Some(Status::Installed));
    assert!(setup.home(".claude/skills/alpha/SKILL.md").is_file());
}

#[test]
fn reads_descriptions_however_they_are_written() {
    let folder = tempfile::tempdir().unwrap();
    let read = |front: &str| {
        let text = format!("---\n{front}\n---\nBody\ndescription: no\n");
        fs::write(folder.path().join("SKILL.md"), text).unwrap();
        source::read_skill(folder.path()).unwrap().1
    };
    assert_eq!(read("name: a\ndescription: Plain: text"), "Plain: text");
    assert_eq!(
        read("name: a\ndescription: \"Say \\\"hi\\\"\""),
        "Say \"hi\""
    );
    assert_eq!(
        read("name: a\ndescription: >-\n  One\n  two\nother: x"),
        "One two"
    );
    assert_eq!(read("name: a"), "");
}

#[test]
fn a_skill_can_be_read_before_its_installed() {
    let setup = Setup::new();
    let offered = setup.store.look(&setup.url()).unwrap().skills;
    let alpha = &offered[0].contents;
    assert_eq!(alpha.text, "# alpha");
    assert_eq!(alpha.files, ["scripts/run.sh"]);
    assert!(!alpha.is_cut);
}

#[test]
fn what_else_the_front_matter_says_is_shown() {
    let folder = tempfile::tempdir().unwrap();
    let text = "---\nname: a\ndescription: >-\n  b\nallowed-tools: Bash\n---\n<!-- hidden -->";
    fs::write(folder.path().join("SKILL.md"), text).unwrap();
    assert_eq!(super::source::read_contents(folder.path()).text, text);
}

#[test]
fn front_matter_is_only_left_out_when_all_of_it_is_shown_elsewhere() {
    let folder = tempfile::tempdir().unwrap();
    let read = |front: &str| {
        let text = format!("---\n{front}\n---\nBody");
        fs::write(folder.path().join("SKILL.md"), &text).unwrap();
        (super::source::read_contents(folder.path()).text, text)
    };
    for front in [
        "name: a\ndescription: b",
        "name: \"a\"\ndescription: >-\n  b\n  c",
    ] {
        assert_eq!(read(front).0, "Body", "{front}");
    }
    for front in [
        format!("name: a\ndescription: {}", "b".repeat(1025)),
        "name: a\ndescription: b\ndescription: c".to_owned(),
        "name: a\n  more\ndescription: b".to_owned(),
        "name: not a name\ndescription: b".to_owned(),
        "name: a\ndescription: > c\n  b".to_owned(),
        "name: a\n# c\ndescription: b".to_owned(),
    ] {
        let (shown, text) = read(&front);
        assert_eq!(shown, text);
    }
}

#[test]
fn a_long_skill_says_that_it_goes_on() {
    let folder = tempfile::tempdir().unwrap();
    fs::write(folder.path().join("SKILL.md"), "é".repeat(70 * 1024)).unwrap();
    let contents = super::source::read_contents(folder.path());
    assert!(contents.is_cut);
    assert_eq!(contents.text.chars().count(), 64 * 1024);
}

#[test]
fn what_a_skills_own_scripts_leave_behind_isnt_a_change() {
    let setup = Setup::new();
    setup.add("alpha");
    for path in ["scripts/__pycache__/a.pyc", "node_modules/b/index.js"] {
        let file = setup.home(".agents/skills/alpha").join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, "x").unwrap();
    }
    assert_eq!(setup.status("alpha"), Some(Status::Installed));
    setup.add("alpha");
    setup
        .store
        .sync(BTreeMap::new(), &["alpha".into()])
        .unwrap();
    assert!(!setup.has(".agents/skills/alpha"));
}

#[cfg(unix)]
#[test]
fn claude_can_share_the_folder_of_the_other_agents() {
    let setup = Setup::new();
    fs::create_dir_all(setup.home(".agents/skills")).unwrap();
    fs::create_dir_all(setup.home(".claude")).unwrap();
    std::os::unix::fs::symlink(setup.home(".agents/skills"), setup.home(".claude/skills")).unwrap();
    setup.add("alpha");
    let skills = setup.store.list().unwrap();
    assert_eq!(
        skills.skills[0].agents,
        [ProviderId::Openai, ProviderId::Claude]
    );
    assert!(skills.found.is_empty());
    setup.store.remove("alpha").unwrap();
    assert!(!setup.has(".agents/skills/alpha"));
    assert!(setup.has(".claude/skills"));
}

#[test]
fn every_skill_is_installed_when_claude_cant_get_them() {
    let setup = Setup::new();
    fs::create_dir_all(setup.home(".claude")).unwrap();
    fs::write(setup.home(".claude/skills"), "").unwrap();
    let names = ["alpha".to_owned(), "beta".to_owned()];
    let error = setup.store.install(&setup.url(), None, &names).unwrap_err();
    assert!(
        error.contains("alpha couldn't be given to Claude"),
        "{error}"
    );
    setup.store.link_all();
    for skill in setup.store.list().unwrap().skills {
        assert_eq!(skill.status, Status::Installed);
        assert_eq!(skill.agents, [ProviderId::Openai]);
    }
    assert_eq!(setup.status("beta"), Some(Status::Installed));
}

#[test]
fn only_what_was_installed_from_a_repository_counts_as_added() {
    let setup = Setup::new();
    let other = "https://github.com/octocat/skills.git";
    setup.add("beta");
    setup.store.sync(synced("alpha", other), &[]).unwrap();
    let offered = setup.store.look(&setup.url()).unwrap().skills;
    assert_eq!(offered[0].added_from.as_deref(), Some(other));
    assert!(!offered[0].is_added && !offered[0].is_taken);
    assert!(offered[1].is_added && offered[1].added_from.is_none());

    // One that waits, from the same repository, can be installed there.
    let here = Wanted {
        source: setup.url(),
        ..wanted(other)
    };
    let saved = Saved {
        wanted: here,
        installed: None,
    };
    setup
        .store
        .write(&BTreeMap::from([("alpha".to_owned(), saved)]))
        .unwrap();
    let offered = setup.store.look(&setup.url()).unwrap().skills;
    assert!(!offered[0].is_added && !offered[0].is_taken && offered[0].added_from.is_none());
}
