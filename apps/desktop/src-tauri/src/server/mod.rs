//! rcode without its window (FR-RM-2): `rcode serve` keeps the chats, agents,
//! terminals and remote access going when no window is open, on this computer
//! or on one without a screen.
//!
//! The chats live in a page, and only one page has them at a time. That's the
//! window while it's open, and the engine otherwise: the same code, without a
//! window. Agents belong to the server, so they go on while the page changes.
mod calls;
pub mod cli;
mod engine;
#[cfg(feature = "desktop")]
pub mod local;
pub mod place;
mod seat;
mod service;
mod socket;
mod web;

use crate::{
    agents::{
        self,
        sessions::{self, SessionState},
        tools::AgentTools,
    },
    app::{self, AppHandle, Paths, State},
    remote, terminals,
};
use place::{Lock, Record};
use seat::Seat;
use serde::{Deserialize, Serialize};
use std::{
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    process::Child,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tokio::{net::TcpListener, sync::Notify, time::Instant};

pub use socket::device_router;
pub use web::router as web_router;

/// Changes when a page and a server of different versions can't work together.
pub const PROTOCOL: u32 = 1;

/// How long the page gets to save when the server ends.
const SAVE_PATIENCE: Duration = Duration::from_secs(5);
/// How long agents and their commands get to end after that.
const END_PATIENCE: Duration = Duration::from_secs(4);

/// What the page says is going on, as it says it to the desktop app.
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    /// Chats whose agent, or a subagent of it, is working.
    pub working: u32,
    /// Chats whose agent can't go on without an answer.
    pub waiting: u32,
    /// Whether finished replies are still being summarized.
    pub is_finishing: bool,
    /// Whether the computer should stay awake while agents work.
    keeps_awake: bool,
}

pub struct Server {
    pub seat: Arc<Seat>,
    work: Mutex<Work>,
    /// Keeps the computer awake while it runs.
    awake: Mutex<Option<Child>>,
    token: String,
    stop: Notify,
    /// Whether another server starts right after this one, as in an update.
    is_replaced: AtomicBool,
}

impl Server {
    pub fn new(seat: Arc<Seat>, token: String) -> Self {
        Self {
            seat,
            work: Mutex::default(),
            awake: Mutex::default(),
            token,
            stop: Notify::new(),
            is_replaced: AtomicBool::new(false),
        }
    }
}

#[derive(Default)]
pub struct Options {
    pub data: Option<PathBuf>,
    pub resources: Option<PathBuf>,
    /// Whether to turn remote access on, for a computer without a window.
    pub is_remote: bool,
}

/// Runs the server until it's told to stop.
pub fn run(options: Options) -> Result<(), String> {
    let paths = place::paths(options.data, options.resources)?;
    std::fs::create_dir_all(&paths.data).map_err(|error| error.to_string())?;
    let lock = Lock::take(&paths.data)?
        .ok_or("rcode is already running here. `rcode status` says how.")?;
    app::async_runtime::block_on(serve(paths, options.is_remote, &lock))
}

async fn serve(paths: Paths, is_remote: bool, _lock: &Lock) -> Result<(), String> {
    let data = paths.data.clone();
    let seat = Arc::new(Seat::default());
    let token = place::random_token()?;
    let events = Arc::clone(&seat);
    let app = app::builder(paths)
        .manage(Server::new(Arc::clone(&seat), token.clone()))
        .build(move |event, payload| events.emit(event, &payload));
    crate::computers::capacity::track(&app);
    crate::agents::keys::set_up(&app);
    crate::comment_files::clean_up(&app);
    crate::history::reclaim::set_up(&app);
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|error| format!("rcode can't listen on this computer: {error}"))?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let router = socket::router(app.clone()).into_make_service_with_connect_info::<SocketAddr>();
    app::async_runtime::spawn(async move {
        if let Err(error) = axum::serve(listener, router).await {
            eprintln!("rcode stopped listening: {error}");
        }
    });
    let record = Record::new(port, token);
    record.write(&data)?;
    if is_remote {
        remote::set_remote_enabled(app.clone(), app.state(), true).await?;
    }
    app::async_runtime::spawn(engine::keep(app.clone(), record.address() + "&engine=true"));
    app::async_runtime::spawn(tidy(app.clone()));
    println!("rcode is running. Data: {}", data.display());
    wait_for_stop(&app).await;
    println!("rcode is stopping.");
    // Both take a moment, and neither needs the other.
    let is_replaced = app.state::<Server>().is_replaced.load(Ordering::Relaxed);
    tokio::join!(end(&app), remote::connect::close(&app, is_replaced));
    Record::remove(&data);
    Ok(())
}

/// Waits for `rcode stop`, Ctrl+C or the system.
async fn wait_for_stop(app: &AppHandle) {
    let server = app.state::<Server>();
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let (Ok(mut end), Ok(mut hang_up)) = (
            signal(SignalKind::terminate()),
            signal(SignalKind::hangup()),
        ) else {
            server.stop.notified().await;
            return;
        };
        loop {
            tokio::select! {
                () = server.stop.notified() => return,
                _ = tokio::signal::ctrl_c() => return,
                _ = end.recv() => return,
                // The terminal it was started from is gone, and it goes on.
                _ = hang_up.recv() => {}
            }
        }
    }
    #[cfg(not(unix))]
    tokio::select! {
        () = server.stop.notified() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}

/// Has the page save, then ends the agents along with what they run.
async fn end(app: &AppHandle) {
    app.state::<Server>().seat.close(SAVE_PATIENCE).await;
    app.state::<crate::computers::Ssh>().shutdown().await;
    app.state::<SessionState>().end_all();
    let deadline = Instant::now() + END_PATIENCE;
    while sessions::is_ending() && Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let handle = app.clone();
    let _ = app::async_runtime::spawn_blocking(move || {
        terminals::shutdown(&handle);
        crate::browser::shutdown(&handle);
        agents::shutdown();
        hold_awake(&handle.state::<Server>(), false);
    })
    .await;
}

/// Notes when there is nobody to answer agents and devices.
async fn tidy(app: AppHandle) {
    let mut changes = app.state::<Server>().seat.changes();
    let mut last = None;
    while changes.changed().await.is_ok() {
        let now = *changes.borrow_and_update();
        // One page can follow another before this looks.
        if last.is_some() && now != last {
            app.state::<AgentTools>().pause();
            remote::pause(&app.state());
            // Its terminals would wait for it to draw what they write.
            terminals::forget_page(&app);
        }
        last = now;
    }
}

/// Whether ending the server now would cut something off.
pub fn is_busy(app: &AppHandle) -> bool {
    let work = *lock(&app.state::<Server>().work);
    work.working + work.waiting > 0 || work.is_finishing
}

/// Says what is going on, which decides whether the computer stays awake.
async fn set_background_work(state: State<'_, Server>, work: Work) -> Result<(), String> {
    *lock(&state.work) = work;
    hold_awake(&state, work.working > 0 && work.keeps_awake);
    Ok(())
}

fn hold_awake(server: &Server, is_wanted: bool) {
    let mut awake = lock(&server.awake);
    if is_wanted == awake.is_some() {
        return;
    }
    if let Some(mut child) = awake.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    // Other systems don't sleep on their own while they're used as a server.
    if is_wanted && cfg!(target_os = "macos") {
        *awake = std::process::Command::new("/usr/bin/caffeinate")
            // Ends with the server too, however that ends.
            .args(["-i", "-w", &std::process::id().to_string()])
            .spawn()
            .ok();
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
