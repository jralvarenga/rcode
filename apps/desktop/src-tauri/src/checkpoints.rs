//! Copies of a worktree from before each message, to rewind its files to one
//! (FR-CH-1), after T3 Code's checkpoints.
//!
//! A copy is a commit that only a ref under `refs/rcode/checkpoints` holds, in
//! the repository of the worktree. Neither its branches nor its index change.
//! Files git ignores are never copied, changed or deleted. The commit names
//! its worktree, since the refs are shared by every worktree of the repository.
use crate::{
    workspaces::{blocking, git, git_error, run_git},
    worktrees::{PAUSED, real},
};
use serde::Serialize;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tempfile::TempDir;

/// The message waits for its copy, so a worktree that takes longer has none.
const SAVE_TIMEOUT: Duration = Duration::from_secs(15);
const RESTORE_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const REFS: &str = "refs/rcode/checkpoints";

/// Whether the files can go back to before a message.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CheckpointState {
    Ready,
    /// There is no copy from before that message.
    Missing,
    /// It isn't a worktree, but the project's own checkout.
    MainCheckout,
    /// Another chat works there too, and would lose its changes.
    Shared,
}

/// Copies the files of a chat's worktree right before a message is sent. Does
/// nothing in the project's own checkout. `replaces` is the message this one
/// tries again, whose copy it takes over.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_checkpoint(
    folder: String,
    chat_id: String,
    turn_id: String,
    replaces: Option<String>,
) -> Result<(), String> {
    blocking(move || save(&folder, &chat_id, &turn_id, replaces.as_deref())).await
}

/// `others` are the folders the other chats work in.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn checkpoint_state(
    folder: String,
    chat_id: String,
    turn_id: String,
    others: Vec<String>,
) -> Result<CheckpointState, String> {
    blocking(move || state(&folder, &reference(&chat_id, &turn_id)?, &others)).await
}

/// Puts every file back as it was before a message, or none of them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn restore_checkpoint(
    folder: String,
    chat_id: String,
    turn_id: String,
    others: Vec<String>,
) -> Result<(), String> {
    blocking(move || restore(&folder, &reference(&chat_id, &turn_id)?, &others)).await
}

/// Deletes the copies of these messages, or all of the chat's without any.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_checkpoints(
    folder: String,
    chat_id: String,
    turn_ids: Option<Vec<String>>,
) -> Result<(), String> {
    blocking(move || delete(&folder, &chat_id, turn_ids.as_deref())).await
}

/// The ids come from the page, so they are checked before they name a ref.
fn reference(chat: &str, turn: &str) -> Result<String, String> {
    let is_id = |id: &str| {
        !id.is_empty()
            && !id.starts_with('-')
            && id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-')
    };
    if is_id(chat) && is_id(turn) {
        Ok(format!("{REFS}/{chat}/{turn}"))
    } else {
        Err("This message can't be found.".into())
    }
}

/// The top folder of a worktree and its own git folder.
struct Checkout {
    root: String,
    git_folder: PathBuf,
    is_main: bool,
}

impl Checkout {
    /// What a checkpoint says about where it was made.
    fn label(&self) -> String {
        format!(
            "rcode checkpoint\n\n{}",
            real(Path::new(&self.root)).display()
        )
    }

    fn find(folder: &str) -> Result<Self, String> {
        let paths = read(
            folder,
            &[
                "rev-parse",
                "--path-format=absolute",
                "--show-toplevel",
                "--git-dir",
                "--git-common-dir",
            ],
        )?;
        let mut lines = paths.lines();
        let mut next = || lines.next().ok_or("Git's folder couldn't be found.");
        let (root, git_folder, common) = (next()?, next()?, next()?);
        Ok(Self {
            root: root.to_owned(),
            git_folder: git_folder.into(),
            is_main: real(Path::new(git_folder)) == real(Path::new(common)),
        })
    }
}

