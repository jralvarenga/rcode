//! MCP servers in Settings: rcode's own, which every chat's agent gets, and
//! those each agent has by itself (FR-AG-6).
//!
//! It works like T3 Code's: a server here is handed to each session when its
//! CLI starts, and no CLI's own files are ever written.
mod config;
pub mod found;
mod icons;
mod oauth;
mod relay;

use crate::{
    agents::tools::ToolAccess,
    app::{AppHandle, State},
    cli::environment::{self, Environment},
    secrets::{
        self, op, refs,
        vault::{Vault, VaultRef},
    },
};
use config::{Form, Saved, Transport};
use found::Found;
pub use relay::relay;
use reqwest::Method;
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime},
};

/// How old a key from 1Password can be when a session starts, so one that
/// changed there gets to the next chats.
const KEY_FRESH_FOR: Duration = Duration::from_secs(60 * 60);
/// A key read just now that a server refuses is wrong, not old.
const KEY_JUST_READ: Duration = Duration::from_secs(60);
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

/// The servers in `mcp.json`, read once.
#[derive(Default)]
pub struct Store {
    saved: Mutex<Option<(PathBuf, Saved)>>,
    /// Held while a server's token is renewed, so one isn't renewed twice: a
    /// server can take back a sign-in whose old token is used again.
    renewing: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    /// The sign-ins waiting for the browser.
    waiting: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// The keys the servers read from 1Password.
    vault: Vault,
}

/// Why a server can't be used yet.
enum Missing {
    Variables(Vec<String>),
    Key(VaultRef),
}

#[derive(Default)]
pub struct McpState(pub Arc<Store>);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn now() -> i64 {
    chrono::DateTime::<chrono::Utc>::from(SystemTime::now()).timestamp_millis()
}

/// A server for a session that is starting.
pub enum Launch {
    /// The CLI runs it, with every variable filled in.
    Command {
        name: String,
        command: String,
        args: Vec<String>,
        env: Vec<(String, String)>,
    },
    /// The CLI reaches it through the relay, at an address of this computer.
    Remote { name: String, url: String },
}

impl Launch {
    pub fn name(&self) -> &str {
        match self {
            Self::Command { name, .. } | Self::Remote { name, .. } => name,
        }
    }
}

/// What a session needs to get the servers. They are read each time its CLI
/// starts, so a restart brings the latest.
pub struct ServerAccess {
    store: Arc<Store>,
    /// Where the relay answers. A server's name goes after it.
    relay: String,
    pub token: String,
}

impl ServerAccess {
    pub fn new(app: &AppHandle, tools: &ToolAccess) -> Result<Self, String> {
        Ok(Self {
            store: store(app)?,
            relay: tools.relay(),
            token: tools.token.clone(),
        })
    }

    pub fn servers(&self, env: &Environment) -> Vec<Launch> {
        self.store.launch(env, &self.relay)
    }

