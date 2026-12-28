//! One terminal: a login shell in a pseudo-terminal, and the output it wrote.
//!
//! The shell lives here, not in the page, so it goes on while its view is
//! hidden, moved or reloaded. Its environment and how it's closed follow T3
//! Code (MIT, see `THIRD_PARTY_NOTICES`).
use super::tail;
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::{
    collections::VecDeque,
    ffi::{OsStr, OsString},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, Weak},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::ipc::{Channel, InvokeResponseBody};

pub type Viewer = Channel<InvokeResponseBody>;

/// How much output is kept for a page that opens the terminal again.
const HISTORY_BYTES: usize = 2 * 1024 * 1024;
/// Past this much unread output the shell waits, so `yes` can't flood the page.
const UNREAD_BYTES: usize = 1024 * 1024;
/// Output that arrives this close together goes to the page as one piece.
const BATCH: Duration = Duration::from_millis(8);
/// A prompt counts once it was there this many looks in a row, since some
/// shells show one while they still start.
const READY_LOOKS: u32 = 4;
const READY_EVERY: Duration = Duration::from_millis(25);
const READY_TIMEOUT: Duration = Duration::from_secs(10);
/// How long the last output may take to arrive once the shell is gone.
const LAST_OUTPUT: Duration = Duration::from_millis(250);

/// What belongs to the app or terminal rcode was started from, not to a new
/// shell. Empty when it's started from the Dock.
const FOREIGN: [&str; 14] = [
    "PORT",
    "NO_COLOR",
    "FORCE_COLOR",
    "TMUX",
    "TMUX_PANE",
    "STY",
    "WINDOW",
    "ZELLIJ",
    "ZELLIJ_SESSION_NAME",
    "ZELLIJ_PANE_ID",
    "TERM_SESSION_ID",
    "SHLVL",
    "OLDPWD",
    "INIT_CWD",
];
const FOREIGN_PREFIXES: [&str; 11] = [
    "VITE_",
    "TAURI_",
    "CARGO_",
    "RUSTUP_",
    "TURBO_",
    "npm_",
    "ELECTRON_",
    "T3CODE_",
    "CMUX_",
    "GHOSTTY_",
    "ITERM_",
];

fn is_foreign(name: &OsStr) -> bool {
    let name = name.to_string_lossy();
    FOREIGN.contains(&name.as_ref())
        || FOREIGN_PREFIXES
            .iter()
            .any(|prefix| name.starts_with(prefix))
}

/// What a new shell starts with. It's a login shell, so the person's own
/// files set the rest, like in any terminal app.
fn environment(inherited: impl Iterator<Item = (OsString, OsString)>) -> Vec<(OsString, OsString)> {
    let mut vars: Vec<_> = inherited.filter(|(name, _)| !is_foreign(name)).collect();
    let has = |vars: &[(OsString, OsString)], wanted: &str| {
        vars.iter()
            .any(|(name, value)| name == wanted && !value.is_empty())
    };
    // An app opened from the Dock has no locale, and shells then measure
    // accents and symbols wrong.
    if !["LC_ALL", "LC_CTYPE", "LANG"]
        .iter()
        .any(|name| has(&vars, name))
    {
        let locale = if cfg!(target_os = "macos") {
            "en_US.UTF-8"
        } else {
            "C.UTF-8"
        };
        vars.push(("LC_CTYPE".into(), locale.into()));
    }
    for (name, value) in [
        ("TERM", "xterm-256color"),
        ("COLORTERM", "truecolor"),
        ("TERM_PROGRAM", "rcode"),
        ("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION")),
    ] {
        vars.retain(|(other, _)| other != name);
        vars.push((name.into(), value.into()));
    }
    vars
}

#[derive(Default)]
struct Output {
    /// The latest output, for a page that opens the terminal again.
    history: VecDeque<u8>,
    pending: Vec<u8>,
    /// Sent to the page, and not drawn yet.
    unread: usize,
    viewer: Option<Viewer>,
    /// Nothing more will come from the shell.
    is_drained: bool,
    exit: Option<u32>,
    /// How much the shell has written so far, in bytes.
    written: u64,
    /// How often it was cleared.
    clears: u64,
    /// The devices that follow it, the first one first.
    followers: Vec<Follower>,
    /// They were told that there is something new, and haven't read it.
    is_told: bool,
}

