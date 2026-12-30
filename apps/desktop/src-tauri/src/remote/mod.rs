//! Lets T3 Code's apps reach rcode from other devices (FR-RM-1), by answering
//! T3 Code's own server protocol. Chats live in the page, so this holds only
//! the network: pairing, sessions and sockets. The page answers what comes
//! through them.
pub mod assets;
mod auth;
pub mod connect;
pub mod guests;
mod hooks;
mod hub;
mod network;
pub mod outside;
mod server;

use crate::app::{AppHandle, State, async_runtime::JoinHandle};
use crate::server::{Server, device_router, web_router};
use auth::{Access, Saved};
pub use auth::{CodeFor, IDLE_MS, Introduction, PairError};
use hub::{Closed, Notice, lock};
pub use hub::{Hub, now};
use network::{Address, AddressKind, addresses};
use qrcode::{Color, EcLevel, QrCode};
use serde::Serialize;
pub use server::{COMPUTER_SCOPE, OPERATE, PAIRING_CODE, READ, TOKEN_EXCHANGE};
use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex},
};
use tokio::net::TcpListener;

#[derive(Default)]
pub struct Remote {
    hub: tokio::sync::OnceCell<Arc<Hub>>,
    connect: tokio::sync::OnceCell<Arc<connect::Connect>>,
    /// Agents outside rcode, on a switch and a port of their own.
    outside: outside::OutsideState,
    server: Mutex<Option<Running>>,
    ssh_server: tokio::sync::OnceCell<Running>,
    /// Starting and stopping one at a time.
    switch: tokio::sync::Mutex<()>,
}

struct Running {
    port: u16,
    task: JoinHandle<()>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteDevice {
    id: String,
    label: String,
    device_type: String,
    os: Option<String>,
    can_operate: bool,
    /// Whether it's another computer with rcode.
    is_computer: bool,
    /// Whether it's a browser with rcode's own page.
    is_browser: bool,
    can_use_terminals: bool,
    created_at: i64,
    last_seen_at: i64,
    is_connected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    is_enabled: bool,
    is_running: bool,
    name: String,
    port: u16,
    /// Whether another app has the port that paired devices know.
    has_moved: bool,
    addresses: Vec<Address>,
    devices: Vec<RemoteDevice>,
}

/// A way to pair, over one of this computer's addresses.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingLink {
    kind: AddressKind,
    host: String,
    url: String,
    /// The QR code of the link that opens the app, as an SVG path.
    qr_path: String,
    /// How many squares wide the QR code is.
    qr_size: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pairing {
    code: String,
    expires_at: i64,
    port: u16,
    links: Vec<PairingLink>,
}

async fn hub(app: &AppHandle, state: &Remote) -> Result<Arc<Hub>, String> {
    state
        .hub
        .get_or_try_init(|| async {
            let path = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())?
                .join("remote.json");
            let saved = Saved::read(&path)?;
            let label = crate::workspace_changes::workspace_machine().await;
            let app = app.clone();
            let resources = app.path().resources.join("web/guest");
            let hub = Arc::new(Hub::new(Access::new(saved), path, label, move |notice| {
                if notice == Notice::Guests {
                    return app.emit("guests-changed", ()).is_ok();
                }
                if notice == Notice::Changed {
                    // Settings has to read again, when someone looks at it.
                    return app.emit("remote-changed", ()).is_ok();
                }
                let told = app.emit("remote-event", notice);
                if let Err(error) = &told {
                    eprintln!("rcode couldn't pass on a remote event: {error}");
                }
                told.is_ok()
            }));
            hub.guests.set_page(resources);
            Ok(hub)
        })
        .await
        .cloned()
}

