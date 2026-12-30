//! Keeps agents working after the window is closed (FR-AG-5).
//!
//! The page runs the chats, so closing the window only hides it while there is
//! work, and rcode quits once the work and what follows from it is over. The
//! page says what is going on with `set_background_work`, and everything that
//! has to work without the page is here: the menu bar icon, the notifications
//! and quitting.

use crate::{agents::sessions, browser::popout, context_maps};
use serde::Deserialize;
use std::{
    fs::File,
    sync::{Mutex, MutexGuard, PoisonError},
    thread,
    time::{Duration, Instant},
};
use tauri::{
    AppHandle, Emitter, Manager, State, Window, WindowEvent, Wry,
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem},
    tray::{TrayIcon, TrayIconBuilder},
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_notification::NotificationExt;

/// The id of every item that quits, in the menu bar and in the tray's menu.
pub const QUIT: &str = "quit";
const SHOW: &str = "show-window";
const STOP: &str = "stop-everything";

/// How long everything must be over before rcode quits on its own. The last
/// saves land meanwhile, and a watch or a waiting message can start more.
const QUIET_SECONDS: u32 = 5;
const TICK: Duration = Duration::from_secs(1);
/// How long agents and their commands get to end before rcode exits anyway.
const STOP_PATIENCE: Duration = Duration::from_secs(4);
/// How long leaving full screen may take before the window hides anyway.
const FULLSCREEN_STEPS: u32 = 30;

/// What the page is doing.
#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Work {
    /// Chats whose agent, or a subagent of it, is working.
    working: u32,
    /// Chats whose agent can't go on without an answer.
    waiting: u32,
    /// Whether finished replies are still being summarized.
    is_finishing: bool,
    /// Whether the computer should stay awake while agents work.
    keeps_awake: bool,
}

impl Work {
    fn agents(self) -> u32 {
        self.working + self.waiting
    }

    /// What the tray's menu says is going on.
    fn describe(self) -> String {
        let agents = |count| if count == 1 { "agent" } else { "agents" };
        match (self.working, self.waiting) {
            (0, 0) => "Finishing up".into(),
            (working, 0) => format!("{working} {} working", agents(working)),
            (0, waiting) => format!("{waiting} {} waiting for you", agents(waiting)),
            (working, waiting) => {
                format!(
                    "{working} {} working, {waiting} waiting for you",
                    agents(working)
                )
            }
        }
    }

    /// What quitting now would do, or `None` when it stops no agent.
    fn quit_warning(self) -> Option<(String, &'static str)> {
        match self.agents() {
            0 => None,
            1 => Some((
                "An agent is still working".into(),
                "Quitting stops it. What it did so far stays.",
            )),
            count => Some((
                format!("{count} agents are still working"),
                "Quitting stops them. What they did so far stays.",
            )),
        }
    }
}

/// Counts how long nothing has been going on.
#[derive(Default)]
struct Quiet(u32);

impl Quiet {
    /// Notes one more second, and returns whether it has been quiet enough.
    fn tick(&mut self, is_busy: bool) -> bool {
        self.0 = if is_busy { 0 } else { self.0 + 1 };
        self.0 >= QUIET_SECONDS
    }
}

