//! The integrated terminal, and the list of every terminal on this computer.
//!
//! What this module knows of a terminal outside rcode it only reads from the
//! system. It never types in one, and only ends what the person asks it to.
mod icon;
mod list;
mod names;
#[cfg(unix)]
mod processes;
mod session;
mod tail;
mod takeover;

use crate::app::{AppHandle, State};
#[cfg(unix)]
pub use processes::end_leftovers;
use serde::Serialize;
use session::{Grid, Launch, Tail, Terminal, Viewer};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

/// How long what runs in a closed terminal has to end by itself.
const PATIENCE: Duration = Duration::from_secs(1);
/// The same for a command that is asked to stop, which can have work to save.
#[cfg(unix)]
const STOP_PATIENCE: Duration = Duration::from_secs(4);
/// The same when rcode quits, which shouldn't be felt.
const QUIT_PATIENCE: Duration = Duration::from_millis(400);

#[derive(Default)]
pub struct Terminals {
    open: Mutex<HashMap<String, Arc<Terminal>>>,
    /// What each paired device follows. It keeps the terminal, so its last
    /// output can still be read once it ended.
    followed: Mutex<HashMap<String, Arc<Terminal>>>,
}

impl Terminals {
    fn get(&self, id: &str) -> Result<Arc<Terminal>, String> {
        self.open
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| "This terminal is closed.".into())
    }

    fn following(&self, viewer: &str) -> Option<Arc<Terminal>> {
        self.followed.lock().unwrap().get(viewer).cloned()
    }

    fn all(&self) -> Vec<Arc<Terminal>> {
        let mut all: Vec<_> = self.open.lock().unwrap().values().cloned().collect();
        all.sort_by(|a, b| (a.opened_at, &a.id).cmp(&(b.opened_at, &b.id)));
        all
    }
}

pub use session::home;

/// Runs work that can wait on the system away from the window's thread.
async fn away<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())?
}

/// Starts a terminal, or shows one that is open already, with what it wrote.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn open_terminal(
    app: AppHandle,
    id: String,
    scope: String,
    folder: Option<String>,
    command: Option<String>,
    cols: u16,
    rows: u16,
    on_event: Viewer,
) -> Result<(), String> {
    away(move || {
        let state = app.state::<Terminals>();
        if let Ok(terminal) = state.get(&id) {
            terminal.attach(on_event);
            return terminal.resize(Some(Grid { cols, rows }));
        }
        let launch = Launch {
            id: id.clone(),
            scope,
            folder: folder.map(PathBuf::from),
            command,
            cols,
            rows,
        };
        start(&app, launch, Some(on_event)).map(|_| ())
    })
    .await
}

#[derive(Clone, Serialize)]
struct News<'a> {
    id: &'a str,
}

/// Starts a shell, and says whether it did: it can be open by now.
fn start(app: &AppHandle, launch: Launch, viewer: Option<Viewer>) -> Result<bool, String> {
    let state = app.state::<Terminals>();
    // Held while it starts, so one that ends at once is still taken out.
    let mut open = state.open.lock().unwrap();
    if let Some(terminal) = open.get(&launch.id) {
        if let Some(viewer) = viewer {
            let (cols, rows) = (launch.cols, launch.rows);
            terminal.attach(viewer);
            terminal.resize(Some(Grid { cols, rows }))?;
        }
        return Ok(false);
    }
    let id = launch.id.clone();
    let (telling, ending) = (app.clone(), app.clone());
    let terminal = Terminal::open(
        launch,
        viewer,
        move |id| {
            let _ = telling.emit("terminal-news", News { id });
        },
        move |id| {
            let state = ending.state::<Terminals>();
            state.open.lock().unwrap().remove(id);
            let _ = ending.emit("terminal-ended", News { id });
        },
    )?;
    open.insert(id, terminal);
    Ok(true)
}

