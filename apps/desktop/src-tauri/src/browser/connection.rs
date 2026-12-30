//! Runs the browser and speaks the Chrome DevTools Protocol with it.
//!
//! It goes over a pair of pipes only the two processes hold, never a port,
//! which any program on the computer could connect to.
use super::frames::Frames;
use crate::cli::process::{self, Live};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::Command,
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};
use tokio::sync::oneshot;

/// The events the page follows. The rest, like every piece of data a request
/// receives, would only be noise.
const EVENTS: [&str; 22] = [
    "Browser.downloadWillBegin",
    "Input.dragIntercepted",
    "Log.entryAdded",
    "Network.loadingFailed",
    "Network.requestWillBeSent",
    "Network.responseReceived",
    "Page.domContentEventFired",
    "Page.fileChooserOpened",
    "Page.frameNavigated",
    "Page.frameStartedLoading",
    "Page.frameStoppedLoading",
    "Page.javascriptDialogClosed",
    "Page.javascriptDialogOpening",
    "Page.loadEventFired",
    "Page.navigatedWithinDocument",
    "Runtime.bindingCalled",
    "Runtime.consoleAPICalled",
    "Runtime.exceptionThrown",
    "Target.targetCrashed",
    "Target.targetCreated",
    "Target.targetDestroyed",
    "Target.targetInfoChanged",
];

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

type Reply = Result<Value, String>;

/// Where commands go. The frames and the page both write to it.
pub struct Sender {
    pipe: Mutex<Box<dyn Write + Send>>,
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
    is_closed: AtomicBool,
}

impl Sender {
    pub fn new(pipe: impl Write + Send + 'static) -> Self {
        Self {
            pipe: Mutex::new(Box::new(pipe)),
            next: AtomicU64::new(1),
            waiting: Mutex::default(),
            is_closed: AtomicBool::new(false),
        }
    }

    fn write(&self, id: u64, session: Option<&str>, method: &str, params: Value) -> bool {
        let mut message = json!({ "id": id, "method": method, "params": params });
        if let Some(session) = session {
            message["sessionId"] = session.into();
        }
        let mut bytes = message.to_string().into_bytes();
        bytes.push(0);
        lock(&self.pipe).write_all(&bytes).is_ok()
    }

    /// Sends a command nobody waits for.
    pub fn tell(&self, session: &str, method: &str, params: Value) {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        self.write(id, Some(session), method, params);
    }

    /// Sends a command and hands back where its answer arrives.
    pub fn ask(
        &self,
        session: Option<&str>,
        method: &str,
        params: Value,
    ) -> oneshot::Receiver<Reply> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (reply, replied) = oneshot::channel();
        lock(&self.waiting).insert(id, reply);
        if !self.write(id, session, method, params) {
            self.answer(id, Err("The browser closed.".into()));
        }
        replied
    }

    fn answer(&self, id: u64, reply: Reply) {
        if let Some(waiting) = lock(&self.waiting).remove(&id) {
            let _ = waiting.send(reply);
        }
    }

    fn close(&self) {
        self.is_closed.store(true, Ordering::Release);
        for (_, waiting) in lock(&self.waiting).drain() {
            let _ = waiting.send(Err("The browser closed.".into()));
        }
    }
}

/// A running browser. It ends when this is dropped.
pub struct Connection {
    pub program: std::path::PathBuf,
    sender: Arc<Sender>,
    pub frames: Arc<Frames>,
    /// Closed once the browser is gone.
    ended: Mutex<mpsc::Receiver<()>>,
    _process: Live,
}

impl Connection {
    pub async fn call(
        &self,
        session: Option<&str>,
        method: &str,
        params: Value,
        patience: Duration,
    ) -> Reply {
        let reply = self.sender.ask(session, method, params);
        match tokio::time::timeout(patience, reply).await {
            Ok(reply) => reply.unwrap_or_else(|_| Err("The browser closed.".into())),
            Err(_) => Err("The browser took too long to answer.".into()),
        }
    }

    /// Whether the browser is gone, by itself or because it was asked to.
    pub fn has_ended(&self) -> bool {
        self.sender.is_closed.load(Ordering::Acquire)
    }

    /// Asks it to end, so it saves its cookies, and waits a moment for it.
    pub fn quit(&self) {
        drop(self.sender.ask(None, "Browser.close", json!({})));
        let _ = lock(&self.ended).recv_timeout(Duration::from_millis(1500));
    }