/// An index of our own, so the person's keeps what they staged.
struct Index<'a> {
    checkout: &'a Checkout,
    temporary: TempDir,
    timeout: Duration,
}

impl<'a> Index<'a> {
    fn open(checkout: &'a Checkout, timeout: Duration) -> Result<Self, String> {
        let temporary = tempfile::tempdir().map_err(|error| error.to_string())?;
        let index = Self {
            checkout,
            temporary,
            timeout,
        };
        // It knows which files haven't changed, so only the others are read.
        let theirs = checkout.git_folder.join("index");
        if theirs.is_file() {
            fs::copy(theirs, index.path()).map_err(|error| error.to_string())?;
        }
        Ok(index)
    }

    fn path(&self) -> PathBuf {
        self.temporary.path().join("index")
    }

    fn run(&self, args: &[&str]) -> Result<String, String> {
        let options = [
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "core.safecrlf=false",
            "-c",
            "advice.addEmbeddedRepo=false",
            // A submodule has a history of its own.
            "-c",
            "submodule.recurse=false",
            "-c",
            "user.name=rcode",
            "-c",
            "user.email=rcode@localhost",
        ];
        let args = [&options, args].concat();
        let result = run_git(self.timeout, &self.checkout.root, &args, Some(&self.path()))?;
        if result.success() {
            Ok(result.text())
        } else if result.stderr.is_empty() {
            Err("Git took too long.".into())
        } else {
            Err(git_error(&result))
        }
    }

    /// Records every file git doesn't ignore, and returns their tree.
    fn record(&self) -> Result<String, String> {
        self.run(&["add", "-A", "--", "."])?;
        Ok(self.run(&["write-tree"])?.trim().to_owned())
    }

    /// Makes the files those of a tree, from the ones this index has.
    fn write(&self, tree: &str) -> Result<(), String> {
        self.run(&["read-tree", "--reset", "-u", tree]).map(|_| ())
    }

    /// Refuses when going back would delete files git ignores, which were never
    /// copied: a folder that holds some, or a file, where `tree` has a file.
    fn spare_ignored(&self, now: &str, tree: &str) -> Result<(), String> {
        let ignored = self.run(&[
            "ls-files",
            "-z",
            "-o",
            "-i",
            "--exclude-standard",
            "--directory",
        ])?;
        if ignored.is_empty() {
            return Ok(());
        }
        let args = [
            "diff-tree",
            "-r",
            "-z",
            "--name-only",
            "--no-renames",
            "--diff-filter=AT",
            now,
            tree,
        ];
        let written = self.run(&args)?;
        let written: Vec<_> = written.split_terminator('\0').collect();
        let in_the_way = ignored.split_terminator('\0').find(|path| {
            written.iter().any(|written| {
                // A folder is listed with its slash.
                let inside = path
                    .strip_prefix(written)
                    .is_some_and(|rest| rest.starts_with('/'));
                let above = !path.ends_with('/')
                    && written
                        .strip_prefix(path)
                        .is_some_and(|rest| rest.starts_with('/'));
                inside || above
            })
        });
        match in_the_way {
            None => Ok(()),
            Some(path) => Err(format!(
                "No file was changed. Going back would delete {path}, which git ignores, so move it first."
            )),
        }
    }

