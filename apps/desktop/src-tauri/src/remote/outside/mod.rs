//! Lets agents that run outside rcode, such as Claude Code in a terminal,
//! Codex or ChatGPT, read and start its chats over MCP (FR-OR-9), after T3
//! Code's outside agents.
//!
//! It has a switch of its own, off by default, and a listener of its own on
//! `127.0.0.1` only, so it works without remote access on the network. The
//! page answers the tools, through the same hub as another computer's calls,
//! with `from: "outside"`.
mod oauth;
mod routes;
#[cfg(test)]
mod tests;

use super::{Remote, hub::lock};
use crate::app::{AppHandle, State, async_runtime::JoinHandle};
pub use oauth::Level;
use oauth::{Outside, Saved};
use serde::Serialize;
use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, Mutex},
};
use tokio::net::TcpListener;

const FILE: &str = "outside-agents.json";

/// What `rcode mcp url` says: the address agents on this computer add, and
/// whether they can use it. Reads the file only, so no server is needed.
pub fn describe_address(data: &std::path::Path) -> Result<String, String> {
    let saved = oauth::Saved::read(&data.join(FILE))?;
    let url = format!("http://127.0.0.1:{}/mcp", saved.port);
    Ok(if saved.is_enabled {
        url
    } else {
        format!(
            "{url}\nIt's off: turn on “Let other apps use rcode” in Settings → Other apps first."
        )
    })
}

/// The agents and sign-ins, and a way to tell Settings that they changed.
pub struct Store {
    outside: Mutex<Outside>,
    notify: Box<dyn Fn() + Send + Sync>,
}

impl Store {
    pub fn new(outside: Outside, notify: impl Fn() + Send + Sync + 'static) -> Self {
        Self {
            outside: Mutex::new(outside),
            notify: Box::new(notify),
        }
    }

    pub fn with<T>(&self, work: impl FnOnce(&mut Outside) -> T) -> T {
        work(&mut lock(&self.outside))
    }

    /// Changes what is saved, and saves it. Nothing changes when it can't be.
    pub fn change<T, E: From<String>>(&self, work: impl FnOnce(&mut Outside) -> Result<T, E>) -> Result<T, E> {
        let mut outside = lock(&self.outside);
        let before = outside.saved.clone();
        let result = work(&mut outside)?;
        if outside.saved != before
            && let Err(message) = outside.save()
        {
            outside.saved = before;
            return Err(message.into());
        }
        Ok(result)
    }

    /// Saves when an agent was last here, which can wait for the next time.
    pub fn save_quietly(&self) {
        if let Err(message) = lock(&self.outside).save() {
            eprintln!("rcode couldn't save when an outside agent was last here: {message}");
        }
    }

    /// Settings has to read again.
    pub fn changed(&self) {
        (self.notify)();
    }
}

#[derive(Default)]
pub struct OutsideState {
    store: tokio::sync::OnceCell<Arc<Store>>,
    server: Mutex<Option<Running>>,
    /// Starting and stopping one at a time.
    switch: tokio::sync::Mutex<()>,
}

