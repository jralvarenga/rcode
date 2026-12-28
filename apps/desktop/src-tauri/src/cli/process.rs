//! Bounded subprocess execution, including descendants that inherit pipes.
use std::{
    collections::HashSet,
    io::{Read, Write},
    process::{Child, ChildStderr, ChildStdin, ChildStdout, Command, ExitStatus, Stdio},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

static GROUPS: OnceLock<Mutex<HashSet<u32>>> = OnceLock::new();
static EXITING: AtomicBool = AtomicBool::new(false);

fn groups() -> &'static Mutex<HashSet<u32>> {
    GROUPS.get_or_init(Default::default)
}

#[cfg(unix)]
fn kill_group(pid: u32) {
    // SAFETY: a negative pid targets the process group created at spawn.
    unsafe {
        libc::kill(-(pid as i32), libc::SIGKILL);
    }
}

pub fn shutdown() {
    let active = groups().lock().unwrap();
    EXITING.store(true, Ordering::SeqCst);
    #[cfg(unix)]
    for &pid in active.iter() {
        kill_group(pid);
    }
    drop(active);
}

fn kill(child: &mut Child) {
    #[cfg(unix)]
    kill_group(child.id());
    let _ = child.kill();
    let _ = child.wait();
}

pub struct Capture {
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    pub status: Option<ExitStatus>,
    pub matched: bool,
}

impl Capture {
    pub fn success(&self) -> bool {
        self.status.is_some_and(|status| status.success())
    }
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }
    pub fn combined(&self) -> String {
        format!("{}\n{}", self.text(), String::from_utf8_lossy(&self.stderr))
    }
}

/// Gives the command a session of its own, not only a group: without a
/// controlling terminal, an interactive shell or an installer can't be stopped
/// by job control or prompt on /dev/tty when rcode was started from a terminal.
fn detach(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // SAFETY: setsid is async-signal-safe and touches no Rust state.
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    #[cfg(not(unix))]
    let _ = command;
}

/// A process that runs until it is dropped, with every descendant.
pub struct Live {
    child: Child,
    pub stdin: Option<ChildStdin>,
    pub stdout: Option<ChildStdout>,
    pub stderr: Option<ChildStderr>,
}

impl Live {
    pub fn id(&self) -> u32 {
        self.child.id()
    }

    /// Asks the process and its group to end. Dropping it kills what is left.
    pub fn terminate(&self) {
        #[cfg(unix)]
        // SAFETY: a negative pid targets the process group created at spawn.
        unsafe {
            libc::kill(-(self.child.id() as i32), libc::SIGTERM);
        }
    }

    /// Whether it has ended, without waiting.
    pub fn has_ended(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        let pid = self.child.id();
        kill(&mut self.child);
        groups().lock().unwrap().remove(&pid);
    }
}

pub fn spawn(mut command: Command) -> std::io::Result<Live> {
    detach(&mut command);
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut active = groups().lock().unwrap();
    if EXITING.load(Ordering::SeqCst) {
        return Err(std::io::ErrorKind::Interrupted.into());
    }
    let mut child = command.spawn()?;
    active.insert(child.id());
    Ok(Live {
        stdin: child.stdin.take(),
        stdout: child.stdout.take(),
        stderr: child.stderr.take(),
        child,
    })
}

#[cfg(unix)]
trait Pipe: Read + Send + std::os::fd::AsRawFd + 'static {}
#[cfg(unix)]
impl<T: Read + Send + std::os::fd::AsRawFd + 'static> Pipe for T {}
#[cfg(not(unix))]
trait Pipe: Read + Send + 'static {}
#[cfg(not(unix))]
impl<T: Read + Send + 'static> Pipe for T {}

/// Waits until there is something to read, or returns `false` once `done`.
#[cfg(unix)]
fn wait_readable(reader: &impl Pipe, done: &AtomicBool) -> bool {
    let mut poll = libc::pollfd {
        fd: reader.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    while !done.load(Ordering::SeqCst) {
        // SAFETY: `poll` is one valid pollfd whose descriptor `reader` owns.
        if unsafe { libc::poll(&mut poll, 1, 250) } > 0 {
            return true;
        }
    }
    false
}
#[cfg(not(unix))]
fn wait_readable(_: &impl Pipe, _: &AtomicBool) -> bool {
    true
}

/// Each reader sends chunks independently. It ends with the pipe, or when `done`
/// if an escaped descendant keeps the pipe open.
fn drain(
    mut reader: impl Pipe,
    stdout: bool,
    sender: mpsc::SyncSender<(bool, Vec<u8>)>,
    done: Arc<AtomicBool>,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut buf = [0; 8192];
        while wait_readable(&reader, &done)
            && let Ok(size) = reader.read(&mut buf)
        {
            if size == 0 || sender.send((stdout, buf[..size].to_vec())).is_err() {
                break;
            }
        }
    })
}

/// The callback can finish an interactive exchange early. All other commands
/// have closed stdin. Captures are bounded independently of streaming output.
pub fn run(
    command: Command,
    timeout: Duration,
    cancel: &AtomicBool,
    input: Option<&str>,
    on_chunk: impl FnMut(bool, &[u8], &mut Option<ChildStdin>) -> bool,
) -> Option<Capture> {
    run_with_stdout_limit(command, timeout, cancel, input, 8 * 1024 * 1024, on_chunk)
}

