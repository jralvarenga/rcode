//! Where the server keeps its things, and how the app and the command line
//! find the one that runs.
use crate::{app::Paths, private_file};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use std::{
    ffi::OsString,
    fs::{self, File},
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
    time::{Duration, UNIX_EPOCH},
};

const RECORD: &str = "server.json";
const LOCK: &str = "server.lock";
/// The answer comes from this computer, so a slow one isn't there.
const ANSWER_PATIENCE: Duration = Duration::from_secs(3);

/// Windows opens a console for each program that wants one, unless told not to.
#[cfg(windows)]
pub const NO_WINDOW: u32 = 0x0800_0000;

/// How to reach the server that runs. Only this user can read it.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Record {
    pub pid: u32,
    pub port: u16,
    pub token: String,
    pub protocol: u32,
    /// Tells one build of rcode from another, which versions don't while
    /// rcode is being developed.
    pub build: String,
}

/// What the server says about itself.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    pub version: String,
    pub is_busy: bool,
    /// Who runs the chats: `window`, `engine` or nobody yet.
    pub page: Option<String>,
    pub working: u32,
    pub waiting: u32,
}

impl Record {
    pub fn new(port: u16, token: String) -> Self {
        Self {
            pid: std::process::id(),
            port,
            token,
            protocol: super::PROTOCOL,
            build: build(),
        }
    }

    pub fn read(data: &Path) -> Option<Self> {
        private_file::read(&data.join(RECORD)).ok().flatten()
    }

    pub fn write(&self, data: &Path) -> Result<(), String> {
        private_file::write(&data.join(RECORD), self)
    }

    pub fn remove(data: &Path) {
        let _ = fs::remove_file(data.join(RECORD));
    }

    /// Where a page connects. It has the token, so it's never logged.
    pub fn address(&self) -> String {
        format!(
            "ws://127.0.0.1:{}/rcode/host?token={}",
            self.port, self.token
        )
    }

    /// Asks the server something. Nothing else can listen there with its token.
    pub fn ask(&self, method: reqwest::Method, path: &str) -> Result<String, String> {
        self.ask_within(ANSWER_PATIENCE, method, path)
    }

    /// The same for what takes the server longer, like asking T3.
    pub fn ask_within(
        &self,
        patience: Duration,
        method: reqwest::Method,
        path: &str,
    ) -> Result<String, String> {
        let client = reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(patience)
            .build()
            .map_err(|error| error.to_string())?;
        let answer = client
            .request(method, format!("http://127.0.0.1:{}{path}", self.port))
            .bearer_auth(&self.token)
            .send()
            .map_err(|_| "rcode’s server doesn’t answer.".to_owned())?;
        let is_fine = answer.status().is_success();
        let text = answer.text().map_err(|error| error.to_string())?;
        if is_fine { Ok(text) } else { Err(text) }
    }

    pub fn health(&self) -> Option<Health> {
        let text = self.ask(reqwest::Method::GET, "/rcode/status").ok()?;
        serde_json::from_str(&text).ok()
    }
}

/// The server that runs with this data, if there is one.
pub fn find(data: &Path) -> Option<(Record, Health)> {
    let record = Record::read(data)?;
    let health = record.health()?;
    Some((record, health))
}

/// Changes with every build, by the program's own file.
pub fn build() -> String {
    let file = program().and_then(|path| path.metadata().ok());
    let made = file.as_ref().and_then(|file| {
        let made = file.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
        Some(made.as_millis())
    });
    format!(
        "{}-{}-{}",
        env!("CARGO_PKG_VERSION"),
        file.map_or(0, |file| file.len()),
        made.unwrap_or_default()
    )
}

/// rcode's own program, to start it again. An AppImage runs from a folder that
/// goes away with it, so there it's the image.
pub fn program() -> Option<PathBuf> {
    let program = std::env::current_exe().ok()?;
    let folder = std::env::var_os("APPDIR").map(PathBuf::from);
    let image = std::env::var_os("APPIMAGE").map(PathBuf::from);
    Some(image_of(&program, folder, image).unwrap_or(program))
}

/// The AppImage a program came in. A terminal in another app's AppImage passes
/// that one's on, so the program has to be inside it.
fn image_of(program: &Path, folder: Option<PathBuf>, image: Option<PathBuf>) -> Option<PathBuf> {
    image.filter(|_| folder.is_some_and(|folder| program.starts_with(folder)))
}

/// Starts the server with the same folders as `paths`, whoever runs this.
pub fn serve_command(paths: &Paths) -> Result<Vec<OsString>, String> {
    let program = program().ok_or("rcode can't find its own program.")?;
    let is_image = std::env::current_exe().ok().as_ref() != Some(&program);
    Ok(serve_arguments(program, paths, is_image))
}

fn serve_arguments(program: PathBuf, paths: &Paths, is_image: bool) -> Vec<OsString> {
    let mut command = vec![
        program.into(),
        "serve".into(),
        "--data".into(),
        paths.data.clone().into(),
    ];
    // An AppImage's are in a folder that is gone once this ends, and the server
    // finds the ones of its own.
    if !is_image {
        command.extend(["--resources".into(), paths.resources.clone().into()]);
    }
    command
}

/// Where a server without a terminal says what goes wrong.
pub fn log_file(data: &Path) -> PathBuf {
    data.join("server.log")
}

/// Starts over once it's large, since nobody reads that far back.
pub fn open_log(path: &Path) -> std::io::Result<File> {
    const LARGEST: u64 = 5 * 1024 * 1024;
    let is_large = path.metadata().is_ok_and(|file| file.len() > LARGEST);
    let mut options = File::options();
    options.create(true);
    if is_large {
        options.write(true).truncate(true);
    } else {
        options.append(true);
    }
    options.open(path)
}

