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
    collections::{HashMap, HashSet},
    fs, io,
    path::{Component, Path, PathBuf},
    process::Command,
    sync::{
        Arc, LazyLock, Mutex, Weak,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

/// A folder that takes longer than this is too big to follow.
/// Tests get far longer, since a busy computer can take that long to run git.
const BEFORE: Duration = Duration::from_secs(if cfg!(test) { 30 } else { 1 });
const AFTER: Duration = Duration::from_secs(if cfg!(test) { 30 } else { 3 });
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

/// Follows every folder an agent may work in, each on its own. One that can't
/// be followed only leaves its files to what the agent reports.
pub struct Snapshots(Vec<Followed>);

struct Followed {
    /// The folder as the chat names it, for the paths outside the first one.
    named: PathBuf,
    folder: PathBuf,
    store: Option<Store>,
    before: Option<Before>,
    /// Set when the folder can't be followed, so it isn't tried every time.
    off: bool,
}

impl Snapshots {
    /// The agent starts in the first folder, and its paths are shown without it.
    pub fn new(folders: &[PathBuf]) -> Self {
        let mut followed: Vec<Followed> = Vec::new();
        for named in folders {
            let folder = named.canonicalize().unwrap_or_else(|_| named.clone());
            // Twice, it would look like two agents at work in it.
            if followed.iter().all(|other| other.folder != folder) {
                // An undo refuses paths that go up a folder.
                let goes_up = named.components().any(|part| part == Component::ParentDir);
                followed.push(Followed {
                    named: if goes_up {
                        folder.clone()
                    } else {
                        named.clone()
                    },
                    folder,
                    store: None,
                    before: None,
                    off: false,
                });
            }
        }
        Self(followed)
    }

    /// Remembers how the folders look now. Does nothing during a turn.
    pub fn begin(&mut self) {
        self.each(Followed::begin);
    }

    /// Lists what changed since `begin`, along with the edits the agent
    /// reported that git leaves out. `None` when that can't be told. When nothing
    /// else could change files, only the reported ones are the agent's.
    pub fn end(&mut self, reported: &[FileDiff], only_reported: bool) -> Option<Vec<FileDiff>> {
        let found = self.each(Followed::end);
        if found.iter().all(Option::is_none) {
            return None;
        }
        let first = &self.0.first()?.folder;
        let reported: Vec<_> = reported
            .iter()
            .map(|edit| (edit, real_path(&first.join(&edit.path))))
            .collect();
        let mut seen = HashSet::new();
        let mut changes = Vec::new();
        for (index, (followed, diffs)) in self.0.iter().zip(&found).enumerate() {
            for diff in diffs.iter().flatten() {
                let path = followed.folder.join(&diff.path);
                let is_reported = || {
                    reported
                        .iter()
                        .any(|(_, edit)| edit.as_ref() == Some(&path))
                };
                // A folder can be inside another one, so both list its files.
                if (only_reported && !is_reported()) || !seen.insert(path) {
                    continue;
                }
                let mut diff = diff.clone();
                if index > 0 {
                    diff.path = followed.named.join(&diff.path).to_string_lossy().into();
                }
                changes.push(diff);
            }
        }
        let until = Instant::now() + AFTER;
        for (edit, path) in reported {
            let owner = path.as_ref().and_then(|path| {
                let folders = self.0.iter().zip(&found);
                folders
                    .filter(|(followed, _)| path.starts_with(&followed.folder))
                    .max_by_key(|(followed, _)| followed.folder.components().count())
                    .map(|(followed, diffs)| (path, followed, diffs.is_some()))
            });
            let is_left_out = match owner {
                Some((path, ..)) if seen.contains(path) => false,
                Some((path, followed, true)) => followed.leaves_out(edit, path, until),
                // Nobody else can tell about the rest.
                _ => true,
            };
            if is_left_out {
                changes.push(edit.clone());
            }
        }
        Some(changes)
    }

    /// Forgets the turn, for one that touched no files.
    pub fn skip(&mut self) {
        for followed in &mut self.0 {
            followed.before = None;
        }
    }

    /// Does the same in every folder at once, so more of them don't take longer.
    fn each<T: Send>(&mut self, run: impl Fn(&mut Followed) -> T + Sync) -> Vec<T> {
        let run = &run;
        thread::scope(|scope| {
            let threads: Vec<_> = self
                .0
                .iter_mut()
                .map(|followed| scope.spawn(move || run(followed)))
                .collect();
            threads
                .into_iter()
                .map(|thread| thread.join().expect("following a folder doesn't panic"))
                .collect()
        })
    }
}

impl Followed {
    fn begin(&mut self) {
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

    fn end(&mut self) -> Option<Vec<FileDiff>> {
        let before = self.before.take()?;
        let store = self.store.as_ref()?;
        let until = Instant::now() + AFTER;
        let after = store.tree(&self.folder, until)?;
        if before.shared.load(Ordering::SeqCst) {
            return None;
        }
        store.diff(&self.folder, &before.tree, &after, until)
    }

    /// Whether git says nothing about an edit here because it ignores the file.
    fn leaves_out(&self, edit: &FileDiff, path: &Path, until: Instant) -> bool {
        // One that was made and removed again left nothing behind.
        if !(path.exists() || edit.change == Change::Deleted) {
            return false;
        }
        let (Some(store), Ok(inside)) = (&self.store, path.strip_prefix(&self.folder)) else {
            return true;
        };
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
        let mut snapshots = Snapshots::new(std::slice::from_ref(&root));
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
        undo(std::slice::from_ref(&root), &changes).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("index.html")).unwrap(),
            "diff --git a b\n"
        );
        assert!(!root.join("b").exists());
        let temp = snapshots.0[0].store.as_ref().unwrap().temp.clone();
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
        let mut snapshots = Snapshots::new(&[root.join("app")]);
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
        let mut first = Snapshots::new(std::slice::from_ref(&root));
        let mut second = Snapshots::new(std::slice::from_ref(&root));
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

    #[test]
    fn follows_every_folder_of_a_project() {
        let root = folder("many");
        let [app, api, inner] = ["app", "api", "app/inner"].map(|name| root.join(name));
        fs::create_dir_all(&inner).unwrap();
        fs::create_dir(&api).unwrap();
        // The parent of a repository says nothing about the files in it.
        git(&inner, &["init", "-q"]);
        git(&inner, &["commit", "-q", "--allow-empty", "-m", "a"]);
        fs::write(api.join("a"), "1\n").unwrap();
        fs::write(api.join(".env"), "1\n").unwrap();
        // However it's written, its files can be undone.
        let up = app.join("..").join("api");
        let folders = [app.clone(), up, inner.clone(), app.clone()];
        let mut snapshots = Snapshots::new(&folders);
        snapshots.begin();
        fs::write(app.join("a"), "app\n").unwrap();
        fs::write(api.join("a"), "2\n").unwrap();
        fs::write(inner.join("b"), "b\n").unwrap();
        fs::write(api.join(".env"), "3\n").unwrap();
        // Git ignores it, so both of its edits are only known from the agent.
        let path = |path: PathBuf| path.to_string_lossy().into_owned();
        let reported = [
            FileDiff::between(&path(api.join(".env")), "1\n", "2\n"),
            FileDiff::between(&path(api.join(".env")), "2\n", "3\n"),
        ];
        let changes = snapshots.end(&reported, false).unwrap();
        let [env, a, b] = [api.join(".env"), api.join("a"), inner.join("b")].map(path);
        assert_eq!(
            names(&changes),
            [
                (env.as_str(), Change::Edited),
                (env.as_str(), Change::Edited),
                (a.as_str(), Change::Edited),
                (b.as_str(), Change::Created),
                ("a", Change::Created),
            ]
        );
        // Only the folders a chat still has can be written to.
        let error = undo(&folders[..1], &changes).unwrap_err();
        assert!(error.contains("outside"), "{error}");
        assert!(app.join("a").exists());
        undo(&folders, &changes).unwrap();
        assert_eq!(fs::read_to_string(api.join("a")).unwrap(), "1\n");
        assert_eq!(fs::read_to_string(api.join(".env")).unwrap(), "1\n");
        assert!(!app.join("a").exists() && !inner.join("b").exists());

        // Another agent in one folder doesn't hide what changed in the rest.
        let mut other = Snapshots::new(std::slice::from_ref(&api));
        snapshots.begin();
        other.begin();
        fs::write(app.join("a"), "app\n").unwrap();
        fs::write(api.join("a"), "2\n").unwrap();
        let reported = [FileDiff::between(&a, "1\n", "2\n")];
        let changes = snapshots.end(&reported, false).unwrap();
        assert_eq!(
            names(&changes),
            [(a.as_str(), Change::Edited), ("a", Change::Created)]
        );
        fs::remove_dir_all(root).unwrap();
    }
}
