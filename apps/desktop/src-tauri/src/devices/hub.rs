//! Expo Device Hub, the helper that streams simulators and Android devices and takes
//! touches and keys, as T3 Code uses it.
//!
//! It's installed from npm when the person sets it up, always the version and
//! files in `hub/package-lock.json`, and runs on this computer only. Its token
//! never leaves this process: the page gets video and sends input through
//! commands.
use super::{Platform, android_target_serial, blocking, valid_simulator};
use crate::cli::{
    environment::{self, Environment},
    process,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    io::{BufRead, BufReader},
    net::{Ipv4Addr, TcpListener},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        Arc, LazyLock, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Manager, State};

const MANIFEST: &str = include_str!("hub/package.json");
const LOCK: &str = include_str!("hub/package-lock.json");
/// The version `hub/package.json` asks for. A test keeps them the same.
const VERSION: &str = "0.26.1";
const ENTRY: &str = "node_modules/expo-device-hub/dist/server/cli.mjs";
/// The oldest Node.js its packages run on.
const NODE: (u32, u32) = (20, 9);
/// Ends the hub and what it started once rcode is gone. Quitting ends them
/// anyway, but a crash can't, so the hub watches the pipe only rcode holds.
const END_WITH_RCODE: &str = "data:text/javascript,\
process.stdin.on('end',()=>{\
try{process.kill(-process.pid,'SIGKILL')}catch{process.exit()}\
}).resume()";
const INSTALL_TIMEOUT: Duration = Duration::from_secs(600);
const START_TIMEOUT: Duration = Duration::from_secs(20);

static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        // The hub is on this computer, so a proxy could only get in the way.
        .no_proxy()
        .connect_timeout(Duration::from_secs(5))
        .build()
        .unwrap_or_default()
});

#[derive(Default)]
pub struct Hub {
    running: tokio::sync::Mutex<Option<Arc<Running>>>,
    installing: tokio::sync::Mutex<()>,
}

/// A hub that listens. Dropping it ends its process.
pub struct Running {
    port: u16,
    token: String,
    alive: Arc<AtomicBool>,
    _process: process::Live,
}

/// One device, as the hub knows it.
#[derive(Clone)]
pub struct Target {
    hub: Arc<Running>,
    pub platform: Platform,
    /// A simulator's identifier, or an Android device's serial.
    pub id: String,
    physical: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubStatus {
    is_installed: bool,
    version: &'static str,
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|data| data.join("device-hub"))
        .map_err(|error| error.to_string())
}

fn is_installed(folder: &Path) -> bool {
    folder.join(VERSION).join(ENTRY).is_file()
}

/// Whether live devices are set up.
#[tauri::command]
pub fn device_hub_status(app: AppHandle) -> Result<HubStatus, String> {
    Ok(HubStatus {
        is_installed: is_installed(&folder(&app)?),
        version: VERSION,
    })
}

/// Downloads the hub. Only the person starts this, never an agent.
#[tauri::command]
pub async fn install_device_hub(app: AppHandle, state: State<'_, Hub>) -> Result<(), String> {
    let _one = state.installing.lock().await;
    let folder = folder(&app)?;
    blocking(move || {
        if is_installed(&folder) {
            return Ok(());
        }
        install(&environment::get(true), &folder)
    })
    .await
}