    /// Forgets the files that the ignore rules of `tree` leave out and it
    /// doesn't have. They weren't copied, so they could have been there before,
    /// like an `.env` whose rule was removed since.
    fn keep_ignored(&self, now: &str, tree: &str) -> Result<(), String> {
        let compare = |filter: &str, paths: &[&str]| {
            let filter = format!("--diff-filter={filter}");
            let mut args = vec!["diff-tree", "-r", "-z", "--name-only", "--no-renames"];
            args.extend([filter.as_str(), now, tree, "--"]);
            args.extend(paths);
            self.run(&args)
        };
        let rules = [":(top,glob)**/.gitignore"];
        if compare("ADMT", &rules)?.is_empty() {
            return Ok(());
        }
        self.run(&["restore", "--source", tree, "--worktree", "--", rules[0]])?;
        let ignored = self.run(&["ls-files", "-z", "-c", "-i", "--exclude-standard"])?;
        let ignored: HashSet<_> = ignored.split_terminator('\0').collect();
        let leaving = compare("D", &[])?;
        let kept: String = leaving
            .split_terminator('\0')
            .filter(|path| ignored.contains(path))
            .map(|path| format!("{path}\0"))
            .collect();
        if kept.is_empty() {
            return Ok(());
        }
        let list = self.temporary.path().join("kept");
        fs::write(&list, kept).map_err(|error| error.to_string())?;
        let list = format!("--pathspec-from-file={}", list.display());
        self.run(&[
            "--literal-pathspecs",
            "rm",
            "-q",
            "-f",
            "--cached",
            &list,
            "--pathspec-file-nul",
        ])
        .map(|_| ())
    }
}

fn read(folder: &str, args: &[&str]) -> Result<String, String> {
    let result = git(folder, args)?;
    if result.success() {
        Ok(result.text())
    } else {
        Err(git_error(&result))
    }
}

fn exists(folder: &str, reference: &str) -> Result<bool, String> {
    Ok(git(folder, &["show-ref", "--verify", "--quiet", reference])?.success())
}

fn save(folder: &str, chat: &str, turn: &str, replaces: Option<&str>) -> Result<(), String> {
    let target = reference(chat, turn)?;
    let checkout = Checkout::find(folder)?;
    if checkout.is_main {
        return Ok(());
    }
    if let Some(earlier) = replaces {
        let earlier = reference(chat, earlier)?;
        if exists(folder, &earlier)? {
            read(folder, &["update-ref", &target, &earlier])?;
            read(folder, &["update-ref", "-d", &earlier])?;
        }
        // Without one, a copy from after the first try would say it's from before.
        return Ok(());
    }
    let index = Index::open(&checkout, SAVE_TIMEOUT)?;
    let tree = index.record()?;
    let commit = index.run(&["commit-tree", &tree, "-m", &checkout.label()])?;
    index
        .run(&["update-ref", &target, commit.trim()])
        .map(|_| ())
}

fn state(folder: &str, reference: &str, others: &[String]) -> Result<CheckpointState, String> {
    if !Path::new(folder).is_dir() {
        return Ok(CheckpointState::Missing);
    }
    let checkout = Checkout::find(folder)?;
    Ok(if checkout.is_main {
        CheckpointState::MainCheckout
    } else if is_shared(&checkout, others) {
        CheckpointState::Shared
    } else if exists(folder, reference)? && made_in(&checkout, reference)? {
        CheckpointState::Ready
    } else {
        CheckpointState::Missing
    })
}

/// Whether a checkpoint is of this worktree, and not of one the chat left.
fn made_in(checkout: &Checkout, reference: &str) -> Result<bool, String> {
    let message = read(&checkout.root, &["log", "-1", "--format=%B", reference])?;
    Ok(message.trim_end() == checkout.label())
}

/// Whether another chat works in the worktree, or in a folder around it.
fn is_shared(checkout: &Checkout, others: &[String]) -> bool {
    let root = real(Path::new(&checkout.root));
    others
        .iter()
        .map(|other| real(Path::new(other)))
        .any(|other| other.starts_with(&root) || root.starts_with(&other))
}

