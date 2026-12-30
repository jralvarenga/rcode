//! The repository rcode's settings are kept in, so every computer has the same
//! ones (FR-UI-3). The page decides what the file says; this only reads it and
//! commits it, through git and the sign-in it already has.
//!
//! The repository can hold anything else and be of any size, so nothing is
//! checked out: a bare folder gets the latest commit without its files, and a
//! new commit changes `settings.json` alone.
use crate::{
    app::{AppHandle, async_runtime},
    cli::{
        environment::{self, Environment},
        process::{self, Capture},
    },
    projects::{check_url, gh_credentials},
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError, atomic::AtomicBool},
    time::Duration,
};

const FILE: &str = "settings.json";
/// The branch of a repository that has none yet.
const FIRST_BRANCH: &str = "main";
const TIMEOUT: Duration = Duration::from_secs(60);
/// Far more than rcode writes, so a bigger file is something else.
const MAX_BYTES: usize = 6 * 1024 * 1024;

/// One folder is shared by everything here.
static FOLDER: Mutex<()> = Mutex::new(());

/// Where the settings stood in the repository when they were read.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Revision {
    branch: String,
    /// `None` while the repository is empty.
    commit: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SettingsFile {
    /// `None` when the repository has no settings yet.
    content: Option<String>,
    revision: Revision,
}

/// Reads the settings the repository has now.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn read_synced_settings(app: AppHandle, url: String) -> Result<SettingsFile, String> {
    let folder = folder(&app);
    blocking(move || {
        check_url(&url)?;
        Repository::new(folder, url, "https:ssh").read()
    })
    .await
}

/// Commits the settings over the revision they were read at. Returns `false`
/// when the repository has moved on, so they have to be read again.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn write_synced_settings(
    app: AppHandle,
    url: String,
    content: String,
    revision: Revision,
) -> Result<bool, String> {
    let folder = folder(&app);
    blocking(move || {
        check_url(&url)?;
        Repository::new(folder, url, "https:ssh").write(&content, &revision)
    })
    .await
}

/// Creates a private repository on the GitHub account in use, and returns its
/// address.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_settings_repository(name: String) -> Result<String, String> {
    blocking(move || create(&environment::get(false), &name)).await
}

/// Deletes this computer's copy. The repository itself stays.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn forget_settings_repository(app: AppHandle) -> Result<(), String> {
    let folder = folder(&app);
    blocking(move || {
        let _guard = FOLDER.lock().unwrap_or_else(PoisonError::into_inner);
        remove(&folder)
    })
    .await
}

fn folder(app: &AppHandle) -> PathBuf {
    app.path().data.join("settings-sync")
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "Something went wrong. Try again.".to_owned())?
}

fn remove(folder: &Path) -> Result<(), String> {
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            Err(format!("{} couldn't be removed. {error}", folder.display()))
        }
        _ => Ok(()),
    }
}

struct Repository {
    env: Environment,
    folder: PathBuf,
    url: String,
    /// The transports git may use, as `GIT_ALLOW_PROTOCOL` names them.
    protocols: &'static str,
}

impl Repository {
    fn new(folder: PathBuf, url: String, protocols: &'static str) -> Self {
        Self {
            env: environment::get(false),
            folder,
            url,
            protocols,
        }
    }

    fn read(&self) -> Result<SettingsFile, String> {
        let _guard = FOLDER.lock().unwrap_or_else(PoisonError::into_inner);
        self.prepare()?;
        let revision = self.latest()?;
        let content = match &revision.commit {
            Some(commit) => {
                self.fetch(&revision.branch, commit)?;
                self.content(commit)?
            }
            None => None,
        };
        Ok(SettingsFile { content, revision })
    }

