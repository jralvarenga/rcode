//! Runs the engine, the page without a window, whenever no window has the
//! chats.
use super::{
    Server,
    seat::{Kind, PATIENCE},
};
use crate::app::{AppHandle, async_runtime};
use std::{
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::Duration,
};
use tokio::time::{Instant, sleep};

/// A window that reloads comes back sooner than this.
const GRACE: Duration = Duration::from_millis(2500);
const LOOK_EVERY: Duration = Duration::from_millis(100);
/// How long one has to run to count as working.
const STEADY: Duration = Duration::from_secs(30);
const LONGEST_WAIT: Duration = Duration::from_secs(60);
/// Where the engine finds its server.
const ADDRESS: &str = "RCODE_ENGINE_ADDRESS";

/// The engine that comes with rcode.
pub fn program(resources: &Path) -> PathBuf {
    let name = if cfg!(windows) {
        "rcode-engine.exe"
    } else {
        "rcode-engine"
    };
    resources.join("engine").join(name)
}

/// Starts an engine each time the chats have no page for a moment.
pub async fn keep(app: AppHandle, address: String) {
    let program = program(&app.path().resources);
    let mut changes = app.state::<Server>().seat.changes();
    // Nobody can be there yet, so the first one starts at once.
    let mut wait = Duration::ZERO;
    let mut failures = 0;
    loop {
        if changes.wait_for(Option::is_none).await.is_err() {
            return;
        }
        let came = tokio::time::timeout(wait, changes.wait_for(Option::is_some))
            .await
            .is_ok();
        wait = GRACE;
        if came {
            continue;
        }
        let started = Instant::now();
        match start(&program, &address) {
            Ok(child) => watch(&app, child).await,
            Err(error) => eprintln!("rcode's engine couldn't start: {error}"),
        }
        let is_replaced = matches!(*changes.borrow(), Some((_, Kind::Window)));
        if is_replaced || started.elapsed() > STEADY {
            failures = 0;
        } else {
            failures += 1;
            wait = (GRACE * 2_u32.pow(failures.min(5))).min(LONGEST_WAIT);
        }
    }
}

fn start(program: &Path, address: &str) -> std::io::Result<Child> {
    let mut command = Command::new(program);
    command
        // Not an argument, since every user of the computer can read those.
        .env(ADDRESS, address)
        // It ends when this closes, however the server ends.
        .stdin(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(super::place::NO_WINDOW);
    }
    command.spawn()
}

/// Waits until the engine ends. One that lost the chats and stays is ended.
async fn watch(app: &AppHandle, mut child: Child) {
    let changes = app.state::<Server>().seat.changes();
    let mut lost_at: Option<Instant> = None;
    let mut had_seat = false;
    loop {
        match child.try_wait() {
            Ok(None) => {}
            Ok(Some(status)) => {
                if !status.success() {
                    eprintln!("rcode's engine ended: {status}");
                }
                return;
            }
            Err(error) => {
                eprintln!("rcode's engine can't be followed: {error}");
                return;
            }
        }
        let has_seat = matches!(*changes.borrow(), Some((_, Kind::Engine)));
        had_seat |= has_seat;
        if has_seat {
            lost_at = None;
        } else {
            // One that is starting gets the same time.
            let since = *lost_at.get_or_insert_with(Instant::now);
            let patience = if had_seat {
                Duration::from_secs(3)
            } else {
                PATIENCE * 2
            };
            if since.elapsed() > patience {
                let _ = async_runtime::spawn_blocking(move || {
                    let _ = child.kill();
                    child.wait()
                })
                .await;
                return;
            }
        }
        sleep(LOOK_EVERY).await;
    }
}
