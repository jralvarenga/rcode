//! Finds the files a turn changed by comparing its folder before and after, so
//! what a command wrote counts as much as an edit the agent reports.
//!
//! Git does the comparing, with an index and an object store of our own in a
//! temporary folder. The user's repository is only read.
use super::{
    acp::real_path,
    diff::{Change, FileDiff},
};
use crate::cli::{environment, process};
use std::{
    collections::HashMap,
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, LazyLock, Mutex, Weak,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

/// A folder that takes longer than this is too big to follow.
const BEFORE: Duration = Duration::from_secs(1);
const AFTER: Duration = Duration::from_secs(3);
/// More than anyone reviews, such as after installing dependencies.
const MAX_FILES: usize = 500;
/// `process::run` keeps 8 MB, and half a patch can't be read.
const MAX_BYTES: usize = 8 * 1024 * 1024;
/// What a folder without git's own rules leaves out: installed or built files,
/// and files that hold secrets.
const IGNORED: &str = "node_modules/\ntarget/\ndist/\nbuild/\n.venv/\nvenv/\n__pycache__/\n.next/\n.cache/\n.DS_Store\n.env\n.env.*\n";

/// The turns at work in each folder. When two share one, nobody can tell which
/// of them changed a file.
static AT_WORK: LazyLock<Mutex<HashMap<PathBuf, Vec<Weak<AtomicBool>>>>> =
    LazyLock::new(Default::default);
static NEXT: AtomicU64 = AtomicU64::new(0);

struct Store {
    temp: PathBuf,
    git: PathBuf,
    vars: Vec<(&'static str, PathBuf)>,
}

struct Before {
    tree: String,
    shared: Arc<AtomicBool>,
}

pub struct Snapshots {
    folder: PathBuf,
    store: Option<Store>,
    before: Option<Before>,
    /// Set when the folder can't be followed, so it isn't tried every time.
    off: bool,
}

impl Snapshots {
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder: folder.canonicalize().unwrap_or(folder),
            store: None,
            before: None,
            off: false,
        }
    }

    /// Remembers how the folder looks now. Does nothing during a turn.
    pub fn begin(&mut self) {
        if self.off || self.before.is_some() {
            return;
        }
        let shared = self.join();
        let until = Instant::now() + BEFORE;
        if self.store.is_none() {
            self.store = Store::open(&self.folder, until);
        }
        let tree = self
            .store
            .as_ref()
            .and_then(|store| store.tree(&self.folder, until));
        self.off = tree.is_none();
        self.before = tree.map(|tree| Before { tree, shared });
    }

    /// Lists what changed since `begin`, along with the edits the agent
    /// reported that git leaves out. `None` when that can't be told. When nothing
    /// else could change files, only the reported ones are the agent's.
    pub fn end(&mut self, reported: &[FileDiff], only_reported: bool) -> Option<Vec<FileDiff>> {
        let before = self.before.take()?;
        let store = self.store.as_ref()?;
        let until = Instant::now() + AFTER;
        let after = store.tree(&self.folder, until)?;
        if before.shared.load(Ordering::SeqCst) {
            return None;
        }
        let mut changes = store.diff(&self.folder, &before.tree, &after, until)?;
        if only_reported {
            let paths: Vec<_> = reported
                .iter()
                .filter_map(|edit| self.inside(edit))
                .collect();
            changes.retain(|change| paths.iter().any(|path| path == Path::new(&change.path)));
        }
        for edit in reported {
            if self.is_left_out(store, edit, &changes, until) {
                changes.push(edit.clone());
            }
        }
        Some(changes)
    }

    /// Forgets the turn, for one that touched no files.
    pub fn skip(&mut self) {
        self.before = None;
    }

    /// The path of an edit in the folder, or `None` when it's elsewhere.
    fn inside(&self, edit: &FileDiff) -> Option<PathBuf> {
        let path = real_path(&self.folder.join(&edit.path))?;
        path.strip_prefix(&self.folder).map(Path::to_owned).ok()
    }

    fn is_left_out(
        &self,
        store: &Store,
        edit: &FileDiff,
        changes: &[FileDiff],
        until: Instant,
    ) -> bool {
        let Some(inside) = self.inside(edit) else {
            return true;
        };
        let path = self.folder.join(&inside);
        // One that was made and removed again left nothing behind.
        if changes
            .iter()
            .any(|change| Path::new(&change.path) == inside)
            || !(path.exists() || edit.change == Change::Deleted)
        {
            return false;
        }
        let name = inside.to_string_lossy().into_owned();
        let args = ["--literal-pathspecs", "ls-files", "-z", "--", &name];
        // Git follows it, so it ended up the way it was.
        store
            .run(&self.folder, &args, until)
            .is_none_or(|known| known.is_empty())
    }

    /// Joins the turns of this folder, telling all of them they aren't alone.
    fn join(&self) -> Arc<AtomicBool> {
        let mut at_work = AT_WORK.lock().unwrap();
        at_work.retain(|_, turns| {
            turns.retain(|turn| turn.strong_count() > 0);
            !turns.is_empty()
        });
        let turns = at_work.entry(self.folder.clone()).or_default();
        let shared = Arc::new(AtomicBool::new(!turns.is_empty()));
        for turn in turns.iter().filter_map(Weak::upgrade) {
            turn.store(true, Ordering::SeqCst);
        }
        turns.push(Arc::downgrade(&shared));
        shared
    }
}