/// Everything devices and other computers can reach.
fn routes(app: &AppHandle, hub: &Arc<Hub>) -> axum::Router {
    // The page trusts a cookie, so no other origin may read its answers.
    let nearby = axum::middleware::from_fn(server::only_nearby);
    let router =
        server::router(hub.clone()).merge(guests::router(hub.clone()).layer(nearby.clone()));
    // Another computer's window needs a server to come and go from.
    if app.try_state::<Server>().is_none() {
        return router;
    }
    let guard = axum::middleware::from_fn(server::guard);
    router
        .merge(device_router(app.clone()).layer(guard))
        .merge(web_router(app, hub).layer(nearby))
}

/// Opens the paired-computer routes on loopback without enabling LAN access.
pub async fn ssh_access(app: &AppHandle, pair: bool) -> Result<serde_json::Value, String> {
    let state = app.state::<Remote>();
    let hub = hub(app, &state).await?;
    let running = state
        .ssh_server
        .get_or_try_init(|| async {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
                .await
                .map_err(|error| error.to_string())?;
            let port = listener
                .local_addr()
                .map_err(|error| error.to_string())?
                .port();
            let guard = axum::middleware::from_fn(server::guard);
            let routes = server::ssh_router(hub.clone())
                .merge(device_router(app.clone()).layer(guard))
                .into_make_service_with_connect_info::<SocketAddr>();
            let task = crate::app::async_runtime::spawn(async move {
                if let Err(error) = axum::serve(listener, routes).await {
                    eprintln!("rcode stopped listening for SSH computers: {error}");
                }
            });
            Ok::<_, String>(Running { port, task })
        })
        .await?;
    let code = if pair {
        Some(hub.access(|access| access.create_ssh_code(now()))?)
    } else {
        None
    };
    Ok(serde_json::json!({
        "port": running.port,
        "code": code,
        "environmentId": hub.descriptor()["environmentId"]
    }))
}

/// Starts listening, on the usual port when it's free.
async fn start(app: &AppHandle, hub: &Arc<Hub>, state: &Remote) -> Result<(), String> {
    if lock(&state.server).is_some() {
        return Ok(());
    }
    let wanted = hub.access(|access| access.saved.port);
    let listener = match listen(wanted).await {
        Ok(listener) => listener,
        Err(_) => listen(0)
            .await
            .map_err(|error| format!("rcode can't listen for devices: {error}"))?,
    };
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    // Paired devices only find the port they know, so another one is kept only
    // while there are none. Otherwise the usual one is tried again next time.
    hub.change::<_, String>(|access| {
        if access.saved.devices.is_empty() {
            access.saved.port = port;
        }
        Ok(())
    })?;
    let app = routes(app, hub).into_make_service_with_connect_info::<SocketAddr>();
    let task = crate::app::async_runtime::spawn(async move {
        if let Err(error) = axum::serve(listener, app).await {
            eprintln!("rcode stopped listening for devices: {error}");
        }
    });
    *lock(&state.server) = Some(Running { port, task });
    Ok(())
}

async fn listen(port: u16) -> std::io::Result<TcpListener> {
    TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await
}

fn halt(hub: &Hub, state: &Remote) {
    if let Some(running) = lock(&state.server).take() {
        running.task.abort();
    }
    // T3 Connect has a switch of its own.
    hub.disconnect_all(|device| !connect::is_session(device));
}

fn status(app: &AppHandle, hub: &Hub, state: &Remote) -> RemoteStatus {
    let running = lock(&state.server).as_ref().map(|running| running.port);
    let saved = hub.access(|access| access.saved.clone());
    let mut connected = hub.connected_devices();
    // One with the window has a socket of another kind.
    if let Some(server) = app.try_state::<Server>() {
        connected.extend(server.seat.device());
    }
    RemoteStatus {
        is_enabled: saved.is_enabled,
        is_running: running.is_some(),
        name: hub.label().to_owned(),
        port: running.unwrap_or(saved.port),
        has_moved: running.is_some_and(|port| port != saved.port),
        addresses: addresses(),
        devices: saved
            .devices
            .into_iter()
            .map(|device| RemoteDevice {
                is_connected: connected.contains(&device.id),
                id: device.id,
                label: device.label,
                device_type: device.device_type,
                os: device.os,
                can_operate: device.can_operate,
                is_computer: device.is_computer,
                is_browser: device.is_browser,
                can_use_terminals: device.can_use_terminals,
                created_at: device.created_at,
                last_seen_at: device.last_seen_at,
            })
            .collect(),
    }
}