fn restore(folder: &str, reference: &str, others: &[String]) -> Result<(), String> {
    match state(folder, reference, others)? {
        CheckpointState::Ready => {}
        CheckpointState::Missing => {
            return Err("There is no copy of the files from before this message.".into());
        }
        CheckpointState::MainCheckout => {
            return Err("Files only go back in a chat that has its own worktree.".into());
        }
        CheckpointState::Shared => {
            return Err("Another chat works in this worktree too.".into());
        }
    }
    let checkout = Checkout::find(folder)?;
    let has = |name: &&str| checkout.git_folder.join(name).exists();
    if PAUSED.iter().any(has) {
        return Err("Finish or abort the merge or rebase in this worktree first.".into());
    }
    if has(&"index.lock") {
        return Err("Git is busy in this worktree. Try again in a moment.".into());
    }
    let tree = read(
        folder,
        &["rev-parse", "--verify", &format!("{reference}^{{tree}}")],
    )?;
    let tree = tree.trim();
    let index = Index::open(&checkout, RESTORE_TIMEOUT)?;
    let now = index.record()?;
    index.spare_ignored(&now, tree)?;
    let changed = index
        .keep_ignored(&now, tree)
        .and_then(|()| index.write(tree));
    if let Err(error) = changed {
        // The files it did change differ from the index, so those go back.
        return Err(match index.write(&now) {
            Ok(()) => format!("No file was changed. {error}"),
            Err(_) => format!("Some files couldn't be put back. {error}"),
        });
    }
    // What was staged is gone. The files are back, whatever git says to this.
    let _ = run_git(
        RESTORE_TIMEOUT,
        &checkout.root,
        &["-c", "core.hooksPath=/dev/null", "reset", "-q"],
        None,
    );
    Ok(())
}