struct Tray {
    icon: TrayIcon<Wry>,
    status: MenuItem<Wry>,
    stop: MenuItem<Wry>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notice {
    chat_id: String,
    title: String,
    body: String,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingNotice {
    request_id: String,
    #[serde(flatten)]
    notice: Notice,
}

#[derive(Default)]
struct Status {
    work: Work,
    pending: Vec<PendingNotice>,
    is_hidden: bool,
    /// Counts the times the window was hidden, so an old wait ends.
    hides: u64,
    is_asking: bool,
    is_quitting: bool,
}

impl Status {
    fn replace_pending(&mut self, pending: Vec<PendingNotice>) -> Vec<Notice> {
        let previous = std::mem::replace(&mut self.pending, pending);
        if !self.is_hidden || self.is_quitting {
            return Vec::new();
        }
        self.pending
            .iter()
            .filter(|next| {
                !previous.iter().any(|old| {
                    old.notice.chat_id == next.notice.chat_id && old.request_id == next.request_id
                })
            })
            .map(|pending| pending.notice.clone())
            .collect()
    }
}

#[derive(Default)]
pub struct Background {
    status: Mutex<Status>,
    tray: Mutex<Option<Tray>>,
}

/// A panic elsewhere mustn't leave an app nobody can quit.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Opens the window again when its notification is clicked.
pub fn set_up(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.notification().on_action(move |action| {
        show(&handle);
        let chat = action
            .notification()
            .and_then(|notification| notification.extra().get("chatId"));
        if let Some(chat) = chat {
            let _ = handle.emit("open-chat", chat);
        }
    });
}

#[tauri::command]
pub fn set_background_work(
    app: AppHandle,
    state: State<'_, Background>,
    work: Work,
    pending: Vec<PendingNotice>,
    finished: Vec<Notice>,
) {
    let (is_hidden, new_requests) = {
        let mut status = lock(&state.status);
        status.work = work;
        let new_requests = status.replace_pending(pending);
        (status.is_hidden && !status.is_quitting, new_requests)
    };
    activity::hold(&app, work);
    if is_hidden {
        for notice in new_requests.into_iter().chain(finished) {
            notify(&app, notice);
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let state = handle.state::<Background>();
            let status = lock(&state.status);
            if status.is_hidden {
                update_tray(&handle, status.work);
            }
        });
    }
}

fn notify(app: &AppHandle, notice: Notice) {
    if let Err(error) = app
        .notification()
        .builder()
        .title(notice.title)
        .body(notice.body)
        .extra("chatId", notice.chat_id)
        .show()
    {
        eprintln!("The notification couldn't be shown. {error}");
    }
}

/// Hides the window instead of closing it while there is work.
pub fn handle_window(window: &Window, event: &WindowEvent) {
    if crate::chat_windows::handle_window(window, event) {
        return;
    }
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    // The small window over other apps just closes.
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    let indexes = context_maps::is_running(&crate::app::of(app));
    let state = app.state::<Background>();
    let (hides, pending) = {
        let mut status = lock(&state.status);
        let has_work = status.work.agents() > 0 || status.work.is_finishing || indexes;
        if status.is_quitting || !has_work {
            // Left open, it would keep rcode from quitting.
            popout::close(app);
            return;
        }
        api.prevent_close();
        // Keep the window accessible when the desktop cannot show a tray.
        if !update_tray(app, status.work) {
            return;
        }
        status.is_hidden = true;
        status.hides += 1;
        (status.hides, status.pending.clone())
    };
    hide(window);
    introduce(app);
    for pending in pending {
        notify(app, pending.notice);
    }
    let app = app.clone();
    thread::spawn(move || quit_when_done(&app, hides));
}

/// Says where rcode went, the first time only. macOS asks whether rcode may
/// notify in place of its first notification, so that one is best spent while
/// the person is still there, not on an agent that finished.
fn introduce(app: &AppHandle) {
    let Ok(folder) = app.path().app_data_dir() else {
        return;
    };
    if File::create_new(folder.join("background-introduced")).is_err() {
        return;
    }
    let _ = app
        .notification()
        .builder()
        .title("rcode is still working")
        .body("Your agents go on. Find rcode in the menu bar until they finish.")
        .show();
}

pub fn handle_menu(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        SHOW => show(app),
        STOP => {
            let _ = app.emit(STOP, false);
        }
        QUIT => quit(app),
        _ => {}
    }
}

/// Shows the window again, from the tray, the Dock or a notification.
pub fn show(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let state = handle.state::<Background>();
        lock(&state.status).is_hidden = false;
        if let Some(tray) = &*lock(&state.tray) {
            let _ = tray.icon.set_visible(false);
        }
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    });
}

/// Quits, after asking when that would stop an agent.
fn quit(app: &AppHandle) {
    let state = app.state::<Background>();
    let warning = {
        let mut status = lock(&state.status);
        if status.is_asking {
            return;
        }
        let warning = status.work.quit_warning();
        status.is_asking = warning.is_some();
        status.is_quitting = warning.is_none();
        warning
    };
    let Some((title, message)) = warning else {
        app.exit(0);
        return;
    };
    // The window can be hidden, so the question can't be asked in the page.
    activity::come_forward(app);
    let handle = app.clone();
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Quit".into(),
            "Cancel".into(),
        ))
        .show(move |quits| {
            {
                let state = handle.state::<Background>();
                let mut status = lock(&state.status);
                status.is_asking = false;
                status.is_quitting = quits;
            }
            if quits {
                thread::spawn(move || stop_and_exit(&handle));
            }
        });
}

