//! What rcode's commands need from whoever runs them: its folders, the state
//! they share and a way to tell the page about something.
//!
//! The desktop app and the server (`rcode serve`) both provide it, so every
//! command works in either. It's shaped like Tauri's own API, and a server
//! built without the `desktop` feature has no Tauri in it at all.
pub mod async_runtime;
mod ipc;
#[cfg(feature = "desktop")]
mod tauri_args;

pub use ipc::{Channel, IntoBody, InvokeResponseBody, Response, Upload};
use serde::Serialize;
use serde_json::Value;
use std::{
    any::{Any, TypeId},
    collections::HashMap,
    marker::PhantomData,
    ops::Deref,
    path::PathBuf,
    sync::Arc,
};

/// The name of the folder rcode's data is in, as in `tauri.conf.json`.
pub const IDENTIFIER: &str = "com.jralvarenga.rcode";

type Emit = Box<dyn Fn(&str, Value) -> Result<(), String> + Send + Sync>;

struct Inner {
    paths: Paths,
    states: HashMap<TypeId, Arc<dyn Any + Send + Sync>>,
    emit: Emit,
}

/// rcode as its commands see it. Cloning it is cheap.
#[derive(Clone)]
pub struct AppHandle(Arc<Inner>);

/// Where rcode keeps its things.
#[derive(Clone, Debug)]
pub struct Paths {
    pub data: PathBuf,
    pub home: PathBuf,
    /// What comes with rcode, such as the Graphify worker.
    pub resources: PathBuf,
}

impl Paths {
    #[expect(clippy::unnecessary_wraps, reason = "it's shaped like Tauri's")]
    pub fn app_data_dir(&self) -> Result<PathBuf, String> {
        Ok(self.data.clone())
    }

    #[expect(clippy::unnecessary_wraps, reason = "it's shaped like Tauri's")]
    pub fn home_dir(&self) -> Result<PathBuf, String> {
        Ok(self.home.clone())
    }
}

/// Something every command shares, by its type.
pub struct State<'a, T>(Arc<T>, PhantomData<&'a T>);

impl<T> Deref for State<'_, T> {
    type Target = T;

    fn deref(&self) -> &T {
        &self.0
    }
}

pub struct Builder {
    paths: Paths,
    states: HashMap<TypeId, Arc<dyn Any + Send + Sync>>,
}

impl Builder {
    pub fn new(paths: Paths) -> Self {
        Self {
            paths,
            states: HashMap::new(),
        }
    }

    pub fn manage<T: Send + Sync + 'static>(mut self, state: T) -> Self {
        self.states.insert(TypeId::of::<T>(), Arc::new(state));
        self
    }

    /// `emit` passes an event on to the page.
    pub fn build(
        self,
        emit: impl Fn(&str, Value) -> Result<(), String> + Send + Sync + 'static,
    ) -> AppHandle {
        AppHandle(Arc::new(Inner {
            paths: self.paths,
            states: self.states,
            emit: Box::new(emit),
        }))
    }
}

impl AppHandle {
    pub fn path(&self) -> &Paths {
        &self.0.paths
    }

    /// Panics when it was never managed, which is a mistake in rcode.
    pub fn state<T: Send + Sync + 'static>(&self) -> State<'static, T> {
        self.try_state()
            .unwrap_or_else(|| panic!("{} isn't managed", std::any::type_name::<T>()))
    }

    pub fn try_state<T: Send + Sync + 'static>(&self) -> Option<State<'static, T>> {
        let state = Arc::clone(self.0.states.get(&TypeId::of::<T>())?);
        Some(State(state.downcast().ok()?, PhantomData))
    }

    pub fn emit(&self, event: &str, payload: impl Serialize) -> Result<(), String> {
        let payload = serde_json::to_value(payload).map_err(|error| error.to_string())?;
        (self.0.emit)(event, payload)
    }
}

/// rcode as the desktop app runs it.
#[cfg(feature = "desktop")]
pub fn of(app: &tauri::AppHandle) -> AppHandle {
    use tauri::Manager;
    app.state::<AppHandle>().inner().clone()
}

/// Everything the commands share, whoever runs them.
pub fn builder(paths: Paths) -> Builder {
    use crate::{
        accounts, agents, browser, computers, context_maps, history, mcp, projects, remote,
        terminals, usage,
    };
    Builder::new(paths)
        .manage(browser::BrowserState::default())
        .manage(agents::TaskState::default())
        .manage(agents::sessions::SessionState::default())
        .manage(agents::tools::AgentTools::default())
        .manage(mcp::McpState::default())
        .manage(accounts::TaskState::default())
        .manage(history::HistoryState::default())
        .manage(context_maps::ContextMaps::default())
        .manage(projects::CloneState::default())
        .manage(usage::UsageState::default())
        .manage(terminals::Terminals::default())
        .manage(remote::Remote::default())
        .manage(computers::Ssh::default())
}