struct Follower {
    id: String,
    /// `None` for one that only looks.
    grid: Option<Grid>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    pub cols: u16,
    pub rows: u16,
}

/// What a terminal wrote since a device last asked.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tail {
    pub data: String,
    pub sequence: u64,
    /// Whether it starts over, instead of going on from what was read.
    pub is_whole: bool,
    pub clears: u64,
    pub cols: u16,
    pub rows: u16,
    pub exit_code: Option<u32>,
}

impl Output {
    fn keep(&mut self, bytes: &[u8]) {
        self.written += bytes.len() as u64;
        self.history.extend(bytes);
        let extra = self.history.len().saturating_sub(HISTORY_BYTES);
        if extra == 0 {
            return;
        }
        // From the start of a line, so it never starts inside a color code.
        let cut = self
            .history
            .range(extra..)
            .position(|byte| *byte == b'\n')
            .map_or(extra, |at| extra + at + 1);
        self.history.drain(..cut);
    }

    /// Reads on from `after`, or starts over when that is gone or too far back.
    fn tail(&mut self, after: Option<u64>, most: usize, grid: Grid) -> Tail {
        self.is_told = false;
        let first = self.written - self.history.len() as u64;
        let goes_on = after.filter(|after| {
            (first..=self.written).contains(after) && self.written - after <= most as u64
        });
        let skipped = match goes_on {
            Some(after) => (after - first) as usize,
            None => {
                let extra = self.history.len().saturating_sub(most);
                if extra == 0 {
                    0
                } else {
                    // From the start of a line, as the history itself.
                    self.history
                        .range(extra..)
                        .position(|byte| *byte == b'\n')
                        .map_or(extra, |at| extra + at + 1)
                }
            }
        };
        let mut bytes: Vec<u8> = self.history.range(skipped..).copied().collect();
        // The rest of a letter comes with the next read.
        let held = if self.exit.is_some() {
            0
        } else {
            tail::unfinished(&bytes)
        };
        bytes.truncate(bytes.len() - held);
        if goes_on.is_none() {
            bytes = tail::without_queries(&bytes);
        }
        Tail {
            data: String::from_utf8_lossy(&bytes).into_owned(),
            sequence: self.written - held as u64,
            is_whole: goes_on.is_none(),
            clears: self.clears,
            cols: grid.cols,
            rows: grid.rows,
            exit_code: self.exit,
        }
    }

    /// Whether the devices have to be told, which is once until they read.
    fn has_news(&mut self) -> bool {
        !self.followers.is_empty() && !std::mem::replace(&mut self.is_told, true)
    }
}

#[derive(Default)]
struct Stream {
    output: Mutex<Output>,
    changed: Condvar,
    /// Tells the devices that follow it that there is something to read.
    tell: OnceLock<Box<dyn Fn() + Send + Sync>>,
}

