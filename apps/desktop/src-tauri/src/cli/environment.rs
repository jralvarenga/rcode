//! Captures the user's login-shell environment once for concurrent probes.
#[cfg(unix)]
use super::process;
use std::{
    collections::HashMap,
    ffi::{OsStr, OsString},
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
#[cfg(unix)]
use std::{
    sync::atomic::AtomicBool,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone)]
pub struct Environment {
    vars: HashMap<OsString, OsString>,
    home: PathBuf,
    dirs: Vec<PathBuf>,
    /// API keys saved in rcode, by the variable each CLI knows it as.
    keys: HashMap<&'static str, String>,
    /// The login shell couldn't be read, so `PATH` may be incomplete.
    pub shell_failed: bool,
}

/// How long a failed shell read is reused before trying again.
const RETRY_FAILED_SHELL: Duration = Duration::from_secs(60);

/// Refreshes asked for this close together share one read.
const SAME_REFRESH: Duration = Duration::from_millis(100);

/// The last read, with the moment it started.
static CACHE: OnceLock<Mutex<Option<(Instant, Environment)>>> = OnceLock::new();
static CAPTURING: Mutex<()> = Mutex::new(());

pub fn get(refresh: bool) -> Environment {
    let requested = Instant::now();
    let cache = CACHE.get_or_init(Default::default);
    let cached = || {
        let cache = cache.lock().unwrap();
        let (started, env) = cache.as_ref()?;
        let is_fresh = !refresh || *started + SAME_REFRESH >= requested;
        let is_usable = !env.shell_failed || started.elapsed() < RETRY_FAILED_SHELL;
        (is_fresh && is_usable).then(|| env.clone())
    };
    if let Some(env) = cached() {
        return env;
    }
    // Only those who need a new read wait for it. The rest use the last one.
    let _capturing = CAPTURING.lock().unwrap();
    if let Some(env) = cached() {
        return env;
    }
    let started = Instant::now();
    let env = Environment::capture();
    *cache.lock().unwrap() = Some((started, env.clone()));
    env
}

impl Environment {
    #[cfg(all(test, unix))]
    pub(crate) fn fixture(home: &Path) -> Self {
        let dirs = vec![
            home.to_owned(),
            PathBuf::from("/bin"),
            PathBuf::from("/usr/bin"),
        ];
        Self {
            vars: HashMap::from([("PATH".into(), std::env::join_paths(&dirs).unwrap())]),
            home: home.to_owned(),
            dirs,
            keys: HashMap::new(),
            shell_failed: false,
        }
    }

    fn capture() -> Self {
        let inherited: HashMap<_, _> = std::env::vars_os().collect();
        let home = inherited
            .get(OsStr::new("HOME"))
            .map(PathBuf::from)
            .or_else(|| inherited.get(OsStr::new("USERPROFILE")).map(PathBuf::from))
            .unwrap_or_else(|| PathBuf::from("/"));
        let mut vars = inherited.clone();
        let mut shell_failed = cfg!(unix);
        #[cfg(unix)]
        {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let begin = format!("RCODE_ENV_BEGIN_{}_{}", std::process::id(), nonce);
            let end = format!("RCODE_ENV_END_{}_{}", std::process::id(), nonce);
            let mut shell = Command::new(
                inherited
                    .get(OsStr::new("SHELL"))
                    .cloned()
                    .unwrap_or_else(|| "/bin/sh".into()),
            );
            shell.args(["-i", "-l", "-c", &format!("/usr/bin/printf '%s\\0' '{begin}'; /usr/bin/env -0; /usr/bin/printf '%s\\0' '{end}'")]).current_dir(&home);
            if let Some(result) = process::run(
                shell,
                Duration::from_secs(10),
                &AtomicBool::new(false),
                None,
                |_, _, _| false,
            ) && result.success()
                && let Some(parsed) = parse(&result.stdout, &begin, &end)
            {
                vars = parsed;
                shell_failed = false;
            }
        }
        let mut dirs = Vec::new();
        for path in [
            vars.get(OsStr::new("PATH")),
            inherited.get(OsStr::new("PATH")),
        ]
        .into_iter()
        .flatten()
        {
            dirs.extend(std::env::split_paths(path).map(|dir| {
                if dir.is_absolute() {
                    dir
                } else {
                    home.join(dir)
                }
            }));
        }
        dirs.extend([
            home.join(".local/bin"),
            home.join(".grok/bin"),
            "/opt/homebrew/bin".into(),
            "/usr/local/bin".into(),
            home.join(".bun/bin"),
            home.join(".opencode/bin"),
            home.join(".npm-global/bin"),
            home.join(".volta/bin"),
        ]);
        if let Ok(path) = std::env::join_paths(&dirs) {
            vars.insert("PATH".into(), path);
        }
        Self {
            vars,
            home,
            dirs,
            keys: HashMap::new(),
            shell_failed,
        }
    }