/// Starts a terminal that no page shows yet, for a paired device.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn start_terminal(
    app: AppHandle,
    id: String,
    scope: String,
    folder: String,
    cols: u16,
    rows: u16,
) -> Result<bool, String> {
    away(move || {
        let launch = Launch {
            id,
            scope,
            folder: Some(folder.into()),
            command: None,
            cols,
            rows,
        };
        start(&app, launch, None)
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Followed {
    pid: u32,
    folder: String,
    opened_at: u64,
}

/// Lets a device follow a terminal. With a size, it shows it, and the shell is
/// made to fit there too.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn follow_terminal(
    app: AppHandle,
    id: String,
    viewer: String,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<Followed, String> {
    away(move || {
        let state = app.state::<Terminals>();
        let terminal = state.get(&id)?;
        let grid = cols.zip(rows).map(|(cols, rows)| Grid { cols, rows });
        terminal.follow(&viewer, grid)?;
        let followed = Followed {
            pid: terminal.pid,
            folder: terminal
                .folder
                .clone()
                .or_else(session::home)
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            opened_at: terminal.opened_at,
        };
        state.followed.lock().unwrap().insert(viewer, terminal);
        Ok(followed)
    })
    .await
}

/// What a followed terminal wrote after `after`, at most `most` bytes of it.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn tail_terminal(
    app: AppHandle,
    viewer: String,
    after: Option<u64>,
    most: usize,
) -> Result<Tail, String> {
    away(move || {
        let terminal = app
            .state::<Terminals>()
            .following(&viewer)
            .ok_or("This terminal is closed.")?;
        Ok(terminal.tail(after, most))
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn resize_followed(
    app: AppHandle,
    viewer: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    away(move || match app.state::<Terminals>().following(&viewer) {
        Some(terminal) => terminal.resize_follower(&viewer, Grid { cols, rows }),
        None => Ok(()),
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn unfollow_terminal(app: AppHandle, viewer: String) -> Result<(), String> {
    away(move || {
        let state = app.state::<Terminals>();
        let terminal = state.followed.lock().unwrap().remove(&viewer);
        terminal.map_or(Ok(()), |terminal| terminal.unfollow(&viewer))
    })
    .await
}

/// Forgets what a terminal wrote, everywhere it's shown.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn clear_terminal(app: AppHandle, id: String) -> Result<(), String> {
    away(move || {
        app.state::<Terminals>().get(&id)?.clear();
        Ok(())
    })
    .await
}

/// The page no longer shows a terminal, so its size doesn't count.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn hide_terminal(app: AppHandle, id: String) -> Result<(), String> {
    away(move || match app.state::<Terminals>().get(&id) {
        Ok(terminal) => terminal.resize(None),
        Err(_) => Ok(()),
    })
    .await
}

/// The page is gone or loads again, and nobody will read for it.
pub fn forget_page(app: &AppHandle) {
    let state = app.state::<Terminals>();
    state.followed.lock().unwrap().clear();
    for terminal in state.all() {
        terminal.detach();
    }
}

/// Types in a terminal. The page sends one piece at a time, in order.
/// `answers_for` is the device whose terminal wrote this by itself.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn write_terminal(
    state: State<'_, Terminals>,
    id: String,
    data: String,
    is_binary: Option<bool>,
    answers_for: Option<String>,
) -> Result<(), String> {
    let terminal = state.get(&id)?;
    // The terminal of a device answered by itself, and another one does too.
    if answers_for.is_some_and(|viewer| !terminal.answers(&viewer)) {
        return Ok(());
    }
    away(move || {
        if is_binary.unwrap_or_default() {
            // Each letter stands for a byte, as mouse reports are sent.
            let bytes: Vec<u8> = data
                .chars()
                .filter_map(|letter| u8::try_from(letter).ok())
                .collect();
            return terminal.write(&bytes);
        }
        terminal.write(data.as_bytes())
    })
    .await
}

/// Says that the page drew this much output, so more can come.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn read_terminal(state: State<'_, Terminals>, id: String, bytes: usize) {
    if let Ok(terminal) = state.get(&id) {
        terminal.read(bytes);
    }
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn resize_terminal(
    state: State<'_, Terminals>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    match state.get(&id) {
        Ok(terminal) => terminal.resize(Some(Grid { cols, rows })),
        // It ended while the window was being resized.
        Err(_) => Ok(()),
    }
}

/// Closes a terminal and ends what runs in it.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn close_terminal(state: State<'_, Terminals>, id: String) -> Result<(), String> {
    let Ok(terminal) = state.get(&id) else {
        return Ok(());
    };
    away(move || {
        terminal.close(PATIENCE);
        Ok(())
    })
    .await
}

/// rcode's own terminals, as the list knows them.
fn own_of(open: &[Arc<Terminal>]) -> Vec<list::Own> {
    open.iter()
        .map(|one| list::Own {
            id: one.id.clone(),
            scope: one.scope.clone(),
            folder: one
                .folder
                .clone()
                .or_else(session::home)
                .map(|folder| folder.to_string_lossy().into_owned()),
            pid: one.pid,
            opened_at: one.opened_at,
        })
        .collect()
}

/// What is open, and every process it was worked out from.
fn scan(open: &[Arc<Terminal>]) -> Result<(Vec<list::Listed>, Vec<list::Process>), String> {
    let own = own_of(open);
    #[cfg(unix)]
    let (found, listeners) = std::thread::scope(|scope| {
        let listeners = scope.spawn(processes::read_listeners);
        (
            processes::read_processes(),
            listeners.join().unwrap_or_default(),
        )
    });
    #[cfg(unix)]
    let found = found?;
    #[cfg(not(unix))]
    let (found, listeners) = (Vec::new(), Vec::new());
    let listed = listed(&own, &found, &listeners);
    Ok((listed, found))
}

/// Only rcode's own terminals, from their processes alone: the shells, what
/// runs under them, and the ports those listen on. It reads the computer's
/// process tree without `ps`, then `ps` and `lsof` for those processes only.
fn scan_own(open: &[Arc<Terminal>]) -> Vec<list::Listed> {
    let own = own_of(open);
    #[cfg(unix)]
    let (found, listeners) = {
        let shells: Vec<u32> = own
            .iter()
            .map(|one| one.pid)
            .filter(|pid| *pid > 0)
            .collect();
        let pids = processes::with_descendants(&shells);
        let under: Vec<u32> = pids
            .iter()
            .copied()
            .filter(|pid| !shells.contains(pid))
            .collect();
        // A shell at its prompt listens on nothing.
        std::thread::scope(|scope| {
            let listeners = scope.spawn(|| processes::read_listeners_of(&under));
            (
                processes::read_these(&pids),
                listeners.join().unwrap_or_default(),
            )
        })
    };
    #[cfg(not(unix))]
    let (found, listeners) = (Vec::new(), Vec::new());
    listed(&own, &found, &listeners)
        .into_iter()
        .filter(|one| one.kind == list::Kind::Own)
        .collect()
}

/// Works out the terminals from what was read.
fn listed(
    own: &[list::Own],
    found: &[list::Process],
    listeners: &[list::Listener],
) -> Vec<list::Listed> {
    #[cfg(unix)]
    let (program, folder, arguments, session) = (
        processes::program,
        processes::folder,
        processes::arguments,
        |pid: u32| takeover::claude_session(&takeover::claude_home(), pid),
    );
    #[cfg(not(unix))]
    let (program, folder, arguments, session) = (
        |_: u32| None::<String>,
        |_: u32| None::<String>,
        |_: u32| None::<Vec<String>>,
        |_: u32| None::<takeover::Session>,
    );
    list::list(
        own,
        &list::Scan {
            processes: found,
            listeners,
            app: std::process::id(),
            now: session::now(),
            program: &program,
            folder: &folder,
            arguments: &arguments,
            session: &session,
        },
    )
}

/// Every terminal open on this computer, what runs in it and what it serves.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn list_terminals(state: State<'_, Terminals>) -> Result<Vec<list::Listed>, String> {
    let open = state.all();
    away(move || scan(&open).map(|(listed, _)| listed)).await
}

/// Only rcode's own terminals, which is far cheaper to read than all of them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn list_own_terminals(state: State<'_, Terminals>) -> Result<Vec<list::Listed>, String> {
    let open = state.all();
    away(move || Ok(scan_own(&open))).await
}

/// What to run in rcode to go on with what is in a terminal outside it.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn plan_takeover(
    state: State<'_, Terminals>,
    id: String,
) -> Result<takeover::Plan, String> {
    let open = state.all();
    away(move || {
        let (listed, processes) = scan(&open)?;
        let terminal = listed
            .iter()
            .find(|one| one.id == id)
            .ok_or("This terminal is closed.")?;
        #[cfg(unix)]
        return takeover::plan(terminal, &processes);
        #[cfg(not(unix))]
        {
            let _ = (terminal, processes);
            Err("This only works on macOS and Linux.".into())
        }
    })
    .await
}