impl Stream {
    fn lock(&self) -> MutexGuard<'_, Output> {
        self.output.lock().unwrap()
    }

    /// Takes output in, and waits while the page is far behind.
    fn push(&self, bytes: &[u8]) {
        let mut output = self.lock();
        while output.viewer.is_some()
            && output.exit.is_none()
            && output.unread + output.pending.len() > UNREAD_BYTES
        {
            output = self.changed.wait(output).unwrap();
        }
        output.keep(bytes);
        if output.viewer.is_some() {
            output.pending.extend_from_slice(bytes);
            self.changed.notify_all();
        }
        let has_news = output.has_news();
        drop(output);
        self.tell_if(has_news);
    }

    fn tell_if(&self, has_news: bool) {
        if has_news && let Some(tell) = self.tell.get() {
            tell();
        }
    }

    /// The page that showed it is gone, so nothing waits for it anymore.
    fn detach(&self) {
        let mut output = self.lock();
        output.viewer = None;
        output.pending.clear();
        output.unread = 0;
        output.followers.clear();
        self.changed.notify_all();
    }

    /// Forgets what was written, here and wherever it's shown.
    fn clear(&self) {
        let mut output = self.lock();
        output.history.clear();
        output.clears += 1;
        if output.viewer.is_some() {
            // Only for the page: the shell knows nothing of it.
            output.pending.clear();
            output.pending.extend_from_slice(b"\x1b[H\x1b[2J\x1b[3J");
            self.changed.notify_all();
        }
        let has_news = output.has_news();
        drop(output);
        self.tell_if(has_news);
    }

    /// Shows the terminal in a page: what it wrote before, then what comes.
    fn attach(&self, viewer: Viewer) {
        let mut output = self.lock();
        output.pending.clear();
        let history: Vec<u8> = output.history.iter().copied().collect();
        output.unread = history.len();
        // Always sent, even empty, so the page knows the replay is over.
        let _ = viewer.send(InvokeResponseBody::Raw(history));
        output.viewer = Some(viewer);
        self.changed.notify_all();
    }

    fn read(&self, bytes: usize) {
        let mut output = self.lock();
        output.unread = output.unread.saturating_sub(bytes);
        self.changed.notify_all();
    }

    /// Says that the shell is gone, once its last output is in.
    fn finish(&self, code: u32) {
        let output = self.lock();
        let (mut output, _) = self
            .changed
            .wait_timeout_while(output, LAST_OUTPUT, |output| !output.is_drained)
            .unwrap();
        output.exit = Some(code);
        self.changed.notify_all();
        let has_news = output.has_news();
        drop(output);
        self.tell_if(has_news);
    }

    /// Sends output to the page until the shell is gone.
    fn deliver(&self) {
        loop {
            let mut output = self.lock();
            while output.pending.is_empty() && output.exit.is_none() {
                output = self.changed.wait(output).unwrap();
            }
            let bytes = std::mem::take(&mut output.pending);
            output.unread += bytes.len();
            let viewer = output.viewer.clone();
            let exit = output.exit;
            drop(output);
            if let Some(viewer) = viewer {
                if !bytes.is_empty() {
                    let _ = viewer.send(InvokeResponseBody::Raw(bytes));
                }
                if let Some(code) = exit {
                    let message = serde_json::json!({ "exitCode": code }).to_string();
                    let _ = viewer.send(InvokeResponseBody::Json(message));
                }
            }
            if exit.is_some() {
                return;
            }
            // The first piece goes at once, so typing never waits.
            thread::sleep(BATCH);
        }
    }
}