    /// Starts it with the profile in `profile`. `on_event` hears what happens
    /// in it, and `None` once it's gone.
    #[cfg(unix)]
    pub fn open(
        program: &Path,
        profile: &Path,
        on_event: impl Fn(Option<Value>) + Send + 'static,
    ) -> Result<Self, String> {
        let failed = |error: std::io::Error| format!("The browser couldn't start. {error}");
        fs::create_dir_all(profile).map_err(failed)?;
        // It holds the person's sign-ins.
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(profile, fs::Permissions::from_mode(0o700));

        let (theirs_in, ours_out) = std::io::pipe().map_err(failed)?;
        let (ours_in, theirs_out) = std::io::pipe().map_err(failed)?;
        let mut command = command(program, profile);
        give_pipes(&mut command, &theirs_in, &theirs_out);
        let mut process = process::spawn(command).map_err(failed)?;
        // Only its own copies are left, so the pipe ends with it.
        drop((theirs_in, theirs_out));
        drop(process.stdin.take());
        drain(process.stdout.take());
        drain(process.stderr.take());

        let sender = Arc::new(Sender::new(ours_out));
        let frames = Arc::new(Frames::new(Arc::clone(&sender)));
        let (reads, draws) = (Arc::clone(&sender), Arc::clone(&frames));
        let (ending, ended) = mpsc::channel();
        thread::spawn(move || {
            read(ours_in, &reads, &draws, &on_event);
            reads.close();
            on_event(None);
            drop(ending);
        });
        Ok(Self {
            program: program.to_owned(),
            sender,
            frames,
            ended: Mutex::new(ended),
            _process: process,
        })
    }

    #[cfg(not(unix))]
    pub fn open(
        _: &Path,
        _: &Path,
        _: impl Fn(Option<Value>) + Send + 'static,
    ) -> Result<Self, String> {
        Err("The built-in browser isn't available on this system yet.".into())
    }
}

pub(super) fn startup_error(program: &Path) -> String {
    if cfg!(target_os = "linux") {
        if let Ok(output) = Command::new("ldd").arg(program).output() {
            let libraries = String::from_utf8_lossy(&output.stdout);
            let missing: Vec<_> = libraries
                .lines()
                .filter_map(|line| {
                    let name = line.trim().strip_suffix(" => not found")?;
                    name.bytes()
                        .all(|byte| {
                            byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_')
                        })
                        .then_some(name)
                })
                .collect();
            if !missing.is_empty() {
                return format!(
                    "Chromium needs these system libraries on the host: {}.",
                    missing.join(", ")
                );
            }
        }
        return "Chromium could not start on the host. Install the Chromium system libraries, check that the sandbox can use unprivileged user namespaces, and run rcode as a regular user.".into();
    }
    "Chromium could not start on the host.".into()
}