    fn write(&self, content: &str, revision: &Revision) -> Result<bool, String> {
        let Revision { branch, commit } = revision;
        let is_hash = |hash: &String| hash.bytes().all(|byte| byte.is_ascii_hexdigit());
        if !commit.as_ref().is_none_or(is_hash) || !is_branch(branch) {
            return Err("The settings were read from an unknown place.".into());
        }
        // No computer could read it back.
        if content.len() > MAX_BYTES {
            return Err("The settings are too big to sync. A project's image may be.".into());
        }
        let _guard = FOLDER.lock().unwrap_or_else(PoisonError::into_inner);
        self.prepare()?;
        let blob = self.output(&["hash-object", "-w", "--stdin"], Some(content))?;
        let tree = match commit {
            // As it is, since the name of a file can end in a space.
            Some(commit) => self.local(&["ls-tree", commit], None)?,
            None => String::new(),
        };
        // The files that stay were never downloaded.
        let tree = self.output(&["mktree", "--missing"], Some(&with_file(&tree, &blob)?))?;
        let mut args = vec!["commit-tree", &tree, "-m", "Update rcode settings"];
        if let Some(commit) = commit {
            args.extend(["-p", commit]);
        }
        let new = self.output(&args, None)?;
        let target = format!("{new}:refs/heads/{branch}");
        let pushed = self.git(&["push", "--no-verify", "origin", &target], None)?;
        if pushed.success() {
            // Saves reading back what was just written.
            self.output(&["update-ref", &remote_ref(branch), &new], None)?;
            return Ok(true);
        }
        let text = pushed.combined();
        // Another computer got there first.
        if text.contains("[rejected]") || text.contains("cannot lock ref") {
            return Ok(false);
        }
        Err(failure(&pushed, Action::Push))
    }

    /// Makes the folder, or starts over when it's of another repository or a
    /// download was cut off, which leaves it locked.
    fn prepare(&self) -> Result<(), String> {
        if self.folder.join("shallow.lock").exists() {
            remove(&self.folder)?;
        }
        if self.folder.is_dir() {
            let current = self.git(&["config", "--get", "remote.origin.url"], None)?;
            if current.success() && current.text().trim() == self.url {
                return Ok(());
            }
            remove(&self.folder)?;
        }
        fs::create_dir_all(&self.folder)
            .map_err(|error| format!("{} couldn't be created. {error}", self.folder.display()))?;
        self.output(&["init", "--bare", "--template=", "."], None)?;
        self.output(&["remote", "add", "origin", &self.url], None)?;
        Ok(())
    }

    /// Asks the server for its default branch, without downloading anything.
    fn latest(&self) -> Result<Revision, String> {
        let first = format!("refs/heads/{FIRST_BRANCH}");
        let result = self.git(&["ls-remote", "--symref", "origin", "HEAD", &first], None)?;
        if !result.success() {
            return Err(failure(&result, Action::Read));
        }
        let text = result.text();
        let head = |line: &str| Some(line.strip_suffix("\tHEAD")?.to_owned());
        let branch = text
            .lines()
            .filter_map(head)
            .find_map(|value| Some(value.strip_prefix("ref: refs/heads/")?.to_owned()));
        let commit = text
            .lines()
            .filter_map(head)
            .find(|value| !value.starts_with("ref: "));
        match (branch, commit) {
            (Some(branch), commit) => Ok(Revision { branch, commit }),
            // Empty, or its default branch doesn't exist: a server can go on
            // naming another one after rcode started this one.
            (None, None) => Ok(Revision {
                branch: FIRST_BRANCH.into(),
                commit: text.lines().find_map(|line| {
                    let (commit, name) = line.split_once('\t')?;
                    (name == first).then(|| commit.to_owned())
                }),
            }),
            (None, Some(_)) => Err("The repository has no default branch.".into()),
        }
    }