/// Where a terminal starts, and for what.
pub struct Launch {
    pub id: String,
    /// The chat or project it belongs to, as the page names it.
    pub scope: String,
    /// The home folder when there is none.
    pub folder: Option<PathBuf>,
    /// Typed for the person once the shell is ready.
    pub command: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

pub struct Terminal {
    pub id: String,
    pub scope: String,
    pub folder: Option<PathBuf>,
    pub pid: u32,
    /// Milliseconds since 1970.
    pub opened_at: u64,
    /// Gone once it's closed, which is what hangs up on the shell.
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Box<dyn Write + Send>>,
    stream: Arc<Stream>,
    size: Mutex<Size>,
}

struct Size {
    /// The page's, while it shows the terminal.
    page: Option<Grid>,
    now: Grid,
}

/// The largest grid that everyone who shows the terminal has room for.
fn shared(grids: impl Iterator<Item = Grid>) -> Option<Grid> {
    grids.reduce(|a, b| Grid {
        cols: a.cols.min(b.cols),
        rows: a.rows.min(b.rows),
    })
}

fn pty_size(Grid { cols, rows }: Grid) -> PtySize {
    PtySize {
        cols: cols.clamp(2, 1000),
        rows: rows.clamp(1, 1000),
        pixel_width: 0,
        pixel_height: 0,
    }
}

impl Terminal {
    /// Starts a shell, for the page that shows it or for a paired device.
    /// `on_news` runs when those that follow it have something to read, and
    /// `on_exit` once, after it's gone.
    pub fn open(
        launch: Launch,
        viewer: Option<Viewer>,
        on_news: impl Fn(&str) + Send + Sync + 'static,
        on_exit: impl FnOnce(&str) + Send + 'static,
    ) -> Result<Arc<Self>, String> {
        let Launch {
            id,
            scope,
            folder,
            command: typed,
            cols,
            rows,
        } = launch;
        if let Some(folder) = &folder
            && !folder.is_dir()
        {
            return Err(format!("{} isn’t there anymore.", folder.display()));
        }
        let pair = native_pty_system()
            .openpty(pty_size(Grid { cols, rows }))
            .map_err(|error| error.to_string())?;
        // Its own shell, as a login shell.
        let mut command = CommandBuilder::new_default_prog();
        command.env_clear();
        for (name, value) in environment(std::env::vars_os()) {
            command.env(name, value);
        }
        if let Some(folder) = folder.as_deref().or(home().as_deref()) {
            command.cwd(folder);
        }
        let child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| format!("The shell couldn’t start. {error}"))?;
        // Kept open here, it would never tell that the shell is gone.
        drop(pair.slave);
        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| error.to_string())?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| error.to_string())?;
        let stream = Arc::new(Stream::default());
        let now_shown = Grid { cols, rows };
        let page = viewer.is_some().then_some(now_shown);
        if let Some(viewer) = viewer {
            stream.attach(viewer);
        }
        let _ = stream.tell.set({
            let id = id.clone();
            Box::new(move || on_news(&id))
        });
        let terminal = Arc::new(Self {
            pid: child.process_id().unwrap_or_default(),
            id,
            scope,
            folder,
            opened_at: now(),
            master: Mutex::new(Some(pair.master)),
            writer: Mutex::new(writer),
            stream: stream.clone(),
            size: Mutex::new(Size {
                page,
                now: now_shown,
            }),
        });
        follow(stream, reader, child, {
            let id = terminal.id.clone();
            move || on_exit(&id)
        });
        if let Some(typed) = typed {
            let terminal = Arc::downgrade(&terminal);
            thread::spawn(move || type_when_ready(&terminal, &typed));
        }
        Ok(terminal)
    }

    /// Whether the shell reads keys at its prompt: its line editor turns off
    /// the system's own, which is on while the shell starts. None once it's
    /// closed, or where that can't be told.
    fn is_at_prompt(&self) -> Option<bool> {
        #[cfg(unix)]
        {
            let master = self.master.lock().unwrap();
            let terminal = master.as_ref()?.as_raw_fd()?;
            // SAFETY: all zeroes is a valid value of this plain C struct, and
            // the terminal is open while the lock is held.
            let mut modes: libc::termios = unsafe { std::mem::zeroed() };
            let read = unsafe { libc::tcgetattr(terminal, &raw mut modes) };
            (read == 0).then_some(modes.c_lflag & libc::ICANON == 0)
        }
        #[cfg(not(unix))]
        None
    }

    pub fn attach(&self, viewer: Viewer) {
        self.stream.attach(viewer);
    }

    pub fn read(&self, bytes: usize) {
        self.stream.read(bytes);
    }

    pub fn write(&self, bytes: &[u8]) -> Result<(), String> {
        let mut writer = self.writer.lock().unwrap();
        writer
            .write_all(bytes)
            .and_then(|()| writer.flush())
            .map_err(|error| error.to_string())
    }

    /// Sizes the page's view, or takes it out while it's hidden.
    pub fn resize(&self, page: Option<Grid>) -> Result<(), String> {
        self.size.lock().unwrap().page = page;
        self.fit()
    }

    /// Makes the shell as large as everyone who shows it can draw. Without
    /// anyone, it stays as it was.
    fn fit(&self) -> Result<(), String> {
        let mut size = self.size.lock().unwrap();
        let mut output = self.stream.lock();
        let followed = output.followers.iter().filter_map(|one| one.grid);
        let Some(wanted) = shared(size.page.into_iter().chain(followed)) else {
            return Ok(());
        };
        if wanted == size.now {
            return Ok(());
        }
        size.now = wanted;
        let has_news = output.has_news();
        drop(output);
        let resized = match self.master.lock().unwrap().as_ref() {
            Some(master) => master
                .resize(pty_size(wanted))
                .map_err(|error| error.to_string()),
            None => Ok(()),
        };
        drop(size);
        self.stream.tell_if(has_news);
        resized
    }

    /// Adds a device that follows it. With a grid, it shows it too.
    pub fn follow(&self, id: &str, grid: Option<Grid>) -> Result<(), String> {
        let mut output = self.stream.lock();
        output.followers.retain(|one| one.id != id);
        output.followers.push(Follower {
            id: id.to_owned(),
            grid,
        });
        drop(output);
        self.fit()
    }

    pub fn resize_follower(&self, id: &str, grid: Grid) -> Result<(), String> {
        let mut output = self.stream.lock();
        if let Some(one) = output.followers.iter_mut().find(|one| one.id == id) {
            one.grid = Some(grid);
        }
        drop(output);
        self.fit()
    }

    pub fn unfollow(&self, id: &str) -> Result<(), String> {
        self.stream.lock().followers.retain(|one| one.id != id);
        self.fit()
    }

    pub fn tail(&self, after: Option<u64>, most: usize) -> Tail {
        let grid = self.size.lock().unwrap().now;
        self.stream.lock().tail(after, most, grid)
    }

    /// Whether this device is the one whose terminal answers what a program
    /// asks. With more than one, the program would get as many answers.
    pub fn answers(&self, id: &str) -> bool {
        let output = self.stream.lock();
        output.viewer.is_none()
            && output
                .followers
                .iter()
                .find(|one| one.grid.is_some())
                .is_some_and(|one| one.id == id)
    }

    pub fn detach(&self) {
        self.stream.detach();
        self.size.lock().unwrap().page = None;
    }

    pub fn clear(&self) {
        self.stream.clear();
    }

    /// Ends the shell and everything still running in it.
    pub fn close(&self, patience: Duration) {
        #[cfg(unix)]
        super::processes::hang_up(&[self.pid], patience);
        #[cfg(not(unix))]
        let _ = patience;
        self.master.lock().unwrap().take();
    }
}