/// Held by whoever has the data open, so a server and an app that runs the
/// chats itself never do at once.
#[derive(Debug)]
pub struct Lock {
    #[expect(dead_code, reason = "it's held while it's open")]
    file: File,
    data: PathBuf,
}

/// The data this process has open.
static OURS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

impl Lock {
    /// Returns `None` when somebody else has it.
    pub fn take(data: &Path) -> Result<Option<Self>, String> {
        fs::create_dir_all(data).map_err(|error| error.to_string())?;
        let file = File::options()
            .create(true)
            .truncate(false)
            .write(true)
            .open(data.join(LOCK))
            .map_err(|error| error.to_string())?;
        match file.try_lock() {
            Ok(()) => {
                let data = data.to_path_buf();
                OURS.lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(data.clone());
                Ok(Some(Self { file, data }))
            }
            Err(fs::TryLockError::WouldBlock) => Ok(None),
            Err(fs::TryLockError::Error(error)) => Err(error.to_string()),
        }
    }

    /// Whether this process has it.
    pub fn is_ours(data: &Path) -> bool {
        OURS.lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .any(|ours| ours == data)
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        OURS.lock()
            .unwrap_or_else(PoisonError::into_inner)
            .retain(|data| *data != self.data);
    }
}

pub fn random_token() -> Result<String, String> {
    let mut token = [0_u8; 32];
    getrandom::fill(&mut token).map_err(|error| error.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(token))
}

/// The folders of a server, the desktop app's own unless others are given.
pub fn paths(data: Option<PathBuf>, resources: Option<PathBuf>) -> Result<Paths, String> {
    let home = std::env::home_dir().ok_or("This user has no home folder.")?;
    let data = match data {
        // It's looked up from other folders too.
        Some(data) => std::path::absolute(data).map_err(|error| error.to_string())?,
        None => default_data(&home),
    };
    let resources = match resources {
        Some(resources) => std::path::absolute(resources).map_err(|error| error.to_string())?,
        None => default_resources()?,
    };
    Ok(Paths {
        data,
        home,
        resources,
    })
}

/// Where Tauri keeps the app's data on each system.
fn default_data(home: &Path) -> PathBuf {
    let set = |name: &str| {
        std::env::var_os(name)
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
    };
    let folder = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else if cfg!(windows) {
        set("APPDATA").unwrap_or_else(|| home.join("AppData/Roaming"))
    } else {
        set("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local/share"))
    };
    folder.join(crate::app::IDENTIFIER)
}

/// What comes with rcode: beside the program, or where each system's package
/// puts it.
fn default_resources() -> Result<PathBuf, String> {
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let program = program.canonicalize().unwrap_or(program);
    let folder = program.parent().ok_or("rcode has no folder.")?;
    let places = [
        folder.to_path_buf(),
        folder.join("../Resources"),
        folder.join("../lib/rcode"),
        PathBuf::from(env!("CARGO_MANIFEST_DIR")),
    ];
    let count = if cfg!(debug_assertions) { 4 } else { 3 };
    places
        .into_iter()
        .take(count)
        .find(|place| super::engine::program(place).is_file())
        .ok_or_else(|| "rcode's engine is missing. Say where it is with --resources.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_one_holds_the_data_at_a_time() {
        let folder = tempfile::tempdir().unwrap();
        let first = Lock::take(folder.path()).unwrap();
        assert!(first.is_some());
        assert!(Lock::take(folder.path()).unwrap().is_none());
        assert!(Lock::is_ours(folder.path()));
        drop(first);
        assert!(!Lock::is_ours(folder.path()));
        assert!(Lock::take(folder.path()).unwrap().is_some());
    }

    #[test]
    fn a_record_that_was_left_behind_is_no_server() {
        let folder = tempfile::tempdir().unwrap();
        assert!(find(folder.path()).is_none());
        // Bound and closed again, so nobody listens there.
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .and_then(|listener| listener.local_addr())
            .unwrap()
            .port();
        let record = Record::new(port, "token".into());
        record.write(folder.path()).unwrap();
        assert_eq!(Record::read(folder.path()).unwrap().port, port);
        assert!(find(folder.path()).is_none());
    }

    #[test]
    fn an_appimage_starts_from_the_image_and_its_own_resources() {
        let image = || Some(PathBuf::from("/apps/rcode.AppImage"));
        let folder = || Some(PathBuf::from("/tmp/.mount_a"));
        let inside = Path::new("/tmp/.mount_a/usr/bin/rcode");
        assert_eq!(image_of(inside, folder(), image()), image());
        // It was started from a terminal of an app that is one.
        assert_eq!(image_of(Path::new("/opt/rcode"), folder(), image()), None);
        let paths = Paths {
            data: "/data".into(),
            home: "/home/me".into(),
            resources: "/tmp/.mount_a/usr/lib/rcode".into(),
        };
        let command = serve_arguments("/r".into(), &paths, true);
        assert_eq!(command, ["/r", "serve", "--data", "/data"]);
        let command = serve_arguments("/r".into(), &paths, false);
        assert_eq!(command[4..], ["--resources", "/tmp/.mount_a/usr/lib/rcode"]);
    }

    #[cfg(unix)]
    #[test]
    fn only_this_user_can_read_the_record() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        Record::new(1, "token".into()).write(folder.path()).unwrap();
        let mode = fs::metadata(folder.path().join(RECORD))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o077, 0);
    }
}