/// Has the page end its agents before rcode exits, because a command an agent
/// runs can outlive a CLI that is only killed.
fn stop_and_exit(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    // Tasks it cuts off are told at the next launch, not now.
    let _ = app.emit(STOP, true);
    let state = app.state::<Background>();
    let deadline = Instant::now() + STOP_PATIENCE;
    while Instant::now() < deadline
        && (lock(&state.status).work.agents() > 0 || sessions::is_ending())
    {
        thread::sleep(Duration::from_millis(50));
    }
    // The page saves how each reply ended right after it says so.
    thread::sleep(Duration::from_millis(300));
    app.exit(0);
}

/// Waits behind a hidden window until there is nothing left to do.
fn quit_when_done(app: &AppHandle, hides: u64) {
    let state = app.state::<Background>();
    let mut quiet = Quiet::default();
    loop {
        thread::sleep(TICK);
        let indexes = context_maps::is_running(&crate::app::of(app));
        let mut status = lock(&state.status);
        if !status.is_hidden || status.hides != hides {
            return;
        }
        let Status {
            work, is_asking, ..
        } = *status;
        if quiet.tick(work.agents() > 0 || work.is_finishing || indexes || is_asking) {
            status.is_quitting = true;
            drop(status);
            app.exit(0);
            return;
        }
    }
}

fn hide(window: &Window) {
    if !window.is_fullscreen().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    // Hiding it in full screen would leave an empty space behind on macOS.
    let _ = window.set_fullscreen(false);
    let window = window.clone();
    thread::spawn(move || {
        for _ in 0..FULLSCREEN_STEPS {
            thread::sleep(Duration::from_millis(100));
            if !window.is_fullscreen().unwrap_or(false) {
                break;
            }
        }
        // The space's own animation ends a moment later.
        thread::sleep(Duration::from_millis(500));
        let handle = window.clone();
        let _ = window.run_on_main_thread(move || {
            if lock(&handle.state::<Background>().status).is_hidden {
                let _ = handle.hide();
            }
        });
    });
}

/// Shows the tray icon with what is going on, making it the first time.
fn update_tray(app: &AppHandle, work: Work) -> bool {
    let state = app.state::<Background>();
    let mut tray = lock(&state.tray);
    if tray.is_none() {
        *tray = build_tray(app).ok();
    }
    let Some(tray) = &*tray else {
        eprintln!("The menu bar icon couldn't be shown.");
        return false;
    };
    let agents = work.agents();
    let _ = tray.status.set_text(work.describe());
    let _ = tray.stop.set_enabled(agents > 0);
    let _ = tray.icon.set_tooltip(Some(work.describe()));
    // An empty one, since macOS keeps the last title when it's taken away.
    let title = if agents > 0 {
        agents.to_string()
    } else {
        String::new()
    };
    let _ = tray.icon.set_title(Some(title));
    tray.icon.set_visible(true).is_ok()
}

fn build_tray(app: &AppHandle) -> tauri::Result<Tray> {
    let status = MenuItem::new(app, "", false, None::<&str>)?;
    let stop = MenuItem::with_id(app, STOP, "Stop Everything", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &status,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, SHOW, "Open rcode", true, None::<&str>)?,
            &stop,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, QUIT, "Quit rcode", true, None::<&str>)?,
        ],
    )?;
    let icon = TrayIconBuilder::with_id("background")
        .icon_templated(tauri::include_image!("icons/tray.png"))
        .menu(&menu)
        .build(app)?;
    Ok(Tray { icon, status, stop })
}

/// Tells macOS that work is going on, so it neither naps the hidden app nor,
/// when the person wants that, puts the computer to sleep.
#[cfg(target_os = "macos")]
mod activity {
    use super::Work;
    use objc2::{MainThreadMarker, rc::Retained, runtime::ProtocolObject};
    use objc2_app_kit::NSApplication;
    use objc2_foundation::{NSActivityOptions, NSObjectProtocol, NSProcessInfo, NSString};
    use std::cell::RefCell;
    use tauri::AppHandle;

    type Activity = Retained<ProtocolObject<dyn NSObjectProtocol>>;

    thread_local! {
        /// Only the main thread's is used, since an activity can't move.
        static HELD: RefCell<Option<(NSActivityOptions, Activity)>> = const { RefCell::new(None) };
    }