impl Store {
    fn open(folder: &Path, until: Instant) -> Option<Self> {
        let git = environment::get(false).resolve("git")?;
        let temp = home().join(NEXT.fetch_add(1, Ordering::SeqCst).to_string());
        create_private(&temp).ok()?;
        let mut store = Self {
            temp,
            git,
            vars: Vec::new(),
        };
        let paths = [
            "rev-parse",
            "--path-format=absolute",
            "--git-path",
            "index",
            "--git-path",
            "objects",
        ];
        let index = store.temp.join("index");
        if let Some(paths) = store.run(folder, &paths, until) {
            let (theirs, objects) = paths.trim_end().split_once('\n')?;
            // It knows which files haven't changed, so only the others are read.
            match fs::copy(theirs, &index) {
                Err(error) if error.kind() != io::ErrorKind::NotFound => return None,
                _ => {}
            }
            let ours = store.temp.join("objects");
            fs::create_dir(&ours).ok()?;
            store.vars = vec![
                ("GIT_INDEX_FILE", index),
                ("GIT_OBJECT_DIRECTORY", ours),
                ("GIT_ALTERNATE_OBJECT_DIRECTORIES", objects.into()),
            ];
        } else {
            let ours = store.temp.join("repo");
            store.run(folder, &["init", "-q", ours.to_str()?], until)?;
            let ours = ours.join(".git");
            fs::create_dir_all(ours.join("info")).ok()?;
            fs::write(ours.join("info/exclude"), IGNORED).ok()?;
            store.vars = vec![("GIT_DIR", ours), ("GIT_WORK_TREE", folder.to_owned())];
        }
        Some(store)
    }

    /// Runs git in the folder and returns what it prints, if it all worked.
    fn run(&self, folder: &Path, args: &[&str], until: Instant) -> Option<String> {
        let mut command: Command = environment::get(false).command(&self.git);
        command
            .args([
                "-c",
                "core.fsmonitor=false",
                "-c",
                "core.safecrlf=false",
                "-c",
                "advice.addEmbeddedRepo=false",
            ])
            .args(args)
            .current_dir(folder)
            .envs(self.vars.iter().map(|(name, path)| (name, path)));
        let left = until.saturating_duration_since(Instant::now());
        let result = process::run(command, left, &AtomicBool::new(false), None, |_, _, _| {
            false
        })?;
        (result.success() && result.stdout.len() < MAX_BYTES).then(|| result.text())
    }

    /// Records every file of the folder that git wouldn't ignore.
    fn tree(&self, folder: &Path, until: Instant) -> Option<String> {
        self.run(folder, &["add", "-A", "--", "."], until)?;
        let tree = self.run(folder, &["write-tree"], until)?;
        Some(tree.trim().to_owned())
    }