/// Ends what runs in any terminal on this computer, or one of its servers that
/// runs beside it. `running` is the process the person saw, so something newer
/// is never ended in its place.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn stop_terminal(
    state: State<'_, Terminals>,
    id: String,
    running: u32,
) -> Result<(), String> {
    let open = state.all();
    away(move || {
        let (listed, processes) = scan(&open)?;
        let Some(terminal) = listed.iter().find(|one| one.id == id) else {
            return Ok(());
        };
        if terminal.servers.iter().any(|one| one.job == Some(running)) {
            return end_all(&list::with_children(&processes, vec![running]));
        }
        match terminal.running {
            None => Ok(()),
            Some(pid) if pid != running => {
                Err("Something else runs in this terminal now, so it was left alone.".into())
            }
            Some(pid) => end_job(&processes, pid),
        }
    })
    .await
}

/// Ends a terminal outside rcode and everything in it, like closing its
/// window. rcode's own go through `close_terminal`.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn kill_terminal(state: State<'_, Terminals>, id: String) -> Result<(), String> {
    let open = state.all();
    away(move || {
        let (listed, processes) = scan(&open)?;
        let Some(terminal) = listed.iter().find(|one| one.id == id) else {
            return Ok(());
        };
        match terminal.kind {
            list::Kind::Own => Err("This terminal is rcode’s own.".into()),
            list::Kind::Agent => end_job(&processes, terminal.pid),
            #[cfg(unix)]
            list::Kind::Outside => {
                let shell = terminal.pid;
                processes::hang_up(&[shell], PATIENCE);
                if processes::is_open(shell, PATIENCE) {
                    Err("This terminal couldn’t be ended.".into())
                } else {
                    Ok(())
                }
            }
            #[cfg(not(unix))]
            list::Kind::Outside => Ok(()),
        }
    })
    .await
}