struct Running {
    port: u16,
    task: JoinHandle<()>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutsideStatus {
    is_enabled: bool,
    is_running: bool,
    port: u16,
    /// Where agents on this computer connect.
    url: String,
    /// Where cloud apps connect, through T3 Connect's tunnel, while it runs.
    tunnel_url: Option<String>,
    waiting: Vec<WaitingSignIn>,
    agents: Vec<OutsideAgent>,
}

/// A sign-in the person hasn't answered.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WaitingSignIn {
    id: String,
    name: String,
    redirect_host: String,
    asks: Level,
    /// The letters its sign-in page shows.
    check: String,
    /// It came through the tunnel, not from this computer.
    is_remote: bool,
    created_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutsideAgent {
    id: String,
    name: String,
    redirect_host: String,
    level: Level,
    created_at: i64,
    last_used_at: i64,
    expires_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalCode {
    code: String,
    expires_at: i64,
}

async fn store(app: &AppHandle, state: &Remote) -> Result<Arc<Store>, String> {
    state
        .outside
        .store
        .get_or_try_init(|| async {
            let path = app
                .path()
                .app_data_dir()
                .map_err(|error| error.to_string())?
                .join(FILE);
            let saved = Saved::read(&path)?;
            let notifier = app.clone();
            let store = Arc::new(Store::new(Outside::new(saved, path), move || {
                let _ = notifier.emit("outside-changed", ());
            }));
            // T3 Connect's tunnel reaches the same agents.
            let hub = super::hub(app, state).await?;
            hub.outside.set(store.clone()).ok();
            Ok(store)
        })
        .await
        .cloned()
}

/// What T3 Connect's tunnel reaches, once outside agents were read.
pub fn tunnel_router(connect: &Arc<super::connect::Connect>) -> axum::Router {
    let Some(store) = connect.hub.outside.get() else {
        return axum::Router::new();
    };
    routes::router(routes::Shared {
        store: store.clone(),
        hub: connect.hub.clone(),
        place: routes::Place::Tunnel(connect.clone()),
    })
}

/// Starts listening, when it's on. The page calls this each time it loads.
pub async fn resume(app: &AppHandle, state: &Remote) -> Result<(), String> {
    let _turn = state.outside.switch.lock().await;
    let store = store(app, state).await?;
    if store.with(|outside| outside.saved.is_enabled) {
        start(app, state, &store).await?;
    }
    Ok(())
}

async fn start(app: &AppHandle, state: &Remote, store: &Arc<Store>) -> Result<(), String> {
    if lock(&state.outside.server).is_some() {
        return Ok(());
    }
    let wanted = store.with(|outside| outside.saved.port);
    let listener = match listen(wanted).await {
        Ok(listener) => listener,
        Err(_) => listen(0)
            .await
            .map_err(|error| format!("rcode can't listen for outside agents: {error}"))?,
    };
    let port = listener.local_addr().map_err(|error| error.to_string())?.port();
    // Agents remember the address, so another port is kept only while none
    // signed in.
    store.change::<_, String>(|outside| {
        if outside.saved.grants.is_empty() {
            outside.saved.port = port;
        }
        Ok(())
    })?;
    let hub = super::hub(app, state).await?;
    let shared = routes::Shared {
        store: store.clone(),
        hub,
        place: routes::Place::Loopback(port),
    };
    let service = routes::router(shared).into_make_service_with_connect_info::<SocketAddr>();
    let task = crate::app::async_runtime::spawn(async move {
        if let Err(error) = axum::serve(listener, service).await {
            eprintln!("rcode stopped listening for outside agents: {error}");
        }
    });
    *lock(&state.outside.server) = Some(Running { port, task });
    Ok(())
}

/// Only this computer: other devices reach it through T3 Connect's tunnel.
async fn listen(port: u16) -> std::io::Result<TcpListener> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await
}

fn halt(state: &Remote, store: &Store) {
    if let Some(running) = lock(&state.outside.server).take() {
        running.task.abort();
    }
    store.with(Outside::pause);
}

async fn status(state: &Remote, store: &Store) -> OutsideStatus {
    let tunnel = match state.connect.get() {
        Some(connect) => connect.public_host().await,
        None => None,
    };
    let running = lock(&state.outside.server).as_ref().map(|running| running.port);
    let now = super::now();
    store.with(|outside| {
        if outside.drop_expired(now)
            && let Err(message) = outside.save()
        {
            eprintln!("rcode couldn't forget outside agents whose sign-in ended: {message}");
        }
        let port = running.unwrap_or(outside.saved.port);
        OutsideStatus {
            is_enabled: outside.saved.is_enabled,
            is_running: running.is_some(),
            port,
            url: format!("http://127.0.0.1:{port}/mcp"),
            tunnel_url: tunnel.map(|host| format!("https://{host}/mcp")),
            waiting: outside
                .waiting(now)
                .into_iter()
                .map(|request| WaitingSignIn {
                    redirect_host: request.redirect_host(),
                    is_remote: request.issuer.starts_with("https://"),
                    check: request.check,
                    id: request.id,
                    name: request.name,
                    asks: request.asks,
                    created_at: request.created_at,
                })
                .collect(),
            agents: outside
                .saved
                .grants
                .iter()
                .map(|grant| OutsideAgent {
                    id: grant.id.clone(),
                    name: grant.name.clone(),
                    redirect_host: grant.redirect_host.clone(),
                    level: grant.level,
                    created_at: grant.created_at,
                    last_used_at: grant.last_used_at,
                    expires_at: grant.expires_at,
                })
                .collect(),
        }
    })
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn outside_status(app: AppHandle, state: State<'_, Remote>) -> Result<OutsideStatus, String> {
    let store = store(&app, &state).await?;
    Ok(status(&state, &store).await)
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn set_outside_enabled(
    app: AppHandle,
    state: State<'_, Remote>,
    is_enabled: bool,
) -> Result<OutsideStatus, String> {
    let _turn = state.outside.switch.lock().await;
    let store = store(&app, &state).await?;
    if is_enabled {
        start(&app, &state, &store).await?;
    }
    let saved = store.change::<_, String>(|outside| {
        outside.saved.is_enabled = is_enabled;
        Ok(())
    });
    if !is_enabled || saved.is_err() {
        halt(&state, &store);
    }
    saved?;
    store.changed();
    Ok(status(&state, &store).await)
}

/// The person approves a sign-in in rcode, which is the proof that it's them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn approve_outside_sign_in(
    app: AppHandle,
    state: State<'_, Remote>,
    request_id: String,
    level: Level,
) -> Result<OutsideStatus, String> {
    let store = store(&app, &state).await?;
    store.with(|outside| outside.approve(&request_id, level, super::now()))?;
    store.changed();
    Ok(status(&state, &store).await)
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn deny_outside_sign_in(
    app: AppHandle,
    state: State<'_, Remote>,
    request_id: String,
) -> Result<OutsideStatus, String> {
    let store = store(&app, &state).await?;
    store.with(|outside| outside.deny(&request_id, super::now()))?;
    store.changed();
    Ok(status(&state, &store).await)
}

/// A one-time code to type on the sign-in page, for when rcode's window isn't
/// at hand.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_outside_code(
    app: AppHandle,
    state: State<'_, Remote>,
    level: Level,
) -> Result<ApprovalCode, String> {
    let store = store(&app, &state).await?;
    if lock(&state.outside.server).is_none() {
        return Err("Turn on “Let other apps use rcode” first.".into());
    }
    let (code, expires_at) = store.with(|outside| outside.create_approval_code(level, super::now()))?;
    Ok(ApprovalCode { code, expires_at })
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn revoke_outside_agent(
    app: AppHandle,
    state: State<'_, Remote>,
    agent_id: String,
) -> Result<OutsideStatus, String> {
    let store = store(&app, &state).await?;
    store.change::<_, String>(|outside| {
        outside.revoke(&agent_id);
        Ok(())
    })?;
    store.changed();
    Ok(status(&state, &store).await)
}