/// Types a command as soon as the shell takes it, so it shows once, after the
/// prompt, and is in the shell's history. A shell that never says so gets it
/// anyway.
fn type_when_ready(terminal: &Weak<Terminal>, command: &str) {
    let started = Instant::now();
    let mut looks = 0;
    while looks < READY_LOOKS && started.elapsed() < READY_TIMEOUT {
        thread::sleep(READY_EVERY);
        let Some(terminal) = terminal.upgrade() else {
            return;
        };
        looks = match terminal.is_at_prompt() {
            Some(true) => looks + 1,
            Some(false) => 0,
            None => break,
        };
    }
    if let Some(terminal) = terminal.upgrade() {
        // It can be gone by now, and says so by itself.
        let _ = terminal.write(format!("{command}\r").as_bytes());
    }
}

/// Reads the shell's output, passes it on and waits for its end.
fn follow(
    stream: Arc<Stream>,
    mut reader: Box<dyn Read + Send>,
    mut child: Box<dyn Child + Send + Sync>,
    on_exit: impl FnOnce() + Send + 'static,
) {
    let reading = stream.clone();
    thread::spawn(move || {
        let mut buffer = vec![0; 64 * 1024];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(size) => reading.push(&buffer[..size]),
                Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
                // Linux ends it with an error instead of an empty read.
                Err(_) => break,
            }
        }
        reading.lock().is_drained = true;
        reading.changed.notify_all();
    });
    let delivering = stream.clone();
    thread::spawn(move || delivering.deliver());
    thread::spawn(move || {
        // A shell that stays in the background keeps the output open, so its
        // end is what counts.
        let code = child.wait().map_or(1, |status| status.exit_code());
        stream.finish(code);
        on_exit();
    });
}