    fn fetch(&self, branch: &str, commit: &str) -> Result<(), String> {
        let name = remote_ref(branch);
        let known = self.git(&["rev-parse", "--verify", "--quiet", &name], None)?;
        if known.success() && known.text().trim() == commit {
            return Ok(());
        }
        let refs = format!("+refs/heads/{branch}:{name}");
        let args = [
            "fetch",
            "--quiet",
            "--no-tags",
            "--depth=1",
            "--filter=blob:none",
            "origin",
            &refs,
        ];
        let result = self.git(&args, None)?;
        if result.success() {
            Ok(())
        } else {
            Err(self.start_over(&result))
        }
    }

    /// The file in a commit. Git downloads it when it isn't here yet.
    fn content(&self, commit: &str) -> Result<Option<String>, String> {
        let entry = self.output(&["ls-tree", commit, "--", FILE], None)?;
        if entry.is_empty() {
            return Ok(None);
        }
        let blob = file_blob(&entry)?;
        let result = self.git(&["cat-file", "blob", blob], None)?;
        if !result.success() {
            return Err(self.start_over(&result));
        }
        if result.stdout.len() > MAX_BYTES {
            return Err(format!("{FILE} is too big to be rcode's settings."));
        }
        String::from_utf8(result.stdout)
            .map(Some)
            .map_err(|_| format!("{FILE} isn't a text file."))
    }

    /// Runs git and returns what it printed, for commands that only touch the
    /// folder and shouldn't fail.
    fn local(&self, args: &[&str], input: Option<&str>) -> Result<String, String> {
        let result = self.git(args, input)?;
        if result.success() {
            Ok(result.text())
        } else {
            Err(self.start_over(&result))
        }
    }

    /// The same, for the ones that print a single value.
    fn output(&self, args: &[&str], input: Option<&str>) -> Result<String, String> {
        Ok(self.local(args, input)?.trim_end().to_owned())
    }

    /// Deletes the folder after something in it failed, and says why. It's
    /// only a copy, and a damaged one would fail every time.
    fn start_over(&self, result: &Capture) -> String {
        let _ = remove(&self.folder);
        failure(result, Action::Read)
    }

    fn git(&self, args: &[&str], input: Option<&str>) -> Result<Capture, String> {
        let git = self.env.resolve("git").ok_or("Git isn't installed.")?;
        let mut command = self.env.command(&git);
        // It runs on its own, so nothing may ask a question or run a hook.
        command
            .args(gh_credentials(&self.env))
            .args(["-c", "core.hooksPath=/dev/null"])
            .args(["-c", "credential.interactive=false"])
            // Names that aren't plain text go back exactly as they came.
            .args(["-c", "core.quotePath=true"])
            .args(args)
            .current_dir(&self.folder)
            .env("GIT_DIR", &self.folder)
            .env("LC_ALL", "C")
            .env("GIT_ALLOW_PROTOCOL", self.protocols)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_ASKPASS", "")
            .env("GCM_INTERACTIVE", "never")
            .env("SSH_ASKPASS_REQUIRE", "never");
        for name in ["GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY"] {
            command.env_remove(name);
        }
        if args.first() == Some(&"commit-tree") && !self.has_identity(&git) {
            for role in ["AUTHOR", "COMMITTER"] {
                command
                    .env(format!("GIT_{role}_NAME"), "rcode")
                    .env(format!("GIT_{role}_EMAIL"), "rcode@localhost");
            }
        }
        process::run(
            command,
            TIMEOUT,
            &AtomicBool::new(false),
            input,
            |_, _, stdin| {
                // Closed right away, so git knows that was all of it.
                stdin.take();
                false
            },
        )
        .ok_or_else(|| "Git couldn't start.".to_owned())
    }

    /// Whether git knows who commits, since it refuses to without.
    fn has_identity(&self, git: &Path) -> bool {
        let mut command = self.env.command(git);
        command
            .args(["config", "--get", "user.email"])
            .current_dir(&self.folder);
        process::run(
            command,
            TIMEOUT,
            &AtomicBool::new(false),
            None,
            |_, _, _| false,
        )
        .is_some_and(|result| result.success())
    }
}