    fn diff(
        &self,
        folder: &Path,
        before: &str,
        after: &str,
        until: Instant,
    ) -> Option<Vec<FileDiff>> {
        if before == after {
            return Some(Vec::new());
        }
        let run = |options: &[&str]| {
            let mut args = vec![
                "diff-tree",
                "-r",
                "--no-renames",
                "--relative",
                "--diff-filter=ADM",
                "--ignore-submodules",
            ];
            args.extend(options);
            args.extend([before, after]);
            self.run(folder, &args, until)
        };
        let names = run(&["--name-status", "-z"])?;
        let names: Vec<_> = names.split_terminator('\0').collect();
        if names.len() / 2 > MAX_FILES {
            return None;
        }
        let patch = run(&["-p", "-U3", "--no-color", "--no-ext-diff", "--no-textconv"])?;
        read(&names, &patch)
    }
}

impl Drop for Store {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.temp);
    }
}

/// Matches each patch with its name, which git may write with quotes in it.
fn read(names: &[&str], patch: &str) -> Option<Vec<FileDiff>> {
    const HEADER: &str = "diff --git ";
    let starts: Vec<_> = patch
        .match_indices(HEADER)
        .map(|(start, _)| start)
        // Every line of a file has a mark before it.
        .filter(|start| *start == 0 || patch.as_bytes()[start - 1] == b'\n')
        .collect();
    if starts.len() != names.len() / 2 {
        return None;
    }
    let ends = starts.iter().skip(1).copied().chain([patch.len()]);
    let files = names.as_chunks::<2>().0.iter().zip(starts.iter().zip(ends));
    let mut changes = Vec::new();
    for (file, (start, end)) in files {
        let patch = &patch[*start..end];
        let mut diff = FileDiff::from_patch(file[1], patch);
        diff.change = match file[0] {
            "A" => Change::Created,
            "D" => Change::Deleted,
            _ => Change::Edited,
        };
        diff.is_binary =
            diff.lines.is_empty() && patch.lines().any(|line| line.starts_with("Binary files "));
        // Only its permissions changed.
        if diff.change == Change::Edited && diff.lines.is_empty() && !diff.is_binary {
            continue;
        }
        changes.push(diff);
    }
    Some(changes)
}

/// Where the stores of this run of the app are.
fn home() -> PathBuf {
    std::env::temp_dir().join(format!("rcode-snapshots-{}", std::process::id()))
}

/// Creates a folder for copies of the user's files, which only they can open.
fn create_private(folder: &Path) -> io::Result<()> {
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(folder)
}

/// Removes what sessions that were still open left behind.
pub fn clean_up() {
    let _ = fs::remove_dir_all(home());
}

#[cfg(all(test, unix))]
mod tests {
    use super::{super::undo::undo, *};

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("rcode-snap-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        fs::create_dir_all(&folder).unwrap();
        folder.canonicalize().unwrap()
    }