pub fn home() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .filter(|home| Path::is_dir(home))
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc;

    enum Message {
        Output(String),
        Exit(String),
    }

    fn viewer() -> (Viewer, mpsc::Receiver<Message>) {
        let (sender, receiver) = mpsc::channel();
        let viewer = Channel::new(move |body| {
            let _ = sender.send(match body {
                InvokeResponseBody::Raw(bytes) => {
                    Message::Output(String::from_utf8_lossy(&bytes).into_owned())
                }
                InvokeResponseBody::Json(json) => Message::Exit(json),
            });
            Ok(())
        });
        (viewer, receiver)
    }

    fn wait_for(receiver: &mpsc::Receiver<Message>, wanted: &str) -> String {
        let started = Instant::now();
        let mut seen = String::new();
        while started.elapsed() < Duration::from_secs(20) {
            match receiver.recv_timeout(Duration::from_millis(200)) {
                Ok(Message::Output(text)) => seen.push_str(&text),
                Ok(Message::Exit(json)) => seen.push_str(&json),
                Err(_) => {}
            }
            if seen.contains(wanted) {
                return seen;
            }
        }
        panic!("never saw {wanted:?} in {seen:?}");
    }

    fn open(folder: &Path, viewer: Viewer) -> (Arc<Terminal>, mpsc::Receiver<String>) {
        start(folder, viewer, None)
    }

    fn start(
        folder: &Path,
        viewer: Viewer,
        command: Option<String>,
    ) -> (Arc<Terminal>, mpsc::Receiver<String>) {
        let (sender, exits) = mpsc::channel();
        let launch = Launch {
            id: "one".into(),
            scope: "chat".into(),
            folder: Some(folder.to_owned()),
            command,
            cols: 100,
            rows: 30,
        };
        let terminal = Terminal::open(
            launch,
            Some(viewer),
            |_| {},
            move |id| {
                let _ = sender.send(id.to_owned());
            },
        )
        .unwrap();
        (terminal, exits)
    }

    #[test]
    fn a_shell_runs_in_its_folder_and_ends() {
        let folder = tempfile::tempdir().unwrap();
        let folder = folder.path().canonicalize().unwrap();
        let (viewer, output) = viewer();
        let (terminal, exits) = open(&folder, viewer);
        // Split, so the echo of what was typed isn't taken for the answer.
        terminal
            .write(
                b"printf 'at:%s size:%s prog:%s\\n' \"$PWD\" \"$(stty size)\" \"$TERM_PROGRAM\"\r",
            )
            .unwrap();
        let wanted = format!("at:{} size:30 100 prog:rcode", folder.display());
        wait_for(&output, &wanted);

        terminal.resize(Some(Grid { cols: 80, rows: 20 })).unwrap();
        terminal
            .write(b"printf 'now:%s\\n' \"$(stty size)\"\r")
            .unwrap();
        wait_for(&output, "now:20 80");

        terminal.write(b"exit 3\r").unwrap();
        wait_for(&output, "{\"exitCode\":3}");
        assert_eq!(exits.recv_timeout(Duration::from_secs(5)).unwrap(), "one");
    }

    #[test]
    fn a_command_it_starts_with_is_typed_once() {
        let folder = tempfile::tempdir().unwrap();
        let (viewer, output) = viewer();
        let command = "printf 'st%s\\n' arted; exit 4".to_owned();
        let (_terminal, _exits) = start(folder.path(), viewer, Some(command));
        let started = Instant::now();
        let mut seen = String::new();
        while started.elapsed() < Duration::from_secs(20) && !seen.contains("exitCode") {
            match output.recv_timeout(Duration::from_millis(200)) {
                Ok(Message::Output(text)) | Ok(Message::Exit(text)) => seen.push_str(&text),
                Err(_) => {}
            }
        }
        assert!(
            seen.contains("started") && seen.contains("\"exitCode\":4"),
            "{seen}"
        );
        // The system would echo it first if it came before the prompt.
        assert!(!seen.trim_start().starts_with("printf"), "{seen}");
    }

    #[test]
    fn a_page_that_comes_back_gets_what_was_written() {
        let folder = tempfile::tempdir().unwrap();
        let (first, output) = viewer();
        let (terminal, _exits) = open(folder.path(), first);
        terminal.write(b"printf 'be%s\\n' fore\r").unwrap();
        wait_for(&output, "before");
        let (second, output) = viewer();
        terminal.attach(second);
        wait_for(&output, "before");
        terminal.close(Duration::from_secs(1));
    }

    #[test]
    fn closing_ends_what_ignores_a_hang_up() {
        let folder = tempfile::tempdir().unwrap();
        let (viewer, output) = viewer();
        let (terminal, exits) = open(folder.path(), viewer);
        terminal
            .write(b"sh -c 'trap \"\" HUP; echo \"pid:$$:\"; while :; do sleep 1; done'\r")
            .unwrap();
        let started = Instant::now();
        let mut seen = String::new();
        let pid: i32 = loop {
            assert!(started.elapsed() < Duration::from_secs(20), "{seen}");
            if let Ok(Message::Output(text)) = output.recv_timeout(Duration::from_millis(200)) {
                seen.push_str(&text);
            }
            let found = seen
                .split("pid:")
                .filter_map(|rest| rest.split_once(':')?.0.parse().ok())
                .next();
            if let Some(pid) = found {
                break pid;
            }
        };
        terminal.close(Duration::from_millis(300));
        exits.recv_timeout(Duration::from_secs(5)).unwrap();
        let gone = Instant::now();
        // SAFETY: signal 0 only checks that the process exists.
        while unsafe { libc::kill(pid, 0) } == 0 {
            assert!(gone.elapsed() < Duration::from_secs(5), "{pid} still runs");
            thread::sleep(Duration::from_millis(50));
        }
    }

    #[test]
    fn a_flood_waits_for_the_page() {
        let stream = Arc::new(Stream::default());
        let (viewer, output) = viewer();
        stream.attach(viewer);
        let delivering = stream.clone();
        thread::spawn(move || delivering.deliver());
        let pushing = stream.clone();
        let flood = thread::spawn(move || {
            for _ in 0..40 {
                pushing.push(&[b'x'; 64 * 1024]);
            }
        });
        thread::sleep(Duration::from_millis(400));
        assert!(!flood.is_finished());
        let started = Instant::now();
        while !flood.is_finished() {
            assert!(started.elapsed() < Duration::from_secs(10));
            if let Ok(Message::Output(text)) = output.recv_timeout(Duration::from_millis(20)) {
                stream.read(text.len());
            }
        }
        stream.finish(0);
    }

    fn grid(cols: u16, rows: u16) -> Grid {
        Grid { cols, rows }
    }

    #[test]
    fn devices_follow_a_shell_without_a_page() {
        let folder = tempfile::tempdir().unwrap();
        let (news, told) = mpsc::channel();
        let (exit, _exits) = mpsc::channel();
        let launch = Launch {
            id: "one".into(),
            scope: "chat".into(),
            folder: Some(folder.path().to_owned()),
            command: None,
            cols: 100,
            rows: 30,
        };
        let terminal = Terminal::open(
            launch,
            None,
            move |id| {
                let _ = news.send(id.to_owned());
            },
            move |_| {
                let _ = exit.send(());
            },
        )
        .unwrap();
        terminal.follow("phone", Some(grid(60, 40))).unwrap();
        let mut seen = String::new();
        let mut after = None;
        let mut until = |wanted: &str| {
            let started = Instant::now();
            loop {
                assert!(started.elapsed() < Duration::from_secs(20), "{seen}");
                let tail = terminal.tail(after, 1024 * 1024);
                assert_eq!(tail.is_whole, after.is_none());
                after = Some(tail.sequence);
                seen.push_str(&tail.data);
                if let Some(code) = tail.exit_code {
                    seen.push_str(&format!("exit:{code}"));
                }
                if seen.contains(wanted) {
                    return;
                }
                let _ = told.recv_timeout(Duration::from_millis(500));
            }
        };
        terminal
            .write("printf 'size:%s ñ\\n' \"$(stty size)\"\r".as_bytes())
            .unwrap();
        until("size:40 60 ñ");
        // The one with less room decides, and its room comes back after it.
        terminal.resize(Some(grid(50, 50))).unwrap();
        assert_eq!(terminal.tail(None, 10).cols, 50);
        terminal.resize(None).unwrap();
        terminal.follow("tablet", Some(grid(90, 20))).unwrap();
        terminal.follow("watch", None).unwrap();
        let tail = terminal.tail(None, 10);
        assert_eq!((tail.cols, tail.rows), (60, 20));
        assert!(terminal.answers("phone") && !terminal.answers("tablet"));
        terminal.unfollow("phone").unwrap();
        assert!(terminal.answers("tablet") && !terminal.answers("watch"));
        assert_eq!(terminal.tail(None, 10).cols, 90);
        terminal.write(b"exit 5\r").unwrap();
        until("exit:5");
    }

    #[test]
    fn a_tail_goes_on_or_starts_over() {
        let mut output = Output::default();
        let read = |output: &mut Output, after| output.tail(after, 12, grid(80, 24));
        output.keep("one\nñ".as_bytes());
        let all = read(&mut output, None);
        assert_eq!((all.data.as_str(), all.sequence), ("one\nñ", 6));
        // Half a letter waits for the rest.
        output.keep(&"é".as_bytes()[..1]);
        let none = read(&mut output, Some(6));
        assert_eq!((none.data.as_str(), none.sequence), ("", 6));
        output.keep(&"é".as_bytes()[1..]);
        assert_eq!(read(&mut output, Some(6)).data, "é");
        // Too far behind, it gets the latest whole lines.
        output.keep(b"\ntwo\nthree\nfour\n");
        let late = read(&mut output, Some(6));
        assert!(late.is_whole);
        assert_eq!(late.data, "three\nfour\n");
        assert!(read(&mut output, Some(9999)).is_whole);
    }

    #[test]
    fn devices_never_hold_the_shell_and_are_told_once() {
        let stream = Stream::default();
        let (news, told) = mpsc::channel();
        let _ = stream.tell.set(Box::new(move || {
            let _ = news.send(());
        }));
        stream.push(b"before");
        stream.lock().followers.push(Follower {
            id: "phone".into(),
            grid: None,
        });
        // Far more than a page may leave unread.
        for _ in 0..40 {
            stream.push(&[b'x'; 64 * 1024]);
        }
        assert_eq!(told.try_iter().count(), 1);
        stream.lock().tail(None, 10, grid(80, 24));
        stream.push(b"more");
        assert_eq!(told.try_iter().count(), 1);

        stream.lock().tail(None, 10, grid(80, 24));
        stream.clear();
        assert_eq!(told.try_iter().count(), 1);
        let after = stream.lock().tail(None, 10, grid(80, 24));
        assert_eq!((after.data.as_str(), after.clears), ("", 1));
    }

    #[test]
    fn a_page_that_is_gone_no_longer_holds_the_shell() {
        let stream = Arc::new(Stream::default());
        let (viewer, _output) = viewer();
        stream.attach(viewer);
        let pushing = stream.clone();
        let flood = thread::spawn(move || {
            for _ in 0..40 {
                pushing.push(&[b'x'; 64 * 1024]);
            }
        });
        thread::sleep(Duration::from_millis(100));
        assert!(!flood.is_finished());
        stream.detach();
        flood.join().unwrap();
    }

    #[test]
    fn history_is_bounded_and_starts_at_a_line() {
        let mut output = Output::default();
        for _ in 0..(HISTORY_BYTES / 8 + 100) {
            output.keep(b"1234567\n");
        }
        assert!(output.history.len() <= HISTORY_BYTES);
        let start: Vec<u8> = output.history.iter().take(8).copied().collect();
        assert_eq!(start, b"1234567\n");
    }

    #[test]
    fn a_shell_never_gets_the_parents_identity() {
        let vars = environment(
            [
                ("PATH", "/bin"),
                ("PORT", "1420"),
                ("TERM_PROGRAM", "ghostty"),
                ("VITE_KEY", "x"),
                ("npm_config_x", "y"),
                ("LANG", "es_MX.UTF-8"),
            ]
            .into_iter()
            .map(|(name, value)| (name.into(), value.into())),
        );
        let get = |wanted: &str| {
            let mut found = vars.iter().filter(|(name, _)| name == wanted);
            let value = found.next().map(|(_, value)| value.to_str().unwrap());
            assert!(found.next().is_none(), "{wanted} is there twice");
            value
        };
        assert_eq!(get("PATH"), Some("/bin"));
        assert_eq!(get("PORT"), None);
        assert_eq!(get("VITE_KEY"), None);
        assert_eq!(get("npm_config_x"), None);
        assert_eq!(get("TERM_PROGRAM"), Some("rcode"));
        assert_eq!(get("LANG"), Some("es_MX.UTF-8"));
        assert_eq!(get("LC_CTYPE"), None);
    }
}