    /// Locates a CLI data directory using its login-shell override, if set.
    pub fn data_home(&self, variable: &str, default: &str) -> PathBuf {
        let Some(value) = self
            .vars
            .get(OsStr::new(variable))
            .filter(|value| !value.is_empty())
        else {
            return self.home.join(default);
        };
        let path = Path::new(value);
        self.home.join(path.strip_prefix("~").unwrap_or(path))
    }

    /// A variable of the login shell.
    pub fn var(&self, name: &str) -> Option<String> {
        Some(self.vars.get(OsStr::new(name))?.to_str()?.to_owned())
    }

    pub fn set(&mut self, name: &str, value: impl Into<OsString>) {
        self.vars.insert(name.into(), value.into());
    }

    pub fn unset(&mut self, name: &str) {
        self.vars.remove(OsStr::new(name));
    }

    /// Notes a key saved in rcode, which the commands started here don't get
    /// unless it's `set` too.
    pub fn add_key(&mut self, name: &'static str, value: String) {
        self.keys.insert(name, value);
    }

    /// A key saved in rcode, never one from the login shell.
    pub fn key(&self, name: &str) -> Option<&str> {
        self.keys.get(name).map(String::as_str)
    }

    pub fn key_names(&self) -> impl Iterator<Item = &'static str> {
        self.keys.keys().copied()
    }

    pub fn has_keys(&self) -> bool {
        !self.keys.is_empty()
    }

    pub fn home(&self) -> &Path {
        &self.home
    }

    pub fn resolve(&self, name: &str) -> Option<PathBuf> {
        self.resolve_all(name).next()
    }

    /// Every executable with this name, in `PATH` order.
    pub fn resolve_all(&self, name: &str) -> impl Iterator<Item = PathBuf> {
        self.dirs
            .iter()
            .map(move |dir| dir.join(name))
            .filter(|path| executable(path))
    }

    pub fn command(&self, path: &Path) -> Command {
        let mut command = Command::new(path);
        command
            .env_clear()
            .envs(&self.vars)
            .env("NO_COLOR", "1")
            .current_dir(&self.home);
        command
    }
}

pub(crate) fn executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

#[cfg(any(unix, test))]
fn parse(bytes: &[u8], begin: &str, end: &str) -> Option<HashMap<OsString, OsString>> {
    let start = bytes
        .windows(begin.len() + 1)
        .position(|window| window.ends_with(&[0]) && &window[..begin.len()] == begin.as_bytes())?
        + begin.len()
        + 1;
    let stop = bytes[start..]
        .windows(end.len() + 1)
        .position(|window| window.ends_with(&[0]) && &window[..end.len()] == end.as_bytes())?
        + start;
    let mut vars = HashMap::new();
    for item in bytes[start..stop].split(|byte| *byte == 0) {
        if let Some(eq) = item.iter().position(|byte| *byte == b'=') {
            #[cfg(unix)]
            let os = |bytes: &[u8]| {
                use std::os::unix::ffi::OsStringExt;
                OsString::from_vec(bytes.to_vec())
            };
            #[cfg(not(unix))]
            let os = |bytes: &[u8]| OsString::from(String::from_utf8_lossy(bytes).into_owned());
            vars.insert(os(&item[..eq]), os(&item[eq + 1..]));
        }
    }
    Some(vars)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn markers_and_multiline_values() {
        let vars = parse(
            b"banner\nBEGIN\0PATH=/bin\0VALUE=a\nb=c\0END\0bye",
            "BEGIN",
            "END",
        )
        .unwrap();
        assert_eq!(vars[OsStr::new("VALUE")], "a\nb=c");
        assert!(parse(b"BEGIN\0PATH=/bin\0", "BEGIN", "END").is_none());
    }
}