pub fn run_with_stdout_limit(
    mut command: Command,
    timeout: Duration,
    cancel: &AtomicBool,
    input: Option<&str>,
    stdout_limit: usize,
    mut on_chunk: impl FnMut(bool, &[u8], &mut Option<ChildStdin>) -> bool,
) -> Option<Capture> {
    detach(&mut command);
    command
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut active = groups().lock().unwrap();
    if EXITING.load(Ordering::SeqCst) || cancel.load(Ordering::SeqCst) {
        return None;
    }
    let mut child = command.spawn().ok()?;
    let pid = child.id();
    active.insert(pid);
    drop(active);
    let started = Instant::now();
    let (sender, receiver) = mpsc::sync_channel(32);
    let done = Arc::new(AtomicBool::new(false));
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    drain(stdout, true, sender.clone(), done.clone());
    drain(stderr, false, sender, done.clone());
    let mut stdin = child.stdin.take();
    if let Some(input) = input {
        let _ = stdin.as_mut().unwrap().write_all(input.as_bytes());
    }
    let mut capture = Capture {
        stdout: Vec::new(),
        stderr: Vec::new(),
        status: None,
        matched: false,
    };
    let mut consume = |stdout, data: Vec<u8>, capture: &mut Capture| {
        let buffer = if stdout {
            &mut capture.stdout
        } else {
            &mut capture.stderr
        };
        let limit = if stdout {
            stdout_limit
        } else {
            8 * 1024 * 1024
        };
        let remaining = limit.saturating_sub(buffer.len());
        buffer.extend_from_slice(&data[..data.len().min(remaining)]);
        capture.matched |= on_chunk(stdout, &data, &mut stdin);
    };
    loop {
        if cancel.load(Ordering::SeqCst)
            || EXITING.load(Ordering::SeqCst)
            || started.elapsed() >= timeout
            || capture.matched
        {
            break;
        }
        match receiver.recv_timeout(Duration::from_millis(20)) {
            Ok((stdout, data)) => consume(stdout, data, &mut capture),
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                thread::sleep(Duration::from_millis(20));
                consume(true, Vec::new(), &mut capture);
            }
            Err(mpsc::RecvTimeoutError::Timeout) => consume(true, Vec::new(), &mut capture),
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                capture.status = Some(status);
                break;
            }
            Ok(None) => {}
            Err(_) => break,
        }
    }
    kill(&mut child);
    groups().lock().unwrap().remove(&pid);
    let deadline = Instant::now() + Duration::from_millis(250);
    while Instant::now() < deadline {
        match receiver.recv_timeout(Duration::from_millis(10)) {
            Ok((stdout, data)) => consume(stdout, data, &mut capture),
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
    done.store(true, Ordering::SeqCst);
    Some(capture)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn children_have_no_controlling_terminal() {
        let mut command = Command::new("/bin/sh");
        command.args([
            "-c",
            "exec 2>/dev/null; if : </dev/tty; then echo tty; else echo none; fi",
        ]);
        let result = run(
            command,
            Duration::from_secs(5),
            &AtomicBool::new(false),
            None,
            |_, _, _| false,
        )
        .unwrap();
        assert_eq!(result.text().trim(), "none");
    }

    #[cfg(unix)]
    #[test]
    fn timeout_kills_grandchild_holding_stdout() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "sleep 60 & wait"]);
        let start = Instant::now();
        let result = run(
            command,
            Duration::from_millis(100),
            &AtomicBool::new(false),
            None,
            |_, _, _| false,
        )
        .unwrap();
        assert!(!result.success());
        assert!(start.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn exited_parent_with_inherited_pipe_does_not_hang() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "sleep 60 & exit 0"]);
        let start = Instant::now();
        let result = run(
            command,
            Duration::from_secs(5),
            &AtomicBool::new(false),
            None,
            |_, _, _| false,
        )
        .unwrap();
        assert!(result.success());
        assert!(start.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[test]
    fn a_reader_ends_even_if_its_pipe_stays_open() {
        let (reader, _held_open) = std::os::unix::net::UnixStream::pair().unwrap();
        let (sender, _receiver) = mpsc::sync_channel(1);
        let done = Arc::new(AtomicBool::new(false));
        let thread = drain(reader, true, sender, done.clone());
        // Long enough for it to be waiting on the pipe already.
        thread::sleep(Duration::from_millis(300));
        done.store(true, Ordering::SeqCst);
        thread.join().unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn larger_stdout_limit_preserves_output_past_the_default_limit() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "head -c 9000000 /dev/zero"]);
        let result = run_with_stdout_limit(
            command,
            Duration::from_secs(5),
            &AtomicBool::new(false),
            None,
            10_000_000,
            |_, _, _| false,
        )
        .unwrap();
        assert!(result.success());
        assert_eq!(result.stdout.len(), 9_000_000);
    }

    #[cfg(unix)]
    #[test]
    fn drains_big_output() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "yes x | head -c 1000000; yes y | head -c 1000000 >&2"]);
        let result = run(
            command,
            Duration::from_secs(5),
            &AtomicBool::new(false),
            None,
            |_, _, _| false,
        )
        .unwrap();
        assert!(result.success());
        assert_eq!(result.stdout.len(), 1000000);
        assert_eq!(result.stderr.len(), 1000000);
    }
}