fn remote_ref(branch: &str) -> String {
    format!("refs/remotes/origin/{branch}")
}

fn is_branch(name: &str) -> bool {
    !name.is_empty()
        && !name.contains("..")
        && !name
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control() || "~^:?*[\\".contains(ch))
}

/// The id in a line of `git ls-tree`, which is `<mode> <type> <id>\t<name>`.
/// A link or a folder with the file's name is never replaced.
fn file_blob(entry: &str) -> Result<&str, String> {
    let mut parts = entry.split(['\t', ' ']);
    match (parts.next(), parts.next(), parts.next()) {
        (Some("100644" | "100755"), Some("blob"), Some(blob)) => Ok(blob),
        _ => Err(format!("{FILE} in the repository isn't a plain file.")),
    }
}

/// The listing of a commit's files with the settings added or replaced.
fn with_file(tree: &str, blob: &str) -> Result<String, String> {
    let mut lines = Vec::new();
    for line in tree.lines() {
        if line.split_once('\t').is_some_and(|(_, name)| name == FILE) {
            file_blob(line)?;
        } else {
            lines.push(line.to_owned());
        }
    }
    lines.push(format!("100644 blob {blob}\t{FILE}"));
    Ok(lines.join("\n") + "\n")
}

#[derive(PartialEq)]
enum Action {
    Read,
    Push,
}

/// Says why something couldn't be read from a repository.
pub(crate) fn read_failure(result: &Capture) -> String {
    failure(result, Action::Read)
}

/// Says why git failed, in words that say what to do next when they can.
fn failure(result: &Capture, action: Action) -> String {
    let text = result.combined();
    let has = |parts: &[&str]| parts.iter().any(|part| text.contains(part));
    if result.status.is_none() {
        return "The repository took too long to answer.".into();
    }
    if has(&[
        "Could not resolve host",
        "Could not resolve hostname",
        "Failed to connect",
        "Network is unreachable",
        "Operation timed out",
    ]) {
        return "The repository can't be reached. Check your connection.".into();
    }
    if action == Action::Push
        && has(&[
            "error: 403",
            "Permission to",
            "Write access",
            "read-only",
            "read only",
            "not allowed to push",
        ])
    {
        return "Your account can read this repository, but can't push to it.".into();
    }
    if has(&["Host key verification failed"]) {
        return "This computer hasn't connected to that server over SSH yet. Connect to it once in a terminal, or use the https link.".into();
    }
    if has(&[
        "could not read Username",
        "Authentication failed",
        "Permission denied",
        "not found",
        "does not appear to be a git repository",
    ]) {
        return "The repository wasn't found, or your account can't open it. Check the link, and that you're signed in under Settings → Accounts.".into();
    }
    // A server explains a refused push, such as a protected branch.
    let reason = text.lines().find_map(|line| {
        ["remote: error: ", "fatal: ", "ERROR: ", "error: "]
            .iter()
            .find_map(|prefix| line.trim().strip_prefix(prefix))
    });
    match reason {
        Some(reason) => format!("Git couldn't do it: {reason}"),
        None => "Git couldn't do it. Try again.".into(),
    }
}