fn install(env: &Environment, folder: &Path) -> Result<(), String> {
    node(env)?;
    let npm = env
        .resolve(if cfg!(windows) { "npm.cmd" } else { "npm" })
        .ok_or("Live devices need npm, which comes with Node.js. Install it from nodejs.org.")?;
    std::fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    // Moved in place once it's whole, so a download cut short never counts.
    let staging = tempfile::Builder::new()
        .prefix(".staging-")
        .tempdir_in(folder)
        .map_err(|error| error.to_string())?;
    for (name, text) in [("package.json", MANIFEST), ("package-lock.json", LOCK)] {
        std::fs::write(staging.path().join(name), text).map_err(|error| error.to_string())?;
    }
    let mut command = env.command(&npm);
    command
        .args(["ci", "--ignore-scripts", "--no-audit", "--no-fund"])
        .current_dir(staging.path());
    let result = process::run(
        command,
        INSTALL_TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or("Couldn’t start npm.")?;
    if !result.success() {
        let output = result.combined();
        return Err(if result.status.is_none() {
            "The download took too long. Check your connection and try again.".into()
        } else {
            output.trim().to_owned()
        });
    }
    if !staging.path().join(ENTRY).is_file() {
        return Err("The download is missing files. Try again.".into());
    }
    let place = folder.join(VERSION);
    if place.exists() {
        std::fs::remove_dir_all(&place).map_err(|error| error.to_string())?;
    }
    std::fs::rename(staging.path(), &place).map_err(|error| error.to_string())?;
    // Versions from before an update of rcode are of no use anymore.
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let is_version = name
            .to_string_lossy()
            .starts_with(|ch: char| ch.is_ascii_digit());
        if is_version && name != VERSION {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
    Ok(())
}

fn node(env: &Environment) -> Result<PathBuf, String> {
    let needs = format!(
        "Live devices need Node.js {}.{} or later. Install it from nodejs.org.",
        NODE.0, NODE.1
    );
    let node = env
        .resolve(if cfg!(windows) { "node.exe" } else { "node" })
        .ok_or_else(|| needs.clone())?;
    let mut command = env.command(&node);
    command.arg("--version");
    let version = super::run(command)?.text();
    match parse_version(&version) {
        Some(version) if version >= NODE => Ok(node),
        _ => Err(needs),
    }
}

fn parse_version(text: &str) -> Option<(u32, u32)> {
    let mut parts = text.trim().strip_prefix('v')?.split('.');
    Some((parts.next()?.parse().ok()?, parts.next()?.parse().ok()?))
}

/// The token in the link the hub prints once it listens.
fn printed_token(line: &str) -> Option<&str> {
    let token = line.split_once("?token=")?.1.split_whitespace().next()?;
    (!token.is_empty()).then_some(token)
}

fn start(folder: &Path) -> Result<Running, String> {
    if !is_installed(folder) {
        return Err("Live devices aren’t set up yet.".into());
    }
    let env = environment::get(false);
    let node = node(&env)?;
    let port = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .and_then(|listener| listener.local_addr())
        .map_err(|error| error.to_string())?
        .port();
    let mut command: Command = env.command(&node);
    command
        .args(["--import", END_WITH_RCODE])
        .arg(folder.join(VERSION).join(ENTRY))
        .args(["--host", "127.0.0.1", "--port", &port.to_string()])
        .args(["--require-token", "--hide-sidebar", "--hide-boot-device"])
        .env("EXPO_DEVICE_HUB_STATE_DIR", folder.join("state"));
    // Without ffmpeg the emulator encodes its own screen.
    if env.resolve("ffmpeg").is_none() {
        command.args(["--stream-source", "scrcpy"]);
    }
    let mut process = process::spawn(command).map_err(|error| error.to_string())?;
    let alive = Arc::new(AtomicBool::new(true));
    let (sender, printed) = mpsc::channel();
    // Both are read until the end, or the hub would block once a pipe is full.
    // What it prints can hold its token, so it's never logged.
    let last_error = Arc::new(Mutex::new(String::new()));
    if let Some(stderr) = process.stderr.take() {
        let last_error = Arc::clone(&last_error);
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    *last_error.lock().unwrap() = line;
                }
            }
        });
    }
    if let Some(stdout) = process.stdout.take() {
        let alive = Arc::clone(&alive);
        thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Some(token) = printed_token(&line) {
                    let _ = sender.send(token.to_owned());
                }
            }
            alive.store(false, Ordering::SeqCst);
        });
    }
    let token = printed.recv_timeout(START_TIMEOUT).map_err(|_| {
        let error = last_error.lock().unwrap().clone();
        if error.is_empty() {
            "The device helper didn’t start.".to_owned()
        } else {
            format!("The device helper didn’t start: {error}")
        }
    })?;
    Ok(Running {
        port,
        token,
        alive,
        _process: process,
    })
}

/// A running device, starting the hub when it isn't there.
pub async fn target(app: &AppHandle, platform: Platform, id: String) -> Result<Target, String> {
    let physical = matches!(platform, Platform::Android) && super::physical::serial(&id).is_some();
    let id = blocking(move || match platform {
        Platform::Ios => valid_simulator(&id).map(|()| id),
        Platform::Android => android_target_serial(&environment::get(false), &id),
    })
    .await?;
    let state = app.state::<Hub>();
    let mut running = state.running.lock().await;
    let hub = match &*running {
        Some(hub) if hub.alive.load(Ordering::SeqCst) => Arc::clone(hub),
        _ => {
            let folder = folder(app)?;
            let hub = Arc::new(blocking(move || start(&folder)).await?);
            *running = Some(Arc::clone(&hub));
            hub
        }
    };
    Ok(Target {
        hub,
        platform,
        id,
        physical,
    })
}

impl Target {
    /// The address of one of this device's endpoints.
    fn address(&self, scheme: &str, path: &str) -> String {
        let port = self.hub.port;
        let helper = match self.platform {
            Platform::Ios => "serve-sim/helper",
            Platform::Android => "serve-emu",
        };
        let mut url = reqwest::Url::parse(&format!(
            "{scheme}://127.0.0.1:{port}/vendor/{helper}/{path}"
        ))
        .expect("local device helper URL");
        // The simulators' socket only takes the device here, not in the path.
        url.query_pairs_mut().append_pair("device", &self.id);
        url.into()
    }