    pub fn left_out(&self) -> Vec<String> {
        self.store.left_out()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Servers {
    servers: Vec<Shown>,
    agent_servers_off: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Shown {
    name: String,
    is_enabled: bool,
    is_signed_in: bool,
    server: Form,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Status {
    Connected,
    /// A command that is there. It only runs with an agent.
    Command,
    NoCommand,
    NeedsSignIn,
    /// It refused what it was sent, and offers no sign-in.
    Refused,
    Unreachable {
        /// What it answered, when it did.
        code: Option<u16>,
    },
    /// It names variables that aren't set.
    MissingVariables {
        names: Vec<String>,
    },
    /// 1Password is locked, or doesn't have one of its keys.
    UnreadableKey {
        reference: String,
    },
}

impl Store {
    /// Where the file is. The first call of the app says it.
    fn open(&self, path: impl FnOnce() -> Result<PathBuf, String>) -> Result<(), String> {
        let mut slot = lock(&self.saved);
        if slot.is_none() {
            let path = path()?;
            let saved = Saved::read(&path)?;
            *slot = Some((path, saved));
        }
        Ok(())
    }

    fn read<T>(&self, look: impl FnOnce(&Saved) -> T) -> Option<T> {
        lock(&self.saved).as_ref().map(|(_, saved)| look(saved))
    }

    /// Changes the servers, and keeps what was there when that can't be saved.
    fn change<T>(&self, change: impl FnOnce(&mut Saved) -> Result<T, String>) -> Result<T, String> {
        let mut slot = lock(&self.saved);
        let (path, saved) = slot.as_mut().ok_or("The MCP servers weren't read.")?;
        let mut next = saved.clone();
        let result = change(&mut next)?;
        next.write(path)?;
        *saved = next;
        Ok(result)
    }

    fn show(&self) -> Result<Servers, String> {
        self.read(|saved| Servers {
            servers: saved
                .servers
                .iter()
                .map(|(name, server)| Shown {
                    name: name.clone(),
                    is_enabled: server.is_enabled,
                    is_signed_in: saved.sign_ins.contains_key(name),
                    server: server.transport.form(),
                })
                .collect(),
            agent_servers_off: saved.left_out(),
        })
        .ok_or_else(|| "The MCP servers weren't read.".into())
    }

    fn transport(&self, name: &str) -> Option<Transport> {
        self.read(|saved| Some(saved.servers.get(name)?.transport.clone()))?
    }

    /// A server with its variables and its keys filled in.
    fn fill(&self, env: &Environment, transport: &Transport) -> Result<Transport, Missing> {
        let transport = transport.expand(env).map_err(Missing::Variables)?;
        let keys = self.vault.read(env, &transport.vault_refs(), None);
        transport.with_vault(&keys).map_err(Missing::Key)
    }

    /// Reads a server's keys again after it refused them.
    fn forget_keys(&self, name: &str) {
        if let Some(transport) = self.transport(name) {
            self.vault.forget(&transport.vault_refs(), KEY_JUST_READ);
        }
    }

    /// A server that is on, with everything filled in.
    fn usable(&self, env: &Environment, name: &str) -> Option<Transport> {
        let transport = self.read(|saved| {
            let server = saved.servers.get(name)?;
            server.is_enabled.then(|| server.transport.clone())
        })??;
        self.fill(env, &transport).ok()
    }

    /// What a new session gets. A server that names a variable that isn't set,
    /// or a key 1Password doesn't give, is left out, and Settings says so.
    fn launch(&self, shell: &Environment, relay: &str) -> Vec<Launch> {
        let servers = self
            .read(|saved| {
                let on = saved.servers.iter().filter(|(_, server)| server.is_enabled);
                on.map(|(name, server)| (name.clone(), server.transport.clone()))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        // All together, so 1Password asks once.
        let wanted: Vec<_> = servers
            .iter()
            .flat_map(|(_, one)| one.vault_refs())
            .collect();
        let keys = self.vault.read(shell, &wanted, Some(KEY_FRESH_FOR));
        servers
            .into_iter()
            .filter_map(|(name, transport)| {
                let transport = transport.expand(shell).ok()?.with_vault(&keys).ok()?;
                Some(match transport {
                    Transport::Stdio { command, args, env } => Launch::Command {
                        name,
                        // Some CLIs only start a whole path.
                        command: find_command(shell, &command)
                            .map_or(command, |path| path.to_string_lossy().into_owned()),
                        args,
                        env: env.into_iter().map(|one| (one.name, one.value)).collect(),
                    },
                    Transport::Http { .. } => {
                        let url = format!("{relay}{name}");
                        Launch::Remote { name, url }
                    }
                })
            })
            .collect()
    }

    /// The agents' own servers a session leaves out.
    fn left_out(&self) -> Vec<String> {
        self.read(Saved::left_out).unwrap_or_default()
    }

    /// The token of a server's sign-in, renewed when it's about to end or when
    /// the server `refused` it.
    fn token(&self, env: &Environment, name: &str, refused: Option<&str>) -> Option<String> {
        let gate = Arc::clone(lock(&self.renewing).entry(name.to_owned()).or_default());
        let _renewing = lock(&gate);
        let (grant, transport) = self.read(|saved| {
            let grant = saved.sign_ins.get(name)?.clone();
            Some((grant, saved.servers.get(name)?.transport.clone()))
        })??;
        let Ok(Transport::Http { url, .. }) = transport.expand(env) else {
            return None;
        };
        // A variable in the address can lead somewhere else than it did.
        if grant.url != url {
            return None;
        }
        // Another request can have renewed it while this one waited.
        let is_refused = refused.is_some_and(|token| token == grant.access_token);
        if !is_refused && grant.is_fresh(now()) {
            return Some(grant.access_token);
        }
        // Its client's secret can be in 1Password, which only a renewal needs.
        let result = match self.fill(env, &transport) {
            Ok(Transport::Http { oauth, .. }) => oauth::renew(&grant, oauth.as_ref(), now()),
            _ => return (!is_refused && !grant.is_over(now())).then_some(grant.access_token),
        };
        let is_current = |saved: &Saved| {
            saved
                .sign_ins
                .get(name)
                .is_some_and(|known| known.access_token == grant.access_token)
        };
        match result {
            Ok(newer) => {
                let token = newer.access_token.clone();
                self.change(|saved| {
                    // It can be signed out or changed while this waited.
                    if is_current(saved) {
                        saved.sign_ins.insert(name.to_owned(), newer);
                        Ok(token)
                    } else {
                        Err(String::new())
                    }
                })
                .ok()
            }
            Err(oauth::RenewError::Refused) if is_refused || grant.is_over(now()) => {
                let _ = self.change(|saved| {
                    if is_current(saved) {
                        saved.sign_ins.remove(name);
                    }
                    Ok(())
                });
                None
            }
            Err(_) => (!is_refused && !grant.is_over(now())).then_some(grant.access_token),
        }
    }

    /// Asks a server whether it answers, the way an agent does first.
    fn check(&self, env: &Environment, name: &str) -> Result<Status, String> {
        let transport = self
            .transport(name)
            .ok_or_else(|| format!("{name} was removed."))?;
        self.vault.retry(&transport.vault_refs());
        let transport = match self.fill(env, &transport) {
            Ok(transport) => transport,
            Err(Missing::Variables(names)) => return Ok(Status::MissingVariables { names }),
            Err(Missing::Key(key)) => {
                let reference = key.reference;
                return Ok(Status::UnreadableKey { reference });
            }
        };
        let url = match &transport {
            Transport::Stdio { command, .. } => {
                return Ok(if find_command(env, command).is_some() {
                    Status::Command
                } else {
                    Status::NoCommand
                });
            }
            Transport::Http { url, .. } => url.clone(),
        };
        let token = self.token(env, name, None);
        let response =
            relay::request(Method::POST, &transport, token.as_deref()).and_then(|request| {
                request
                    .header("Accept", "application/json, text/event-stream")
                    .timeout(CHECK_TIMEOUT)
                    .json(&icons::hello("2025-06-18"))
                    .send()
                    .ok()
            });
        let Some(response) = response else {
            return Ok(Status::Unreachable { code: None });
        };
        Ok(match response.status().as_u16() {
            200..=299 => {
                if let Some(session) = relay::session(&response) {
                    relay::end_session(&transport, token.as_deref(), &session);
                }
                Status::Connected
            }
            401 | 403 if oauth::offers_sign_in(&url) => Status::NeedsSignIn,
            401 | 403 => {
                self.forget_keys(name);
                Status::Refused
            }
            code => Status::Unreachable { code: Some(code) },
        })
    }

    fn sign_in(
        &self,
        env: &Environment,
        name: &str,
        open: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<(), String> {
        let transport = self
            .transport(name)
            .ok_or_else(|| format!("{name} was removed."))?;
        let expanded = self
            .fill(env, &transport)
            .map_err(|missing| match missing {
                Missing::Variables(names) => format!("{} isn't set.", names.join(", ")),
                Missing::Key(key) => op::unreadable(&key.reference),
            })?;
        let Transport::Http { url, oauth, .. } = expanded else {
            return Err(format!("{name} is a command, which has no sign-in."));
        };
        let is_canceled = Arc::new(AtomicBool::new(false));
        // Only the last one asked for goes on.
        let before = lock(&self.waiting).insert(name.to_owned(), Arc::clone(&is_canceled));
        if let Some(before) = before {
            before.store(true, Ordering::Relaxed);
        }
        let result = oauth::sign_in(name, &url, oauth.as_ref(), &is_canceled, open, now);
        {
            let mut waiting = lock(&self.waiting);
            if waiting
                .get(name)
                .is_some_and(|last| Arc::ptr_eq(last, &is_canceled))
            {
                waiting.remove(name);
            }
        }
        // Canceling isn't a failure, whatever it stopped in the middle of.
        if is_canceled.load(Ordering::Relaxed) {
            return Ok(());
        }
        let grant = result?;
        self.change(|saved| {
            let is_same = saved
                .servers
                .get(name)
                .is_some_and(|server| server.transport == transport);
            if !is_same {
                return Err(format!("{name} changed meanwhile. Sign in again."));
            }
            saved.sign_ins.insert(name.to_owned(), grant);
            Ok(())
        })
    }

    /// Stops waiting for the browser.
    fn cancel(&self, name: &str) {
        if let Some(waiting) = lock(&self.waiting).remove(name) {
            waiting.store(true, Ordering::Relaxed);
        }
    }
}

/// Where a command is, looked up as the login shell does.
pub fn find_command(env: &Environment, command: &str) -> Option<PathBuf> {
    let path = Path::new(command);
    if path.components().count() > 1 {
        return environment::executable(path).then(|| path.to_owned());
    }
    env.resolve(command)
}

/// The servers, read from the app's data the first time.
pub fn store(app: &AppHandle) -> Result<Arc<Store>, String> {
    let store = Arc::clone(&app.state::<McpState>().0);
    store.open(|| {
        let folder = app.path().app_data_dir();
        Ok(folder.map_err(|error| error.to_string())?.join("mcp.json"))
    })?;
    Ok(store)
}

/// Runs something that reads files or waits for a server off the main thread.
async fn run<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Store) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(move || work(&*store(&app)?))
        .await
        .map_err(|_| "Something went wrong with the MCP servers. Try again.".to_owned())?
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn mcp_servers(app: AppHandle) -> Result<Servers, String> {
    run(app, Store::show).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_mcp_server(
    app: AppHandle,
    name: String,
    server: Form,
    is_new: bool,
) -> Result<Servers, String> {
    run(app, move |store| {
        store.change(|saved| saved.put(&name, server, is_new))?;
        // Saving it again is a way to get a key that changed.
        if let Some(transport) = store.transport(&name) {
            store.vault.forget(&transport.vault_refs(), Duration::ZERO);
        }
        store.show()
    })
    .await
}

/// Adds or changes a server for an agent, which gives its secrets as one-use
/// references from `request_secret`. Everything else is checked before they
/// are used up, so a request that fails can be sent again with them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_agent_mcp_server(
    app: AppHandle,
    name: String,
    server: Form,
    is_new: bool,
    owner: refs::Owner,
) -> Result<Servers, String> {
    let folder = secrets::refs_folder(&app);
    run(app, move |store| {
        store.change(|saved| put_with_refs(saved, &folder, &name, server, is_new, &owner))?;
        store.show()
    })
    .await
}

fn put_with_refs(
    saved: &mut Saved,
    folder: &Path,
    name: &str,
    server: Form,
    is_new: bool,
    owner: &refs::Owner,
) -> Result<(), String> {
    let before = saved.servers.get(name).map(|server| &server.transport);
    if before.is_some_and(|before| server.moves_secrets(before)) {
        return Err(
            "A saved secret only goes to the command or address it was saved for. \
             Ask for it again with request_secret."
                .into(),
        );
    }
    if server.names_vault() {
        return Err("Only the person can point a server at 1Password.".into());
    }
    let wanted = server.refs();
    let taking = refs::taking(folder);
    let values = taking
        .look(&wanted, owner, SystemTime::now())
        .map_err(|refused| refused.message().to_owned())?;
    saved.put(name, server.with_refs(&values)?, is_new)?;
    taking.take(&wanted);
    Ok(())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn enable_mcp_server(
    app: AppHandle,
    name: String,
    is_enabled: bool,
) -> Result<Servers, String> {
    run(app, move |store| {
        store.change(|saved| {
            let server = saved.servers.get_mut(&name);
            server
                .ok_or_else(|| format!("{name} was removed."))?
                .is_enabled = is_enabled;
            Ok(())
        })?;
        store.show()
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remove_mcp_server(app: AppHandle, name: String) -> Result<Servers, String> {
    run(app, move |store| {
        store.cancel(&name);
        store.change(|saved| {
            saved.remove(&name);
            Ok(())
        })?;
        store.show()
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn check_mcp_server(app: AppHandle, name: String) -> Result<Status, String> {
    run(app, move |store| {
        store.check(&environment::get(false), &name)
    })
    .await
}

/// The icon of one of rcode's servers, when it has one.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn mcp_server_icon(app: AppHandle, name: String) -> Result<Option<String>, String> {
    run(app, move |store| {
        Ok(icons::of_server(store, &environment::get(false), &name))
    })
    .await
}

/// The icon of the site at the address of an agent's own server.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn mcp_site_icon(address: String) -> Result<Option<String>, String> {
    crate::app::async_runtime::spawn_blocking(move || icons::of_address(&address))
        .await
        .map_err(|_| "The icon couldn't be read.".to_owned())
}

/// Opens a page in the browser of the computer rcode runs on, which the
/// sign-in comes back to.
#[cfg(feature = "desktop")]
fn open_page(page: &str) -> Result<(), String> {
    tauri_plugin_opener::open_url(page, None::<&str>).map_err(|error| error.to_string())
}

/// The same for a server without the libraries of a window.
#[cfg(not(feature = "desktop"))]
fn open_page(page: &str) -> Result<(), String> {
    let opener = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let status = std::process::Command::new(opener)
        .arg(page)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .map_err(|error| error.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("This computer has none to show it.".into())
    }
}

/// Opens a server's sign-in in the browser and waits until it's approved.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sign_in_mcp_server(app: AppHandle, name: String) -> Result<Servers, String> {
    run(app, move |store| {
        store.sign_in(&environment::get(false), &name, |page| {
            open_page(page).map_err(|error| format!("The browser couldn't be opened. {error}"))
        })?;
        store.show()
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn cancel_mcp_sign_in(state: State<'_, McpState>, name: String) {
    state.0.cancel(&name);
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sign_out_mcp_server(app: AppHandle, name: String) -> Result<Servers, String> {
    run(app, move |store| {
        store.change(|saved| {
            saved.sign_ins.remove(&name);
            Ok(())
        })?;
        store.show()
    })
    .await
}

/// Lists the servers the agents' own files name, for the person and for each
/// of the `folders` of their projects.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn found_mcp_servers(folders: Vec<PathBuf>) -> Result<Vec<Found>, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        found::list(&environment::get(false), &folders)
    })
    .await
    .map_err(|_| "The agents' MCP servers couldn't be read. Try again.".to_owned())
}

/// Leaves an agent's own server out of rcode's chats, or lets it back in.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn leave_out_agent_server(
    app: AppHandle,
    name: String,
    is_off: bool,
) -> Result<Servers, String> {
    run(app, move |store| {
        store.change(|saved| saved.leave_out(name, is_off))?;
        store.show()
    })
    .await
}

#[cfg(test)]
pub mod tests;