fn end_job(processes: &[list::Process], running: u32) -> Result<(), String> {
    end_all(&list::job(processes, running))
}

/// Everything a process started that is still its own. What was detached
/// from it isn't.
#[cfg(unix)]
pub fn descendants(pid: u32) -> Vec<u32> {
    let processes = processes::read_processes().unwrap_or_default();
    list::with_children(&processes, vec![pid]).split_off(1)
}

/// Ends processes, by force when they take over a second.
#[cfg(unix)]
pub fn end(pids: &[u32]) {
    processes::end(pids, PATIENCE);
}

#[cfg(unix)]
fn end_all(pids: &[u32]) -> Result<(), String> {
    if processes::end(pids, STOP_PATIENCE) {
        Ok(())
    } else {
        Err("It couldn’t be stopped. It may belong to another user.".into())
    }
}

#[cfg(not(unix))]
fn end_all(_: &[u32]) -> Result<(), String> {
    Err("This only works on macOS and Linux.".into())
}

/// An app's own icon, as a data URL. None when it has none that can be read.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn app_icon(path: String) -> Result<Option<String>, String> {
    away(move || Ok(icon::read(&PathBuf::from(path)))).await
}

/// Brings the app a terminal outside rcode is open in to the front.
#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn show_terminal_app(pid: u32) -> Result<(), String> {
    away(move || show_app(pid)).await
}