fn delete(folder: &str, chat: &str, turns: Option<&[String]>) -> Result<(), String> {
    let references = match turns {
        Some(turns) => turns
            .iter()
            .map(|turn| reference(chat, turn))
            .collect::<Result<Vec<_>, _>>()?,
        None => {
            // Checked like any other, with a turn that is always fine.
            let any = reference(chat, "a")?;
            let all = any.strip_suffix('a').unwrap_or(&any);
            read(folder, &["for-each-ref", "--format=%(refname)", all])?
                .lines()
                .map(str::to_owned)
                .collect()
        }
    };
    for reference in references {
        // One that isn't there is just as good.
        read(folder, &["update-ref", "-d", &reference])?;
    }
    Ok(())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    struct Fixture {
        _root: TempDir,
        main: String,
        tree: String,
    }

    fn run(folder: &str, args: &[&str]) -> String {
        let options = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
        let args = [&options[..], &["-c", "commit.gpgsign=false"], args].concat();
        read(folder, &args).unwrap()
    }

    /// A repository with a worktree that has uncommitted work in it.
    fn fixture() -> Fixture {
        let root = tempfile::tempdir().unwrap();
        let path = |name: &str| root.path().join(name).to_string_lossy().into_owned();
        let (main, tree) = (path("main"), path("tree"));
        fs::create_dir(&main).unwrap();
        run(&main, &["init", "-q", "-b", "main"]);
        write(&main, "edited", "old\n");
        write(&main, "deleted", "here\n");
        write(&main, "same", "same\n");
        write(&main, ".gitignore", ".env\n");
        run(&main, &["add", "-A"]);
        run(&main, &["commit", "-qm", "a"]);
        run(&main, &["worktree", "add", "-q", "-b", "work", &tree]);
        write(&tree, "edited", "mine\n");
        write(&tree, "untracked", "mine\n");
        write(&tree, ".env", "KEY=1\n");
        Fixture {
            _root: root,
            main,
            tree,
        }
    }

    fn write(folder: &str, name: &str, text: &str) {
        let path = Path::new(folder).join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn text(folder: &str, name: &str) -> Option<String> {
        fs::read_to_string(Path::new(folder).join(name)).ok()
    }

    fn rewind(tree: &str, turn: &str) -> Result<(), String> {
        restore(tree, &reference("chat", turn)?, &[])
    }

    #[test]
    fn puts_the_worktree_back_as_it_was_before_a_message() {
        let Fixture { main, tree, .. } = &fixture();
        let status = run(tree, &["status", "--porcelain"]);
        save(tree, "chat", "one", None).unwrap();
        assert_eq!(run(tree, &["status", "--porcelain"]), status);

        write(tree, "edited", "agent\n");
        write(tree, "untracked", "agent\n");
        write(tree, "new/file", "agent\n");
        fs::remove_file(Path::new(tree).join("deleted")).unwrap();
        // Committing or staging the work doesn't keep it.
        run(tree, &["add", "-A"]);
        run(tree, &["commit", "-qm", "b"]);
        write(tree, "staged", "agent\n");
        run(tree, &["add", "-A"]);
        let head = run(tree, &["rev-parse", "HEAD"]);

        rewind(tree, "one").unwrap();
        assert_eq!(text(tree, "edited").unwrap(), "mine\n");
        assert_eq!(text(tree, "untracked").unwrap(), "mine\n");
        assert_eq!(text(tree, "deleted").unwrap(), "here\n");
        assert_eq!(text(tree, ".env").unwrap(), "KEY=1\n");
        assert!(!Path::new(tree).join("new").exists());
        assert!(!Path::new(tree).join("staged").exists());
        // Commits stay, and so does the project's own checkout.
        assert_eq!(run(tree, &["rev-parse", "HEAD"]), head);
        assert_eq!(run(tree, &["diff", "--cached", "--name-only"]), "");
        assert_eq!(text(main, "edited").unwrap(), "old\n");
        assert_eq!(run(main, &["status", "--porcelain"]), "");
    }

    #[test]
    fn a_file_that_stopped_being_ignored_isnt_deleted() {
        let Fixture { tree, .. } = &fixture();
        save(tree, "chat", "one", None).unwrap();
        write(tree, ".gitignore", "other\n");
        write(tree, "new", "agent\n");
        rewind(tree, "one").unwrap();
        assert_eq!(text(tree, ".env").unwrap(), "KEY=1\n");
        assert_eq!(text(tree, ".gitignore").unwrap(), ".env\n");
        assert!(!Path::new(tree).join("new").exists());
    }

    #[test]
    fn a_new_ignore_rule_doesnt_keep_what_it_hides_from_going_back() {
        let Fixture { tree, .. } = &fixture();
        save(tree, "chat", "one", None).unwrap();
        write(tree, "sub/.gitignore", "*\n");
        write(tree, ".gitignore", ".env\nuntracked\n");
        write(tree, "untracked", "agent\n");
        rewind(tree, "one").unwrap();
        assert_eq!(text(tree, "untracked").unwrap(), "mine\n");
        assert_eq!(text(tree, ".gitignore").unwrap(), ".env\n");
    }

    #[test]
    fn a_folder_and_a_file_can_trade_places() {
        let Fixture { tree, .. } = &fixture();
        write(tree, "place/inside", "mine\n");
        save(tree, "chat", "one", None).unwrap();
        fs::remove_dir_all(Path::new(tree).join("place")).unwrap();
        write(tree, "place", "agent\n");
        fs::remove_file(Path::new(tree).join("same")).unwrap();
        write(tree, "same/inside", "agent\n");
        rewind(tree, "one").unwrap();
        assert_eq!(text(tree, "place/inside").unwrap(), "mine\n");
        assert_eq!(text(tree, "same").unwrap(), "same\n");
    }

    #[test]
    fn only_an_isolated_worktree_goes_back() {
        let Fixture { main, tree, .. } = &fixture();
        let one = reference("chat", "one").unwrap();
        save(main, "chat", "one", None).unwrap();
        assert_eq!(state(main, &one, &[]), Ok(CheckpointState::MainCheckout));
        assert_eq!(state(tree, &one, &[]), Ok(CheckpointState::Missing));
        save(tree, "chat", "one", None).unwrap();
        assert_eq!(
            state(tree, &one, std::slice::from_ref(main)),
            Ok(CheckpointState::Ready)
        );
        let inside = [format!("{tree}/app")];
        fs::create_dir(&inside[0]).unwrap();
        assert_eq!(state(tree, &one, &inside), Ok(CheckpointState::Shared));

        write(tree, "edited", "agent\n");
        assert!(restore(tree, &one, &inside).is_err());
        assert!(restore(main, &one, &[]).is_err());
        assert_eq!(text(tree, "edited").unwrap(), "agent\n");
    }

    #[test]
    fn ignored_files_in_the_way_stop_it() {
        let Fixture { tree, .. } = &fixture();
        save(tree, "chat", "one", None).unwrap();
        // A file the copy has became a folder with an ignored file in it.
        fs::remove_file(Path::new(tree).join("same")).unwrap();
        write(tree, "same/.env", "KEY=2\n");
        write(tree, "edited", "agent\n");
        let error = rewind(tree, "one").unwrap_err();
        assert!(error.contains("same/"), "{error}");
        assert_eq!(text(tree, "same/.env").unwrap(), "KEY=2\n");
        assert_eq!(text(tree, "edited").unwrap(), "agent\n");

        // An ignored folder, and an ignored file where the copy has a folder.
        fs::remove_dir_all(Path::new(tree).join("same")).unwrap();
        write(tree, ".gitignore", ".env\nsame\n");
        write(tree, "same/kept", "agent\n");
        assert!(rewind(tree, "one").unwrap_err().contains("same/"));
        fs::remove_dir_all(Path::new(tree).join("same")).unwrap();
        write(tree, "same", "same\n");
        assert!(rewind(tree, "one").is_ok());
        assert_eq!(text(tree, "edited").unwrap(), "mine\n");
    }

    #[test]
    fn a_copy_only_goes_back_in_its_own_worktree() {
        let Fixture { main, tree, .. } = &fixture();
        let other = format!("{tree}-other");
        run(main, &["worktree", "add", "-q", "-b", "other", &other]);
        save(tree, "chat", "one", None).unwrap();
        let one = reference("chat", "one").unwrap();
        // The chat moved there since. The refs are the repository's.
        write(&other, "edited", "theirs\n");
        assert_eq!(state(&other, &one, &[]), Ok(CheckpointState::Missing));
        assert!(restore(&other, &one, &[]).is_err());
        assert_eq!(text(&other, "edited").unwrap(), "theirs\n");
        assert_eq!(state(tree, &one, &[]), Ok(CheckpointState::Ready));
    }

    #[test]
    fn a_merge_in_progress_is_left_alone() {
        let Fixture { tree, .. } = &fixture();
        save(tree, "chat", "one", None).unwrap();
        let git_folder = Checkout::find(tree).unwrap().git_folder;
        let head = run(tree, &["rev-parse", "HEAD"]);
        fs::write(git_folder.join("MERGE_HEAD"), head).unwrap();
        write(tree, "edited", "agent\n");
        assert!(rewind(tree, "one").unwrap_err().contains("merge"));
        assert_eq!(text(tree, "edited").unwrap(), "agent\n");
    }

    #[test]
    fn trying_again_keeps_the_copy_from_before_the_first_try() {
        let Fixture { tree, .. } = &fixture();
        save(tree, "chat", "one", None).unwrap();
        write(tree, "edited", "agent\n");
        save(tree, "chat", "two", Some("one")).unwrap();
        assert!(rewind(tree, "one").is_err());
        rewind(tree, "two").unwrap();
        assert_eq!(text(tree, "edited").unwrap(), "mine\n");
    }

    #[test]
    fn deletes_the_copies_of_a_chat_from_any_checkout() {
        let Fixture { main, tree, .. } = &fixture();
        for (chat, turn) in [("chat", "one"), ("chat", "two"), ("other", "one")] {
            save(tree, chat, turn, None).unwrap();
        }
        let left = || run(main, &["for-each-ref", "--format=%(refname)", REFS]);
        delete(main, "chat", Some(&["two".into(), "gone".into()])).unwrap();
        assert_eq!(left().lines().count(), 2);
        delete(main, "chat", None).unwrap();
        assert_eq!(left(), "refs/rcode/checkpoints/other/one\n");
        for id in ["", "../heads", "-d", "a/b"] {
            assert!(delete(main, id, None).is_err());
        }
    }
}