fn create(env: &Environment, name: &str) -> Result<String, String> {
    let is_plain = |ch: char| ch.is_ascii_alphanumeric() || "._-".contains(ch);
    if name.is_empty() || name.starts_with(['-', '.']) || !name.chars().all(is_plain) {
        return Err("Use letters, digits, dots, dashes and underscores in the name.".into());
    }
    let gh = env.resolve("gh").ok_or("GitHub's CLI isn't installed.")?;
    let mut command = env.command(&gh);
    command.env("GH_PROMPT_DISABLED", "1").args([
        "repo",
        "create",
        name,
        "--private",
        "--description",
        "My rcode settings",
    ]);
    let result = process::run(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or("GitHub's CLI couldn't start.")?;
    if result.success()
        && let Some(url) = result
            .text()
            .lines()
            .map(str::trim)
            .find(|line| line.starts_with("https://"))
    {
        return Ok(format!("{}.git", url.trim_end_matches(".git")));
    }
    let text = result.combined();
    if text.contains("already exists") {
        return Err(format!(
            "Your account already has a repository called {name}. Connect it, or use another name."
        ));
    }
    if text.contains("gh auth login") {
        return Err("Sign in to GitHub under Settings → Accounts first.".into());
    }
    Err(text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("GitHub didn't create it. Try again.")
        .to_owned())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use tempfile::TempDir;

    /// A repository on "a server", and the computers that use it.
    struct Server {
        root: TempDir,
    }

    impl Server {
        fn new() -> Self {
            let server = Self {
                root: tempfile::tempdir().unwrap(),
            };
            fs::create_dir(server.path()).unwrap();
            server.git(&["init", "--bare", "-b", "trunk", "."]);
            server
        }

        fn path(&self) -> PathBuf {
            self.root.path().join("server")
        }

        fn git(&self, args: &[&str]) -> String {
            let output = std::process::Command::new("git")
                .current_dir(self.path())
                .args(["-c", "user.name=t", "-c", "user.email=t@example.com"])
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{args:?}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        }

        /// Commits files, with content of their own, to its default branch.
        fn commit(&self, files: &[(&str, &str)]) {
            let work = self.root.path().join("work");
            fs::create_dir(&work).unwrap();
            for (name, content) in files {
                let path = work.join(name);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, content).unwrap();
            }
            let work = format!("--work-tree={}", work.display());
            self.git(&["config", "core.bare", "false"]);
            self.git(&["--git-dir=.", &work, "add", "-A"]);
            self.git(&["--git-dir=.", &work, "commit", "-m", "First"]);
            self.git(&["config", "core.bare", "true"]);
        }

        fn computer(&self, name: &str) -> Repository {
            Repository::new(
                self.root.path().join(name),
                format!("file://{}", self.path().display()),
                "file",
            )
        }
    }

    #[test]
    fn an_empty_repository_gets_its_first_settings() {
        let server = Server::new();
        let computer = server.computer("a");
        let empty = computer.read().unwrap();
        assert_eq!(empty.content, None);
        assert_eq!(empty.revision.commit, None);

        assert!(computer.write("{}\n", &empty.revision).unwrap());
        let branch = &empty.revision.branch;
        assert_eq!(server.git(&["show", &format!("{branch}:{FILE}")]), "{}");

        // The server still says its default is one that doesn't exist.
        for name in ["a", "b"] {
            let file = server.computer(name).read().unwrap();
            assert_eq!(file.content.as_deref(), Some("{}\n"), "{name}");
            assert!(computer.write("{}\n", &file.revision).unwrap());
        }
    }

    #[test]
    fn a_download_that_was_cut_off_starts_over() {
        let server = Server::new();
        server.commit(&[(FILE, "1")]);
        let computer = server.computer("a");
        computer.read().unwrap();
        fs::write(computer.folder.join("shallow.lock"), "").unwrap();
        let other = server.computer("b");
        let read = other.read().unwrap();
        assert!(other.write("2", &read.revision).unwrap());
        assert_eq!(computer.read().unwrap().content.as_deref(), Some("2"));
    }

    #[test]
    fn a_damaged_copy_is_downloaded_again() {
        let server = Server::new();
        server.commit(&[(FILE, "1")]);
        let computer = server.computer("a");
        computer.read().unwrap();
        remove(&computer.folder.join("objects")).unwrap();
        // The first try finds out, unless git gets by without it.
        let _ = computer.read();
        assert_eq!(computer.read().unwrap().content.as_deref(), Some("1"));
    }

    #[test]
    fn the_other_files_stay_as_they_were() {
        let server = Server::new();
        server.commit(&[
            ("README.md", "Hi"),
            ("zsh/ñ.txt", "x"),
            ("ñ", "x"),
            ("z ", "x"),
            (FILE, "{\"a\":1}"),
        ]);
        let before = server.git(&["ls-tree", "-r", "trunk"]);
        let computer = server.computer("a");
        let file = computer.read().unwrap();
        assert_eq!(file.content.as_deref(), Some("{\"a\":1}"));
        assert_eq!(file.revision.branch, "trunk");

        assert!(computer.write("{\"a\":2}", &file.revision).unwrap());
        assert_eq!(server.git(&["show", "trunk:settings.json"]), "{\"a\":2}");
        assert_eq!(server.git(&["rev-list", "--count", "trunk"]), "2");
        let others = |tree: &str| {
            tree.lines()
                .filter(|line| !line.ends_with(FILE))
                .map(str::to_owned)
                .collect::<Vec<_>>()
        };
        let after = server.git(&["ls-tree", "-r", "trunk"]);
        assert_eq!(others(&after), others(&before));
        assert_eq!(others(&after).len(), 4);
    }

    #[test]
    fn a_change_never_goes_over_another_computers() {
        let server = Server::new();
        server.commit(&[(FILE, "0")]);
        let (first, second) = (server.computer("a"), server.computer("b"));
        let read = first.read().unwrap();
        let stale = second.read().unwrap();

        assert!(first.write("1", &read.revision).unwrap());
        assert!(!second.write("2", &stale.revision).unwrap());
        let fresh = second.read().unwrap();
        assert_eq!(fresh.content.as_deref(), Some("1"));
        assert!(second.write("2", &fresh.revision).unwrap());
        assert_eq!(first.read().unwrap().content.as_deref(), Some("2"));
    }

    #[test]
    fn two_computers_cant_both_start_an_empty_repository() {
        let server = Server::new();
        let (first, second) = (server.computer("a"), server.computer("b"));
        let read = first.read().unwrap();
        let stale = second.read().unwrap();
        assert!(first.write("1", &read.revision).unwrap());
        assert!(!second.write("2", &stale.revision).unwrap());
    }

    #[test]
    fn another_repository_starts_over() {
        let (one, two) = (Server::new(), Server::new());
        one.commit(&[(FILE, "1")]);
        two.commit(&[(FILE, "2")]);
        let mut computer = one.computer("a");
        assert_eq!(computer.read().unwrap().content.as_deref(), Some("1"));
        computer.url = format!("file://{}", two.path().display());
        assert_eq!(computer.read().unwrap().content.as_deref(), Some("2"));
    }

    #[test]
    fn only_a_plain_file_is_replaced() {
        assert!(with_file("120000 blob abc\tsettings.json", "def").is_err());
        assert!(with_file("040000 tree abc\tsettings.json", "def").is_err());
        assert_eq!(
            with_file("100644 blob abc\tsettings.json\n100644 blob 1\ta", "def").unwrap(),
            "100644 blob 1\ta\n100644 blob def\tsettings.json\n"
        );
    }

    #[test]
    fn a_missing_repository_says_so() {
        let server = Server::new();
        let mut computer = server.computer("a");
        computer.url = format!("file://{}/nope", server.root.path().display());
        assert!(computer.read().unwrap_err().contains("wasn't found"));
    }

    #[test]
    fn names_of_repositories_are_plain() {
        let env = Environment::fixture(Path::new("/nonexistent"));
        for name in ["", "-x", "a/b", "a b", ".git"] {
            assert!(
                create(&env, name).unwrap_err().contains("letters"),
                "{name}"
            );
        }
    }

    #[test]
    #[ignore = "reads a small public repository"]
    fn live_reads_a_public_repository() {
        let root = tempfile::tempdir().unwrap();
        let url = "https://github.com/octocat/Hello-World.git";
        let file = Repository::new(root.path().join("a"), url.into(), "https:ssh")
            .read()
            .unwrap();
        assert_eq!(file.content, None);
        assert_eq!(file.revision.branch, "master");
    }
}