/// The page is ready to answer. It calls this each time it loads, so sockets
/// that an earlier page served are closed and their apps connect again.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remote_ready(
    app: AppHandle,
    state: State<'_, Remote>,
) -> Result<serde_json::Value, String> {
    let _turn = state.switch.lock().await;
    let hub = hub(&app, &state).await?;
    hub.disconnect_all(|_| true);
    hub.set_ready();
    // The page still needs its descriptor if listening fails. It can then
    // answer clients after the user restarts remote access in Settings.
    if hub.access(|access| access.saved.is_enabled)
        && let Err(error) = start(&app, &hub, &state).await
    {
        eprintln!("rcode couldn't start remote access: {error}");
    }
    // Before T3 Connect, whose tunnel lets outside agents in too.
    if let Err(error) = outside::resume(&app, &state).await {
        eprintln!("rcode couldn't let outside agents in: {error}");
    }
    if let Err(error) = connect::resume(&app, &state).await {
        eprintln!("rcode couldn't start T3 Connect: {error}");
    }
    Ok(serde_json::json!({
        "environment": hub.descriptor(),
        "auth": server::auth_descriptor(),
        "home": app.path().home_dir().map_err(|error| error.to_string())?,
    }))
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remote_status(
    app: AppHandle,
    state: State<'_, Remote>,
) -> Result<RemoteStatus, String> {
    let hub = hub(&app, &state).await?;
    Ok(status(&app, &hub, &state))
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn set_remote_enabled(
    app: AppHandle,
    state: State<'_, Remote>,
    is_enabled: bool,
) -> Result<RemoteStatus, String> {
    let _turn = state.switch.lock().await;
    let hub = hub(&app, &state).await?;
    if is_enabled {
        start(&app, &hub, &state).await?;
    }
    let saved = hub.change::<_, String>(|access| {
        access.saved.is_enabled = is_enabled;
        access.drop_code();
        Ok(())
    });
    if !is_enabled || saved.is_err() {
        halt(&hub, &state);
        close_pages(&app, |_| true);
    }
    saved?;
    Ok(status(&app, &hub, &state))
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_remote_pairing(
    app: AppHandle,
    state: State<'_, Remote>,
    kind: Option<CodeFor>,
) -> Result<Pairing, String> {
    let _turn = state.switch.lock().await;
    let hub = hub(&app, &state).await?;
    let port = lock(&state.server)
        .as_ref()
        .map(|running| running.port)
        .ok_or("Turn on remote access first.")?;
    let kind = kind.unwrap_or_default();
    if kind == CodeFor::Browser && app.try_state::<Server>().is_none() {
        return Err("Turn on “Run as a server” to use rcode from a browser.".into());
    }
    let (code, expires_at) = hub.access(|access| access.create_code(now(), kind))?;
    let links = addresses()
        .into_iter()
        .map(|found| pairing_link(&found, port, &code, kind))
        .collect::<Result<_, _>>()?;
    Ok(Pairing {
        code,
        expires_at,
        port,
        links,
    })
}

fn pairing_link(
    found: &Address,
    port: u16,
    code: &str,
    kind: CodeFor,
) -> Result<PairingLink, String> {
    let host = format!("http://{}:{port}", found.address);
    if kind == CodeFor::Browser {
        // A phone's camera opens it as it is.
        let url = format!("{host}/#token={code}");
        let (qr_path, qr_size) = draw_qr(&url)?;
        return Ok(PairingLink {
            kind: found.kind,
            host,
            url,
            qr_path,
            qr_size,
        });
    }
    let url = format!("{host}/pair#token={code}");
    // Only these need escaping, since the rest of the link is made here.
    let escaped = url
        .replace(':', "%3A")
        .replace('/', "%2F")
        .replace('#', "%23")
        .replace('=', "%3D");
    let (qr_path, qr_size) = draw_qr(&format!("t3code://pair?pairingUrl={escaped}"))?;
    Ok(PairingLink {
        kind: found.kind,
        host,
        url,
        qr_path,
        qr_size,
    })
}

/// Draws a QR code as one path, a row of squares at a time.
fn draw_qr(text: &str) -> Result<(String, usize), String> {
    let code =
        QrCode::with_error_correction_level(text, EcLevel::M).map_err(|error| error.to_string())?;
    let size = code.width();
    let mut path = String::new();
    for (index, color) in code.to_colors().into_iter().enumerate() {
        if color == Color::Dark {
            path += &format!("M{} {}h1v1h-1z", index % size, index / size);
        }
    }
    Ok((path, size))
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn revoke_remote_device(
    app: AppHandle,
    state: State<'_, Remote>,
    device_id: String,
) -> Result<RemoteStatus, String> {
    let hub = hub(&app, &state).await?;
    hub.change::<_, String>(|access| {
        access.revoke(&device_id);
        Ok(())
    })?;
    hub.disconnect_all(|device| device == device_id);
    close_pages(&app, |device| device == device_id);
    Ok(status(&app, &hub, &state))
}

/// Closes the window of a computer that may not have it open anymore.
fn close_pages(app: &AppHandle, is_theirs: impl Fn(&str) -> bool) {
    if let Some(server) = app.try_state::<Server>() {
        server.seat.remove_devices(is_theirs);
    }
}

/// Holds devices off while there is no page to answer them.
pub fn pause(state: &Remote) {
    if let Some(hub) = state.hub.get() {
        hub.pause();
    }
}

/// How others tell this computer from the rest.
pub async fn environment_id(app: &AppHandle) -> Result<String, String> {
    let hub = hub(app, &app.state()).await?;
    Ok(hub.access(|access| access.saved.environment_id.clone()))
}

/// Uses up the ticket of a paired computer or browser, and says which one it
/// is.
pub async fn take_window_ticket(app: &AppHandle, ticket: &str) -> Option<String> {
    let hub = hub(app, &app.state()).await.ok()?;
    hub.take_ticket(ticket)
        .filter(auth::Device::has_window)
        .map(|device| device.id)
}

/// Whether a computer or a browser is still paired and may connect.
pub async fn may_have_window(app: &AppHandle, id: &str) -> bool {
    let Ok(hub) = hub(app, &app.state()).await else {
        return false;
    };
    hub.access(|access| {
        let devices = &access.saved.devices;
        access.saved.is_enabled && devices.iter().any(|one| one.id == id && one.has_window())
    })
}

/// Says which webhooks of workflows there are, each time they change. Until
/// the page has, requests to them are told to come back later.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn set_workflow_hooks(
    app: AppHandle,
    state: State<'_, Remote>,
    hooks: Vec<hooks::Hook>,
) -> Result<(), String> {
    hub(&app, &state).await?.set_hooks(hooks);
    Ok(())
}

/// Answers what another computer or a webhook asked.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn remote_answer(
    state: State<'_, Remote>,
    id: u64,
    answer: serde_json::Value,
    error: Option<String>,
) {
    if let Some(hub) = state.hub.get() {
        hub.answer(id, error.map_or(Ok(answer), Err));
    }
}

/// Sends the page's messages to a connection, in order. The page waits for
/// this before it sends more.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remote_send(
    app: AppHandle,
    state: State<'_, Remote>,
    connection: u64,
    frames: Vec<String>,
) -> Result<(), String> {
    hub(&app, &state).await?.send(connection, frames).await;
    Ok(())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remote_close(
    app: AppHandle,
    state: State<'_, Remote>,
    connection: u64,
) -> Result<(), String> {
    hub(&app, &state)
        .await?
        .disconnect(connection, Closed::ByRcode);
    Ok(())
}

#[cfg(test)]
mod tests;