#[cfg(all(feature = "desktop", target_os = "macos"))]
fn show_app(pid: u32) -> Result<(), String> {
    let parents: HashMap<u32, u32> = processes::read_processes()?
        .into_iter()
        .map(|one| (one.pid, one.parent))
        .collect();
    let mut bundle = None;
    let mut next = pid;
    // Bounded, in case a process is replaced while this looks.
    for _ in 0..64 {
        if next <= 1 {
            break;
        }
        if let Some(program) = processes::program(next)
            && let Some((_, path)) = names::app_bundle(&program)
        {
            bundle = Some(path.to_owned());
        }
        next = parents.get(&next).copied().unwrap_or_default();
    }
    let bundle = bundle.ok_or("The app this terminal is in couldn’t be found.")?;
    let opened = std::process::Command::new("/usr/bin/open")
        .arg(&bundle)
        .status()
        .is_ok_and(|status| status.success());
    if opened {
        Ok(())
    } else {
        Err(format!("{bundle} couldn’t be opened."))
    }
}

#[cfg(all(feature = "desktop", not(target_os = "macos")))]
fn show_app(_: u32) -> Result<(), String> {
    Err("Showing another app only works on macOS.".into())
}

/// Ends every terminal when rcode quits.
pub fn shutdown(app: &AppHandle) {
    let open = app.state::<Terminals>().all();
    #[cfg(unix)]
    {
        let shells: Vec<_> = open.iter().map(|one| one.pid).collect();
        processes::hang_up(&shells, QUIT_PATIENCE);
    }
    #[cfg(not(unix))]
    for terminal in open {
        terminal.close(QUIT_PATIENCE);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use portable_pty::{CommandBuilder, PtySize, native_pty_system};
    use std::time::Instant;

    /// A terminal of another app, for what ends or joins one.
    struct Outside {
        _master: Box<dyn portable_pty::MasterPty + Send>,
        child: Box<dyn portable_pty::Child + Send + Sync>,
        name: String,
    }

    fn outside(script: &str) -> Outside {
        let pair = native_pty_system().openpty(PtySize::default()).unwrap();
        let mut command = CommandBuilder::new("/bin/sh");
        command.args(["-c", script]);
        command.cwd("/");
        command.env("TERM", "xterm-256color");
        let child = pair.slave.spawn_command(command).unwrap();
        let name = pair.master.tty_name().unwrap();
        // Read, or what writes to it waits forever.
        let mut reader = pair.master.try_clone_reader().unwrap();
        std::thread::spawn(move || std::io::copy(&mut reader, &mut std::io::sink()));
        Outside {
            _master: pair.master,
            child,
            name: name.to_string_lossy().trim_start_matches("/dev/").into(),
        }
    }

    /// Reads the system until a terminal is as wanted.
    fn wait_for(
        tty: &str,
        wanted: impl Fn(&list::Listed) -> bool,
    ) -> (list::Listed, Vec<list::Process>) {
        let started = Instant::now();
        loop {
            let (listed, processes) = scan(&[]).unwrap();
            let found = listed
                .into_iter()
                .find(|one| one.tty.as_deref() == Some(tty) && wanted(one));
            if let Some(found) = found {
                return (found, processes);
            }
            assert!(started.elapsed() < Duration::from_secs(20), "never saw it");
            std::thread::sleep(Duration::from_millis(100));
        }
    }

    #[test]
    fn a_command_outside_is_planned_and_stopped() {
        let mut terminal = outside("sleep 61 'a b' 2>/dev/null || /bin/sleep 61; exec sleep 62");
        let (found, processes) = wait_for(&terminal.name, |one| one.running.is_some());
        assert_eq!(found.kind, list::Kind::Outside);
        // This test is what started it, so it has no app with windows.
        assert_eq!(found.open_as, Some(takeover::OpenAs::Rerun));
        let plan = takeover::plan(&found, &processes).unwrap();
        assert!(
            plan.command.starts_with("/bin/sh -c 'sleep 61"),
            "{}",
            plan.command
        );
        assert_eq!(plan.folder.as_deref(), Some("/"));
        // Nothing is stopped for a folder that is gone.
        let gone = list::Listed {
            start_folder: Some("/not/there".into()),
            ..found.clone()
        };
        assert!(takeover::plan(&gone, &processes).is_err());
        // The test has to reap it, like the app it's in would.
        let waits = std::thread::spawn(move || terminal.child.wait().unwrap());
        end_job(&processes, found.running.unwrap()).unwrap();
        assert!(!waits.join().unwrap().success());
    }

    #[test]
    fn a_terminal_outside_is_ended_whole() {
        let mut terminal = outside("trap '' HUP; sleep 63 & while :; do sleep 1; done");
        let (found, _) = wait_for(&terminal.name, |one| one.processes.len() > 1);
        let waits = std::thread::spawn(move || terminal.child.wait().unwrap());
        processes::hang_up(&[found.pid], Duration::from_millis(300));
        assert!(!processes::is_open(found.pid, PATIENCE));
        waits.join().unwrap();
        for process in found.processes {
            // A killed process is there until the system has collected it.
            let started = Instant::now();
            // SAFETY: signal 0 only checks that the process exists.
            while unsafe { libc::kill(process.pid as i32, 0) } == 0 {
                assert!(started.elapsed() < PATIENCE, "{} is alive", process.pid);
                std::thread::sleep(Duration::from_millis(10));
            }
        }
    }

    /// Joins a real `screen` session from a second terminal.
    #[test]
    #[ignore = "starts screen"]
    fn live_screen_session() {
        let name = format!("rcode-test-{}", std::process::id());
        let _first = outside(&format!("exec /usr/bin/screen -S {name} /bin/sh"));
        let (client, processes) = wait_for(&_first.name, |one| {
            one.open_as == Some(takeover::OpenAs::Attach)
        });
        std::thread::sleep(Duration::from_millis(500));
        let plan = takeover::plan(&client, &processes).unwrap();
        println!("{plan:?}");
        let _second = outside(&format!("exec {}", plan.command));
        std::thread::sleep(Duration::from_millis(1500));
        let list = |argument: &str| {
            let output = std::process::Command::new("/usr/bin/screen")
                .args(["-ls", argument])
                .output()
                .unwrap();
            String::from_utf8_lossy(&output.stdout).into_owned()
        };
        println!("{}", list(&name));
        let (listed, all) = scan(&[]).unwrap();
        // The shell inside it can be joined too.
        let inside = listed
            .iter()
            .find(|one| matches!(one.multiplexer, Some(("screen", Some(_)))))
            .unwrap();
        println!(
            "inside: {:?} {:?}",
            inside.app,
            takeover::plan(inside, &all)
        );
        let joined = listed
            .iter()
            .any(|one| one.tty.as_deref() == Some(&*_second.name) && one.running.is_some());
        let _ = std::process::Command::new("/usr/bin/screen")
            .args(["-S", &name, "-X", "quit"])
            .status();
        assert!(joined);
    }

    /// Prints what is open on this computer.
    #[test]
    #[ignore = "reads this computer"]
    fn live_terminals() {
        let started = std::time::Instant::now();
        let (found, processes) = scan(&[]).unwrap();
        println!("read in {:?}", started.elapsed());
        for one in found {
            println!(
                "{:?} {:?} {:?} in {:?}: {:?} {:?} ({} processes)",
                one.kind,
                one.app,
                one.tty,
                one.folder,
                one.command
                    .as_ref()
                    .map(|text| text.chars().take(80).collect::<String>()),
                one.servers
                    .iter()
                    .map(|server| format!("{} {}:{}", server.name, server.host, server.port))
                    .collect::<Vec<_>>(),
                one.processes.len()
            );
            println!(
                "    {:?} hosts rcode: {} plan: {:?}",
                one.conversation,
                one.hosts_app,
                one.open_as.map(|_| takeover::plan(&one, &processes))
            );
        }
    }
}