    fn git(folder: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .args(["-c", "user.name=t", "-c", "user.email=t@example.com"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .current_dir(folder)
            .output()
            .unwrap();
        assert!(output.status.success(), "{output:?}");
        String::from_utf8(output.stdout).unwrap()
    }

    fn names(changes: &[FileDiff]) -> Vec<(&str, Change)> {
        let mut names: Vec<_> = changes
            .iter()
            .map(|diff| (diff.path.as_str(), diff.change))
            .collect();
        names.sort_by_key(|(name, _)| *name);
        names
    }

    #[test]
    fn follows_a_folder_without_git() {
        let root = folder("plain");
        fs::write(root.join("a ñ\".txt"), "one\ntwo\n").unwrap();
        fs::write(root.join("gone"), "x\n").unwrap();
        let mut snapshots = Snapshots::new(root.clone());
        snapshots.begin();
        fs::write(root.join("a ñ\".txt"), "one\n2\n").unwrap();
        fs::write(root.join("index.html"), "diff --git a b\n").unwrap();
        fs::write(root.join("image"), [0, 1, 2]).unwrap();
        fs::write(root.join(".env"), "KEY=1\n").unwrap();
        fs::remove_file(root.join("gone")).unwrap();
        let changes = snapshots.end(&[], false).unwrap();
        assert_eq!(
            names(&changes),
            [
                ("a ñ\".txt", Change::Edited),
                ("gone", Change::Deleted),
                ("image", Change::Created),
                ("index.html", Change::Created),
            ]
        );
        let find = |name: &str| changes.iter().find(|diff| diff.path == name).unwrap();
        assert_eq!(find("index.html").lines, ["+diff --git a b"]);
        assert!(find("image").is_binary);
        assert!(!root.join(".git").exists());

        // The next turn starts from here, and what it changed can be undone.
        snapshots.begin();
        fs::write(root.join("index.html"), "new\n").unwrap();
        fs::write(root.join("b"), "b\n").unwrap();
        let changes = snapshots.end(&[], false).unwrap();
        undo(&root, &changes).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("index.html")).unwrap(),
            "diff --git a b\n"
        );
        assert!(!root.join("b").exists());
        let temp = snapshots.store.as_ref().unwrap().temp.clone();
        drop(snapshots);
        assert!(!temp.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn leaves_the_users_repository_alone() {
        let root = folder("repo");
        git(&root, &["init", "-q", "-b", "main"]);
        fs::create_dir(root.join("app")).unwrap();
        fs::write(root.join(".gitignore"), "ignored\n").unwrap();
        fs::write(root.join("app/a"), "1\n").unwrap();
        fs::write(root.join("outside"), "1\n").unwrap();
        git(&root, &["add", "-A"]);
        git(&root, &["commit", "-qm", "a"]);
        // What was already changed isn't the agent's.
        fs::write(root.join("app/mine"), "mine\n").unwrap();
        let mut snapshots = Snapshots::new(root.join("app"));
        snapshots.begin();
        fs::write(root.join("app/a"), "2\n").unwrap();
        fs::write(root.join("app/ignored"), "x\n").unwrap();
        fs::write(root.join("outside"), "2\n").unwrap();
        // Committing the work doesn't hide it.
        git(&root, &["commit", "-qm", "b", "app/a"]);
        let status = git(&root, &["status", "--porcelain"]);
        let objects = git(&root, &["count-objects"]);
        let reported = [
            FileDiff::created("ignored", "x\n"),
            FileDiff::between("a", "1\n", "2\n"),
            FileDiff::between("mine", "x\n", "mine\n"),
            FileDiff::created("removed", "x\n"),
        ];
        let changes = snapshots.end(&reported, false).unwrap();
        assert_eq!(
            names(&changes),
            [("a", Change::Edited), ("ignored", Change::Created)]
        );
        assert_eq!(git(&root, &["status", "--porcelain"]), status);
        assert_eq!(git(&root, &["count-objects"]), objects);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn two_agents_in_one_folder_cant_be_told_apart() {
        let root = folder("shared");
        let mut first = Snapshots::new(root.clone());
        let mut second = Snapshots::new(root.clone());
        first.begin();
        second.begin();
        fs::write(root.join("a"), "a\n").unwrap();
        assert!(first.end(&[], false).is_none());
        assert!(second.end(&[], false).is_none());
        first.begin();
        fs::write(root.join("b"), "b\n").unwrap();
        assert_eq!(
            names(&first.end(&[], false).unwrap()),
            [("b", Change::Created)]
        );
        // An agent that only used its edit tools didn't write the other file.
        first.begin();
        fs::write(root.join("b"), "B\n").unwrap();
        fs::write(root.join("mine"), "m\n").unwrap();
        let reported = [FileDiff::between("b", "b\n", "B\n")];
        let changes = first.end(&reported, true).unwrap();
        assert_eq!(names(&changes), [("b", Change::Edited)]);
        fs::remove_dir_all(root).unwrap();
    }
}
