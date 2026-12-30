//! How the desktop app finds the server on this computer, starts it, and
//! reaches the ones on others.
use super::{
    PROTOCOL, cli,
    place::{self, Lock, Record, build, find},
    service,
};
use crate::{
    app::{AppHandle, Paths, async_runtime},
    computers, private_file,
};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    process::{Command, Stdio},
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};
use tokio::net::{TcpListener, TcpStream};

const SETTINGS: &str = "server-settings.json";
/// Longer than a server takes to save, end its agents and let go of the data.
const HANDOVER: Duration = Duration::from_secs(12);
/// Its engine and the login shell take a moment the first time.
const START_MOMENT: Duration = Duration::from_secs(2);
const START_PATIENCE: Duration = Duration::from_secs(20);

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    is_enabled: bool,
}

/// Held while this app runs the chats itself.
static OWN_LOCK: Mutex<Option<Lock>> = Mutex::new(None);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerStatus {
    is_enabled: bool,
    is_running: bool,
    starts_at_login: bool,
    can_start_at_login: bool,
}

fn settings(data: &Path) -> Settings {
    private_file::read(&data.join(SETTINGS))
        .ok()
        .flatten()
        .unwrap_or_default()
}

/// Runs work that waits on the server away from the window's thread.
async fn away<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

/// Where the page finds the chats: the address of this computer's server, or
/// `None` when this app runs them itself. Starts the server when it should run.
#[tauri::command]
pub async fn host_connection(app: AppHandle) -> Result<Option<String>, String> {
    away(move || connect(app.path())).await
}

/// The address of the server that runs the chats now, or `None` when this app
/// does. Only looks, unlike `host_connection`: the small window asks it, and
/// it must never start or replace the server the main window uses.
#[tauri::command]
pub async fn server_address(app: AppHandle) -> Result<Option<String>, String> {
    away(move || Ok(running_server(app.path()))).await
}

/// Asks the server how it is, so never call it from the window's thread.
pub fn running_server(paths: &Paths) -> Option<String> {
    let own = OWN_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    if own.is_some() {
        return None;
    }
    drop(own);
    find(&paths.data).map(|(record, _)| record.address())
}

fn connect(paths: &Paths) -> Result<Option<String>, String> {
    let mut own = OWN_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    // A page that reloads stays with this app.
    if own.is_some() {
        return Ok(None);
    }
    if let Some((record, health)) = find(&paths.data) {
        let is_current = record.build == build();
        // One from before an update goes on until its agents are done, unless
        // this page can't talk to it.
        if is_current || (health.is_busy && record.protocol == PROTOCOL) {
            return Ok(Some(record.address()));
        }
        cli::stop(&record, &paths.data, true)?;
        return start(paths).map(Some);
    }
    if settings(&paths.data).is_enabled {
        return start(paths).map(Some);
    }
    let started = Instant::now();
    loop {
        *own = Lock::take(&paths.data)?;
        if own.is_some() {
            // One left by a server that crashed would look like a server.
            Record::remove(&paths.data);
            return Ok(None);
        }
        // A server that is starting has it, or one that is ending.
        if let Some((record, _)) = find(&paths.data) {
            return Ok(Some(record.address()));
        }
        let is_server = Record::read(&paths.data).is_some();
        if is_server && started.elapsed() > HANDOVER {
            return Err("rcode’s server has the chats and doesn’t answer.".into());
        }
        // Two apps with the same data, like one that is being developed.
        if !is_server && started.elapsed() > START_MOMENT {
            eprintln!("Another rcode has the same data open.");
            return Ok(None);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

/// Starts the server on its own, so it stays when this app quits.
fn start(paths: &Paths) -> Result<String, String> {
    let arguments = place::serve_command(paths)?;
    let (program, arguments) = arguments.split_first().ok_or("There is no program.")?;
    std::fs::create_dir_all(&paths.data).map_err(|error| error.to_string())?;
    let log = place::open_log(&place::log_file(&paths.data)).map_err(|error| error.to_string())?;
    let errors = log.try_clone().map_err(|error| error.to_string())?;
    let mut command = Command::new(program);
    command
        .args(arguments)
        .stdin(Stdio::null())
        .stdout(log)
        .stderr(errors);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: setsid is async-signal-safe and touches no Rust state.
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x8;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x200;
        command.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    let mut server = command
        .spawn()
        .map_err(|error| format!("rcode’s server couldn’t start. {error}"))?;
    let record = wait_for_server(&paths.data, START_PATIENCE);
    if record.is_none() {
        // It must not come up later, next to an app that runs the chats.
        let _ = server.kill();
        let _ = server.wait();
    }
    let record = record.ok_or("rcode’s server couldn’t start. Its log is in server.log.")?;
    // `rcode stop` can have turned it off, and Settings says that it's on.
    if let Err(error) = service::resume(&paths.home, &paths.data) {
        eprintln!("rcode couldn't turn its task on again: {error}");
    }
    // Waited for, so it leaves nothing behind when it ends before this app.
    std::thread::spawn(move || server.wait());
    Ok(record.address())
}

fn wait_for_server(data: &Path, patience: Duration) -> Option<Record> {
    let deadline = Instant::now() + patience;
    loop {
        if let Some((record, _)) = find(data) {
            return Some(record);
        }
        if Instant::now() > deadline {
            return None;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[tauri::command]
pub async fn server_status(app: AppHandle) -> Result<ServerStatus, String> {
    away(move || {
        let paths = app.path();
        Ok(ServerStatus {
            is_enabled: settings(&paths.data).is_enabled,
            is_running: find(&paths.data).is_some(),
            starts_at_login: service::is_installed(&paths.home, &paths.data),
            can_start_at_login: service::is_supported(),
        })
    })
    .await
}

/// Chooses whether the chats run in a server from the next launch on, and
/// whether it starts at sign-in. Turning it off stops the one that runs.
#[tauri::command]
pub async fn set_server(
    app: AppHandle,
    is_enabled: bool,
    starts_at_login: bool,
) -> Result<(), String> {
    away(move || {
        let paths = app.path();
        if is_enabled && starts_at_login {
            service::write(paths)?;
        } else {
            service::uninstall_for(&paths.home, &paths.data)?;
        }
        private_file::write(&paths.data.join(SETTINGS), &Settings { is_enabled })?;
        if !is_enabled && let Some((record, _)) = find(&paths.data) {
            cli::stop(&record, &paths.data, false)?;
        }
        Ok(())
    })
    .await
}

/// Opens a way to a paired computer's server and returns the address the page
/// connects to. The page only talks to this computer, which passes everything
/// on as it is, because a webview may refuse other computers' plain addresses.
#[tauri::command]
pub async fn open_computer(app: AppHandle, id: String) -> Result<String, String> {
    let (host, ticket) = computers::open(&app, &id).await?;
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|error| error.to_string())?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    async_runtime::spawn(async move {
        // One page, once: the ticket in its address doesn't work again.
        let accepted = tokio::time::timeout(Duration::from_secs(30), listener.accept()).await;
        let Ok(Ok((mut page, _))) = accepted else {
            return;
        };
        if let Ok(mut there) = TcpStream::connect(&host).await {
            let _ = tokio::io::copy_bidirectional(&mut page, &mut there).await;
        }
    });
    Ok(format!(
        "ws://127.0.0.1:{port}/rcode/host?wsTicket={ticket}"
    ))
}