fn command(program: &Path, profile: &Path) -> Command {
    let mut command = Command::new(program);
    // Pages have no use for what the shell that started rcode knows.
    command.env_clear();
    for name in ["HOME", "PATH", "TMPDIR", "LANG", "TZ", "XDG_RUNTIME_DIR"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    let mut data = std::ffi::OsString::from("--user-data-dir=");
    data.push(profile);
    command.arg(data).args([
        "--remote-debugging-pipe",
        "--no-startup-window",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--disable-breakpad",
        "--disable-component-update",
        "--disable-sync",
        "--mute-audio",
        // Frames ignore the scale a page is given, so only a real one is sharp.
        // `RENDER_SCALE` in page.ts says the same.
        "--force-device-scale-factor=2",
        // Its cookies are only for it, so it never asks for the keychain.
        "--use-mock-keychain",
        "--password-store=basic",
    ]);
    command
}

/// The browser reads commands from descriptor 3 and writes to 4.
#[cfg(unix)]
fn give_pipes(
    command: &mut Command,
    input: &impl std::os::fd::AsRawFd,
    output: &impl std::os::fd::AsRawFd,
) {
    use std::os::unix::process::CommandExt;
    let (input, output) = (input.as_raw_fd(), output.as_raw_fd());
    // SAFETY: only async-signal-safe calls, on descriptors that stay open
    // until the command was spawned.
    unsafe {
        command.pre_exec(move || {
            // Moved out of the way first, since either can already be 3 or 4.
            let input = libc::fcntl(input, libc::F_DUPFD_CLOEXEC, 10);
            let output = libc::fcntl(output, libc::F_DUPFD_CLOEXEC, 10);
            if input < 0 || output < 0 || libc::dup2(input, 3) < 0 || libc::dup2(output, 4) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
}

/// Reads what nobody needs, or the browser would stop once the pipe is full.
fn drain(pipe: Option<impl Read + Send + 'static>) {
    if let Some(mut pipe) = pipe {
        thread::spawn(move || std::io::copy(&mut pipe, &mut std::io::sink()));
    }
}

/// Handles messages until the pipe ends.
fn read(pipe: impl Read, sender: &Sender, frames: &Arc<Frames>, on_event: &impl Fn(Option<Value>)) {
    let mut pipe = BufReader::with_capacity(256 * 1024, pipe);
    let mut bytes = Vec::new();
    while pipe.read_until(0, &mut bytes).is_ok_and(|size| size > 0) {
        if bytes.last() == Some(&0) {
            bytes.pop();
        }
        let message = serde_json::from_slice::<Value>(&bytes);
        bytes.clear();
        let Ok(mut message) = message else { continue };
        if let Some(id) = message["id"].as_u64() {
            sender.answer(
                id,
                match message["error"]["message"].as_str() {
                    Some(error) => Err(error.to_owned()),
                    None => Ok(message["result"].take()),
                },
            );
        } else if message["method"] == "Page.screencastFrame" {
            frames.receive(message);
        } else if message["method"]
            .as_str()
            .is_some_and(|method| EVENTS.contains(&method))
        {
            // A failed-request summary needs neither credentials nor bodies.
            match message["method"].as_str() {
                Some("Network.requestWillBeSent") => {
                    let params = &mut message["params"];
                    *params = json!({
                        "requestId": params["requestId"].take(),
                        "request": {
                            "url": params["request"]["url"].take(),
                            "method": params["request"]["method"].take(),
                        },
                    });
                }
                Some("Network.responseReceived") => {
                    let params = &mut message["params"];
                    *params = json!({
                        "requestId": params["requestId"].take(),
                        "response": { "status": params["response"]["status"].take() },
                    });
                }
                _ => {}
            }
            on_event(Some(message));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_go_to_who_asked_and_noise_is_left_out() {
        let sender = Arc::new(Sender::new(std::io::sink()));
        let frames = Arc::new(Frames::new(Arc::clone(&sender)));
        let first = sender.ask(None, "A.one", json!({}));
        let second = sender.ask(None, "A.two", json!({}));
        let messages = [
            r#"{"id":2,"error":{"message":"No such thing"}}"#,
            r#"{"method":"Network.dataReceived","params":{}}"#,
            r#"{"method":"Page.loadEventFired","params":{}}"#,
            r#"{"id":1,"result":{"ok":true}}"#,
        ]
        .join("\0");
        let (events, heard) = mpsc::channel();
        read(messages.as_bytes(), &sender, &frames, &|event| {
            events.send(event).unwrap();
        });
        assert_eq!(first.blocking_recv().unwrap(), Ok(json!({ "ok": true })));
        assert_eq!(second.blocking_recv().unwrap(), Err("No such thing".into()));
        assert_eq!(
            heard.try_recv().unwrap().unwrap()["method"],
            "Page.loadEventFired"
        );
        assert!(heard.try_recv().is_err());
    }

    #[test]
    fn a_network_summary_only_passes_the_fields_the_page_uses() {
        let sender = Arc::new(Sender::new(std::io::sink()));
        let frames = Arc::new(Frames::new(Arc::clone(&sender)));
        let (events, heard) = mpsc::channel();
        let request = br#"{"method":"Network.requestWillBeSent","sessionId":"s","params":{"requestId":"r","request":{"url":"http://example.test/","method":"POST","headers":{"Cookie":"fixture"},"postData":"fixture"}}}"#;
        read(&request[..], &sender, &frames, &|event| {
            events.send(event).unwrap()
        });
        let request = heard.try_recv().unwrap().unwrap();
        assert_eq!(
            request["params"]["request"],
            json!({ "url": "http://example.test/", "method": "POST" })
        );
    }

    #[test]
    fn whoever_waits_is_told_when_it_closes() {
        let sender = Sender::new(std::io::sink());
        let reply = sender.ask(None, "A.one", json!({}));
        sender.close();
        assert!(reply.blocking_recv().unwrap().is_err());
    }
}