    pub async fn get(&self, path: &str) -> Result<reqwest::Response, String> {
        let response = HTTP
            .get(self.address("http", path))
            .bearer_auth(&self.hub.token)
            .send()
            .await
            .map_err(|_| "The device helper didn’t answer.".to_owned())?;
        if response.status().is_success() {
            return Ok(response);
        }
        if self.physical {
            return Err("The Android device helper could not complete the request.".into());
        }
        Err(refusal(response).await)
    }

    pub async fn get_json(&self, path: &str) -> Result<Value, String> {
        let read = async {
            self.get(path)
                .await?
                .json()
                .await
                .map_err(|_| "The device helper’s answer couldn’t be read.".to_owned())
        };
        tokio::time::timeout(Duration::from_secs(30), read)
            .await
            .map_err(|_| "The device took too long to answer.".to_owned())?
    }

    pub async fn post(&self, path: &str, body: &Value) -> Result<(), String> {
        let response = HTTP
            .post(self.address("http", path))
            .bearer_auth(&self.hub.token)
            .timeout(Duration::from_secs(20))
            .json(body)
            .send()
            .await
            .map_err(|_| "The device helper didn’t answer.".to_owned())?;
        if response.status().is_success() {
            return Ok(());
        }
        if self.physical {
            return Err("The Android device helper could not complete the request.".into());
        }
        Err(refusal(response).await)
    }

    pub async fn socket(&self) -> Result<Socket, String> {
        use tokio_tungstenite::tungstenite::{client::IntoClientRequest, http::HeaderValue};
        let path = match self.platform {
            Platform::Ios => "ws",
            Platform::Android => "ws?frame-meta=1",
        };
        let mut request = self
            .address("ws", path)
            .into_client_request()
            .map_err(|error| error.to_string())?;
        let token = HeaderValue::from_str(&format!("Bearer {}", self.hub.token))
            .map_err(|error| error.to_string())?;
        request.headers_mut().insert("Authorization", token);
        let connect = tokio_tungstenite::connect_async(request);
        tokio::time::timeout(Duration::from_secs(10), connect)
            .await
            .map_err(|_| "The device took too long to connect.".to_owned())?
            .map(|(socket, _)| socket)
            .map_err(|_| "Couldn’t connect to the device.".into())
    }
}

pub type Socket =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// Why the hub refused, in its own words when it has some.
async fn refusal(response: reqwest::Response) -> String {
    let status = response.status().as_u16();
    let body: Value = response.json().await.unwrap_or_default();
    ["error", "message"]
        .into_iter()
        .find_map(|key| {
            body[key]
                .as_str()
                .or_else(|| body[key]["message"].as_str())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| format!("The device helper refused the request ({status})."))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub struct TestHub(Arc<Running>);

    impl TestHub {
        pub fn device(&self, platform: Platform, id: String) -> Target {
            let hub = Arc::clone(&self.0);
            Target {
                hub,
                platform,
                id,
                physical: false,
            }
        }
    }

    pub fn install_for_test(env: &Environment, folder: &Path) {
        install(env, folder).unwrap();
        assert!(is_installed(folder));
    }

    pub fn start_for_test(folder: &Path) -> TestHub {
        TestHub(Arc::new(start(folder).unwrap()))
    }

    #[test]
    fn installs_the_version_it_looks_for() {
        let manifest: Value = serde_json::from_str(MANIFEST).unwrap();
        assert_eq!(manifest["dependencies"]["expo-device-hub"], VERSION);
        let lock: Value = serde_json::from_str(LOCK).unwrap();
        let packages = lock["packages"].as_object().unwrap();
        assert_eq!(packages["node_modules/expo-device-hub"]["version"], VERSION);
        // `npm ci` checks what it downloads against these.
        for (name, package) in packages.iter().filter(|(name, _)| !name.is_empty()) {
            assert!(package["integrity"].is_string(), "{name}");
        }
    }

    #[test]
    fn reads_what_it_prints() {
        assert_eq!(
            printed_token("  Local:   http://localhost:3400/?token=ab-C_1"),
            Some("ab-C_1")
        );
        assert_eq!(printed_token("  Local:   http://localhost:3400"), None);
        assert_eq!(parse_version("v20.9.0\n"), Some((20, 9)));
        assert!(parse_version("v18.20.1") < Some(NODE));
        assert_eq!(parse_version("nope"), None);
    }
}