    pub(super) fn options(work: Work) -> Option<NSActivityOptions> {
        // An agent waiting for the person can wait for days, so it doesn't
        // keep the computer awake.
        if work.working > 0 && work.keeps_awake {
            Some(NSActivityOptions::UserInitiated)
        } else if work.agents() > 0 || work.is_finishing {
            Some(NSActivityOptions::UserInitiatedAllowingIdleSystemSleep)
        } else {
            None
        }
    }

    pub fn hold(app: &AppHandle, work: Work) {
        let wanted = options(work);
        let _ = app.run_on_main_thread(move || {
            HELD.with_borrow_mut(|held| {
                if held.as_ref().map(|(options, _)| *options) == wanted {
                    return;
                }
                let info = NSProcessInfo::processInfo();
                let next = wanted.map(|options| {
                    let reason = NSString::from_str("Agents are working");
                    (
                        options,
                        info.beginActivityWithOptions_reason(options, &reason),
                    )
                });
                if let Some((_, activity)) = std::mem::replace(held, next) {
                    // SAFETY: it came from `beginActivityWithOptions` and is
                    // ended once, since it was just taken out.
                    unsafe { info.endActivity(&activity) };
                }
            });
        });
    }

    /// Puts rcode in front, so a question asked from the tray is seen.
    pub fn come_forward(app: &AppHandle) {
        let _ = app.run_on_main_thread(|| {
            if let Some(main) = MainThreadMarker::new() {
                NSApplication::sharedApplication(main).activate();
            }
        });
    }
}

#[cfg(not(target_os = "macos"))]
mod activity {
    use super::Work;
    use tauri::AppHandle;

    pub fn hold(_: &AppHandle, _: Work) {}

    pub fn come_forward(_: &AppHandle) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(working: u32, waiting: u32) -> Work {
        Work {
            working,
            waiting,
            ..Work::default()
        }
    }

    #[test]
    fn says_how_many_agents_work_and_wait() {
        assert_eq!(work(1, 0).describe(), "1 agent working");
        assert_eq!(work(2, 0).describe(), "2 agents working");
        assert_eq!(work(0, 1).describe(), "1 agent waiting for you");
        assert_eq!(work(2, 1).describe(), "2 agents working, 1 waiting for you");
        assert_eq!(work(0, 0).describe(), "Finishing up");
    }

    #[test]
    fn asks_before_quitting_only_when_an_agent_would_stop() {
        let finishing = Work {
            is_finishing: true,
            ..Work::default()
        };
        assert!(finishing.quit_warning().is_none());
        assert!(work(0, 1).quit_warning().is_some());
        let (title, _) = work(2, 1).quit_warning().unwrap();
        assert_eq!(title, "3 agents are still working");
    }

    #[test]
    fn remembers_outstanding_requests_and_reports_new_ones_while_hidden() {
        let request = |chat_id: &str| PendingNotice {
            request_id: "r".into(),
            notice: Notice {
                chat_id: chat_id.into(),
                title: "Chat".into(),
                body: "The agent needs your approval to go on.".into(),
            },
        };
        let mut status = Status::default();
        assert!(status.replace_pending(vec![request("a")]).is_empty());
        assert_eq!(status.pending[0].notice.chat_id, "a");

        status.is_hidden = true;
        let new = status.replace_pending(vec![request("a"), request("b")]);
        assert_eq!(new.len(), 1);
        assert_eq!(new[0].chat_id, "b");
        assert!(status.replace_pending(vec![request("b")]).is_empty());
        assert_eq!(status.pending.len(), 1);
        assert_eq!(status.pending[0].notice.chat_id, "b");
    }

    #[test]
    fn quits_only_after_a_quiet_stretch_without_a_break() {
        let mut quiet = Quiet::default();
        for _ in 1..QUIET_SECONDS {
            assert!(!quiet.tick(false));
        }
        assert!(!quiet.tick(true));
        for _ in 1..QUIET_SECONDS {
            assert!(!quiet.tick(false));
        }
        assert!(quiet.tick(false));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn keeps_the_computer_awake_only_for_agents_at_work() {
        use objc2_foundation::NSActivityOptions as Options;
        let awake = |working, waiting| {
            activity::options(Work {
                keeps_awake: true,
                ..work(working, waiting)
            })
        };
        assert_eq!(awake(1, 1), Some(Options::UserInitiated));
        let asleep = Some(Options::UserInitiatedAllowingIdleSystemSleep);
        assert_eq!(awake(0, 1), asleep);
        assert_eq!(activity::options(work(1, 0)), asleep);
        assert_eq!(awake(0, 0), None);
    }
}
