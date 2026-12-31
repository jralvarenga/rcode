//! Reads what runs on this computer: processes, the folders they work in and
//! the ports they listen on. It only looks, except for `hang_up` and `end`.
use super::list::{Listener, Process};
use crate::cli::{environment, process};
use std::{
    collections::HashSet,
    path::PathBuf,
    process::Command,
    sync::atomic::AtomicBool,
    thread,
    time::{Duration, Instant},
};

const TIMEOUT: Duration = Duration::from_secs(5);
/// How long the system takes to clear away what was forced to end.
const FORCED: Duration = Duration::from_millis(500);

/// Both tools write other alphabets as escapes without a UTF-8 locale.
const LOCALE: &str = if cfg!(target_os = "macos") {
    "en_US.UTF-8"
} else {
    "C.UTF-8"
};

fn run(mut command: Command) -> Option<process::Capture> {
    command.env("LC_ALL", LOCALE);
    process::run(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
}

/// What a command answers, when it works.
pub fn read(command: Command) -> Option<String> {
    run(command)
        .filter(|capture| capture.success())
        .map(|capture| capture.text())
}

/// The files a process has open.
pub fn open_files(pid: u32) -> Vec<String> {
    let mut command = Command::new(if cfg!(target_os = "macos") {
        "/usr/sbin/lsof"
    } else {
        "lsof"
    });
    command.args(["-nPw", "-Fn", "-p", &pid.to_string()]);
    run(command)
        .map(|capture| capture.text())
        .unwrap_or_default()
        .lines()
        .filter_map(|line| line.strip_prefix('n'))
        .filter(|name| name.starts_with('/'))
        .map(str::to_owned)
        .collect()
}

/// What `ps` says of each process.
const COLUMNS: &str = "pid=,ppid=,pgid=,tpgid=,tty=,etime=,command=";

/// Every process, with the terminal it's in.
pub fn read_processes() -> Result<Vec<Process>, String> {
    let mut command = Command::new("/bin/ps");
    command.args(["-axww", "-o", COLUMNS]);
    run(command)
        .filter(|capture| capture.success())
        .map(|capture| parse_processes(&capture.text()))
        .ok_or_else(|| "The running processes couldn’t be read.".into())
}

/// Only these processes, the ones still running.
pub fn read_these(pids: &[u32]) -> Vec<Process> {
    if pids.is_empty() {
        return Vec::new();
    }
    let mut command = Command::new("/bin/ps");
    command.args(["-ww", "-o", COLUMNS, "-p", &joined(pids)]);
    // It fails when one of them ended, and still lists the rest.
    run(command).map_or_else(Vec::new, |capture| parse_processes(&capture.text()))
}

fn joined(pids: &[u32]) -> String {
    pids.iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(",")
}

/// More than any terminal starts.
const MAX_DESCENDANTS: usize = 4096;

/// These processes and everything under them, however deep, read from the
/// system without listing every process on the computer where it can.
pub fn with_descendants(roots: &[u32]) -> Vec<u32> {
    let mut found: Vec<u32> = roots.to_vec();
    let mut seen: HashSet<u32> = found.iter().copied().collect();
    let children = children_reader();
    let mut at = 0;
    while let Some(parent) = found.get(at).copied() {
        at += 1;
        for child in children(parent) {
            if found.len() >= MAX_DESCENDANTS {
                return found;
            }
            if seen.insert(child) {
                found.push(child);
            }
        }
    }
    found
}

/// What gives a process's children: the system itself on macOS, `/proc` on
/// Linux, and `ps` elsewhere.
fn children_reader() -> Box<dyn Fn(u32) -> Vec<u32>> {
    #[cfg(target_os = "macos")]
    {
        Box::new(children_of)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let parents = read_parents();
        Box::new(move |parent| {
            parents
                .iter()
                .filter(|(_, of)| *of == parent)
                .map(|(pid, _)| *pid)
                .collect()
        })
    }
}

#[cfg(target_os = "macos")]
fn children_of(parent: u32) -> Vec<u32> {
    let mut capacity = 64;
    loop {
        let mut buffer = vec![0 as libc::pid_t; capacity];
        let size = libc::c_int::try_from(buffer.len() * std::mem::size_of::<libc::pid_t>())
            .unwrap_or(libc::c_int::MAX);
        // SAFETY: the buffer holds as many bytes as `size` says.
        let count = unsafe {
            libc::proc_listchildpids(parent as libc::pid_t, buffer.as_mut_ptr().cast(), size)
        };
        let Ok(count) = usize::try_from(count) else {
            return Vec::new();
        };
        // A full buffer can have left some out.
        if count >= capacity && capacity < MAX_DESCENDANTS {
            capacity *= 4;
            continue;
        }
        buffer.truncate(count.min(capacity));
        return buffer
            .into_iter()
            .filter_map(|pid| u32::try_from(pid).ok().filter(|pid| *pid > 0))
            .collect();
    }
}

/// Every process and the one that started it.
#[cfg(not(target_os = "macos"))]
fn read_parents() -> Vec<(u32, u32)> {
    let from_proc: Vec<(u32, u32)> = std::fs::read_dir("/proc")
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let pid: u32 = entry.file_name().to_str()?.parse().ok()?;
            let stat = std::fs::read_to_string(entry.path().join("stat")).ok()?;
            Some((pid, parse_parent(&stat)?))
        })
        .collect();
    if !from_proc.is_empty() {
        return from_proc;
    }
    read_processes()
        .unwrap_or_default()
        .into_iter()
        .map(|one| (one.pid, one.parent))
        .collect()
}

/// The parent in `/proc/<pid>/stat`, after the name, which can hold spaces
/// and parentheses itself.
#[cfg(not(target_os = "macos"))]
fn parse_parent(stat: &str) -> Option<u32> {
    let (_, after) = stat.rsplit_once(')')?;
    after.split_whitespace().nth(1)?.parse().ok()
}

fn parse_processes(text: &str) -> Vec<Process> {
    text.lines().filter_map(parse_process).collect()
}

fn parse_process(line: &str) -> Option<Process> {
    let mut rest = line;
    let mut next = || {
        rest = rest.trim_start();
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        let (word, after) = rest.split_at(end);
        rest = after;
        word
    };
    let pid = next().parse().ok()?;
    let parent = next().parse().ok()?;
    let group = next().parse().ok()?;
    // -1 or 0 without a terminal.
    let foreground: i64 = next().parse().ok()?;
    let tty = next();
    let elapsed = parse_elapsed(next())?;
    Some(Process {
        pid,
        parent,
        group,
        foreground: u32::try_from(foreground).ok().filter(|group| *group > 0),
        tty: (!tty.starts_with('?') && tty != "-").then(|| tty.to_owned()),
        elapsed,
        command: rest.trim().to_owned(),
    })
}

/// Reads `[[days-]hours:]minutes:seconds`, in seconds.
fn parse_elapsed(text: &str) -> Option<u64> {
    let (days, clock) = match text.split_once('-') {
        Some((days, clock)) => (days.parse().ok()?, clock),
        None => (0, text),
    };
    let seconds = clock.split(':').try_fold(0u64, |total, part| {
        Some(total * 60 + part.parse::<u64>().ok()?)
    })?;
    Some(days * 24 * 60 * 60 + seconds)
}

/// The TCP ports something listens on. None without `lsof`.
pub fn read_listeners() -> Vec<Listener> {
    listeners(None)
}

/// The TCP ports only these processes listen on.
pub fn read_listeners_of(pids: &[u32]) -> Vec<Listener> {
    if pids.is_empty() {
        return Vec::new();
    }
    listeners(Some(&joined(pids)))
}

fn listeners(pids: Option<&str>) -> Vec<Listener> {
    // Where systems keep it first, since reading the person's `PATH` is slow.
    let Some(lsof) = ["/usr/sbin/lsof", "/usr/bin/lsof"]
        .map(PathBuf::from)
        .into_iter()
        .find(|path| path.is_file())
        .or_else(|| environment::get(false).resolve("lsof"))
    else {
        return Vec::new();
    };
    // On macOS it closes every descriptor it may have, which takes seconds
    // when the limit is high.
    let mut command = Command::new("/bin/sh");
    command
        .args(["-c", "ulimit -n 256 2>/dev/null; exec \"$0\" \"$@\""])
        .arg(lsof)
        .args(["-nPw", "-iTCP", "-sTCP:LISTEN", "-Fpn"]);
    if let Some(pids) = pids {
        // Both at once, not either.
        command.args(["-a", "-p", pids]);
    }
    // It exits with 1 when nothing listens.
    run(command).map_or_else(Vec::new, |capture| parse_listeners(&capture.text()))
}

fn parse_listeners(text: &str) -> Vec<Listener> {
    let mut pid = None;
    let mut listeners: Vec<Listener> = Vec::new();
    for line in text.lines() {
        if let Some(id) = line.strip_prefix('p') {
            pid = id.parse().ok();
        } else if let Some(name) = line.strip_prefix('n')
            && let Some(pid) = pid
            && let Some((address, port)) = name.rsplit_once(':')
            && let Ok(port) = port.parse()
        {
            let address = address.trim_matches(['[', ']']);
            let is_local = matches!(address, "*" | "0.0.0.0" | "::" | "::1" | "localhost")
                || address.starts_with("127.");
            let host = if is_local { "localhost" } else { address };
            // The same port over IPv4 and IPv6 is one server.
            match listeners
                .iter_mut()
                .find(|other| other.pid == pid && other.port == port)
            {
                Some(other) if is_local => other.host = host.into(),
                Some(_) => {}
                None => listeners.push(Listener {
                    pid,
                    port,
                    host: host.into(),
                }),
            }
        }
    }
    listeners
}

/// The program a process runs, when it can be read.
#[cfg(target_os = "macos")]
pub fn program(pid: u32) -> Option<String> {
    let mut buffer = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
    // SAFETY: the buffer is as long as it says.
    let length =
        unsafe { libc::proc_pidpath(pid as i32, buffer.as_mut_ptr().cast(), buffer.len() as u32) };
    let length = usize::try_from(length).ok().filter(|length| *length > 0)?;
    buffer.truncate(length);
    String::from_utf8(buffer).ok()
}

#[cfg(not(target_os = "macos"))]
pub fn program(pid: u32) -> Option<String> {
    let path = std::fs::read_link(format!("/proc/{pid}/exe")).ok()?;
    path.into_os_string().into_string().ok()
}

/// The folder a process works in now, when it can be read.
#[cfg(target_os = "macos")]
pub fn folder(pid: u32) -> Option<String> {
    let size = std::mem::size_of::<libc::proc_vnodepathinfo>() as i32;
    // SAFETY: all zeroes is a valid value of this plain C struct.
    let mut info: libc::proc_vnodepathinfo = unsafe { std::mem::zeroed() };
    // SAFETY: `info` is as large as `size` says.
    let read = unsafe {
        libc::proc_pidinfo(
            pid as i32,
            libc::PROC_PIDVNODEPATHINFO,
            0,
            (&raw mut info).cast(),
            size,
        )
    };
    if read < size {
        return None;
    }
    let path = info.pvi_cdir.vip_path.as_flattened();
    let bytes: Vec<u8> = path
        .iter()
        .take_while(|byte| **byte != 0)
        .map(|byte| *byte as u8)
        .collect();
    String::from_utf8(bytes)
        .ok()
        .filter(|path| !path.is_empty())
}

#[cfg(not(target_os = "macos"))]
pub fn folder(pid: u32) -> Option<String> {
    let path = std::fs::read_link(format!("/proc/{pid}/cwd")).ok()?;
    path.into_os_string().into_string().ok()
}

/// The words a process was started with, when they can be read. `ps` joins
/// them with spaces, which loses where each one ends.
#[cfg(target_os = "macos")]
pub fn arguments(pid: u32) -> Option<Vec<String>> {
    let mut size: libc::c_int = 0;
    let mut length = std::mem::size_of::<libc::c_int>();
    // SAFETY: asks for one number, in a place that holds one.
    let read = unsafe {
        libc::sysctl(
            [libc::CTL_KERN, libc::KERN_ARGMAX].as_mut_ptr(),
            2,
            (&raw mut size).cast(),
            &raw mut length,
            std::ptr::null_mut(),
            0,
        )
    };
    if read != 0 {
        return None;
    }
    let mut buffer = vec![0u8; usize::try_from(size).ok()?];
    let mut length = buffer.len();
    // SAFETY: the buffer is as long as `length` says.
    let read = unsafe {
        libc::sysctl(
            [libc::CTL_KERN, libc::KERN_PROCARGS2, pid as i32].as_mut_ptr(),
            3,
            buffer.as_mut_ptr().cast(),
            &raw mut length,
            std::ptr::null_mut(),
            0,
        )
    };
    if read != 0 {
        return None;
    }
    buffer.truncate(length);
    parse_arguments(&buffer)
}

/// Reads how many words there are, the program's path, some zeroes, and the
/// words. The environment comes after them and is left alone.
#[cfg(target_os = "macos")]
fn parse_arguments(buffer: &[u8]) -> Option<Vec<String>> {
    let (count, rest) = buffer.split_at_checked(4)?;
    let count = usize::try_from(i32::from_ne_bytes(count.try_into().ok()?)).ok()?;
    let after = rest.iter().position(|byte| *byte == 0)?;
    let rest = &rest[after..];
    let start = rest.iter().position(|byte| *byte != 0)?;
    let words: Vec<String> = rest[start..]
        .split(|byte| *byte == 0)
        .take(count)
        .map(|word| String::from_utf8(word.to_vec()).ok())
        .collect::<Option<_>>()?;
    (words.len() == count && count > 0).then_some(words)
}

#[cfg(not(target_os = "macos"))]
pub fn arguments(pid: u32) -> Option<Vec<String>> {
    let read = std::fs::read(format!("/proc/{pid}/cmdline")).ok()?;
    let words = read.strip_suffix(&[0])?;
    words
        .split(|byte| *byte == 0)
        .map(|word| String::from_utf8(word.to_vec()).ok())
        .collect()
}

/// Asks processes to end, and forces the ones that don't once `patience` is
/// over. Returns whether all of them are gone.
pub fn end(pids: &[u32], patience: Duration) -> bool {
    let signal = |pid: u32, signal: i32| {
        // SAFETY: the caller just found these processes. Never 0 or 1, which
        // would reach further than one process.
        pid > 1 && unsafe { libc::kill(pid as i32, signal) } == 0
    };
    // One that belongs to someone else is there and can't be signaled.
    let is_there = |pid: u32| {
        signal(pid, 0) || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    };
    let wait = |patience: Duration| {
        let started = Instant::now();
        while pids.iter().any(|pid| is_there(*pid)) {
            if started.elapsed() >= patience {
                return false;
            }
            thread::sleep(Duration::from_millis(25));
        }
        true
    };
    for pid in pids {
        signal(*pid, libc::SIGTERM);
        // A stopped one has to go on to notice.
        signal(*pid, libc::SIGCONT);
    }
    if wait(patience) {
        return true;
    }
    for pid in pids {
        signal(*pid, libc::SIGKILL);
    }
    wait(FORCED)
}

/// Ends what an rcode that was killed left running, by something only its
/// command has. Nothing that runs now may have it.
pub fn end_leftovers(marker: &str) {
    let Ok(processes) = read_processes() else {
        return;
    };
    let left: Vec<u32> = processes
        .iter()
        .filter(|process| process.command.contains(marker) && process.pid != std::process::id())
        .map(|process| process.pid)
        .collect();
    if !left.is_empty() {
        end(&left, Duration::from_secs(2));
    }
}

/// Whether a process is still in the terminal that `shell` started.
fn is_in(pid: u32, shell: u32) -> bool {
    // SAFETY: reads the session of a process, which may be gone.
    unsafe { libc::getsid(pid as i32) == shell as i32 }
}

/// Whether anything of the terminal that `shell` started is still there after
/// a moment. `login` only leaves once its shell has.
pub fn is_open(shell: u32, patience: Duration) -> bool {
    let started = Instant::now();
    while is_in(shell, shell) {
        if started.elapsed() >= patience {
            return true;
        }
        thread::sleep(Duration::from_millis(25));
    }
    false
}

/// Ends shells the way closing a terminal window does, and forces what
/// ignores it once `patience` is over. What left the terminal on purpose,
/// like `setsid`, goes on.
pub fn hang_up(shells: &[u32], patience: Duration) {
    let shells: Vec<u32> = shells.iter().copied().filter(|pid| *pid > 1).collect();
    if shells.is_empty() {
        return;
    }
    let mut members: Vec<(u32, u32, u32)> = Vec::new();
    for process in read_processes().unwrap_or_default() {
        if let Some(shell) = shells.iter().find(|shell| is_in(process.pid, **shell)) {
            members.push((process.pid, process.group, *shell));
        }
    }
    let groups: HashSet<u32> = members
        .iter()
        .map(|(_, group, _)| *group)
        .chain(shells.iter().copied())
        .filter(|group| *group > 1)
        .collect();
    for group in groups {
        // SAFETY: these groups were just seen in those terminals. A
        // stopped job has to go on to notice.
        unsafe {
            libc::kill(-(group as i32), libc::SIGHUP);
            libc::kill(-(group as i32), libc::SIGCONT);
        }
    }
    let started = Instant::now();
    while members.iter().any(|(pid, _, shell)| is_in(*pid, *shell)) {
        if started.elapsed() < patience {
            thread::sleep(Duration::from_millis(25));
            continue;
        }
        for (pid, _, shell) in &members {
            if is_in(*pid, *shell) {
                // SAFETY: it's still in that terminal.
                unsafe { libc::kill(*pid as i32, libc::SIGKILL) };
            }
        }
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn processes_keep_their_whole_command() {
        let text = "  501     1   501    -1 ??       02-03:04:05 /Applications/My App.app/Contents/MacOS/My App --flag\n 6443  6435  6443  8496 ttys001     05:09 -/bin/zsh\nnot a process\n";
        let found = parse_processes(text);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].tty, None);
        assert_eq!(found[0].foreground, None);
        assert_eq!(found[0].elapsed, 2 * 86400 + 3 * 3600 + 4 * 60 + 5);
        assert_eq!(
            found[0].command,
            "/Applications/My App.app/Contents/MacOS/My App --flag"
        );
        assert_eq!(found[1].tty.as_deref(), Some("ttys001"));
        assert_eq!(found[1].foreground, Some(8496));
        assert_eq!(found[1].elapsed, 309);
    }

    #[test]
    fn a_port_over_both_protocols_is_one_listener() {
        let text =
            "p10\nf3\nn127.0.0.1:5173\nf4\nn[::1]:5173\nf5\nn192.168.1.4:8080\np11\nf3\nn*:3000\n";
        let found: Vec<_> = parse_listeners(text)
            .into_iter()
            .map(|one| (one.pid, one.host, one.port))
            .collect();
        assert_eq!(
            found,
            [
                (10, "localhost".into(), 5173),
                (10, "192.168.1.4".into(), 8080),
                (11, "localhost".into(), 3000)
            ]
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn words_end_before_the_environment() {
        let mut buffer = 3i32.to_ne_bytes().to_vec();
        buffer.extend(b"/bin/x\0\0\0x\0two words\0\0SECRET=1\0");
        let words = parse_arguments(&buffer).unwrap();
        assert_eq!(words, ["x", "two words", ""]);
        assert_eq!(parse_arguments(&buffer[..2]), None);
    }

    #[test]
    fn what_ignores_being_asked_is_forced_to_end() {
        let mut polite = Command::new("/bin/sleep").arg("60").spawn().unwrap();
        let mut stubborn = Command::new("/bin/sh")
            .args(["-c", "trap '' TERM; while :; do sleep 0.05; done", "a b"])
            .spawn()
            .unwrap();
        thread::sleep(Duration::from_millis(200));
        let pids = [polite.id(), stubborn.id()];
        assert_eq!(arguments(pids[1]).unwrap()[3], "a b");
        // Their parent has to notice, or they stay listed.
        let waits = thread::spawn(move || (polite.wait().unwrap(), stubborn.wait().unwrap()));
        assert!(end(&pids, Duration::from_millis(300)));
        use std::os::unix::process::ExitStatusExt;
        let (polite, stubborn) = waits.join().unwrap();
        assert_eq!(polite.signal(), Some(libc::SIGTERM));
        assert_eq!(stubborn.signal(), Some(libc::SIGKILL));
        assert!(end(&[], Duration::ZERO));
    }

    #[test]
    fn this_process_can_be_read() {
        let pid = std::process::id();
        let here = std::env::current_dir().unwrap().canonicalize().unwrap();
        assert_eq!(folder(pid), Some(here.to_str().unwrap().to_owned()));
        assert!(program(pid).unwrap().starts_with('/'));
        assert!(read_processes().unwrap().iter().any(|one| one.pid == pid));
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        if std::path::Path::new("/usr/sbin/lsof").is_file() {
            let found = read_listeners();
            assert!(found.iter().any(|one| one.pid == pid && one.port == port));
            let only = read_listeners_of(&[pid]);
            assert!(only.iter().all(|one| one.pid == pid));
            assert!(only.iter().any(|one| one.port == port));
        }
    }

    #[test]
    fn what_a_process_started_is_found_however_deep() {
        // A shell that starts a shell that waits on a sleep.
        let mut child = Command::new("/bin/sh")
            .args(["-c", "/bin/sh -c 'sleep 30; true' & wait"])
            .spawn()
            .unwrap();
        let root = child.id();
        let deadline = Instant::now() + Duration::from_secs(5);
        let found = loop {
            let found = with_descendants(&[root]);
            if found.len() >= 3 || Instant::now() > deadline {
                break found;
            }
            thread::sleep(Duration::from_millis(20));
        };
        let read = read_these(&found);
        let _ = child.kill();
        end(&found, Duration::from_millis(200));
        let _ = child.wait();

        assert_eq!(found[0], root);
        assert!(found.len() >= 3, "{found:?}");
        assert!(read.iter().any(|one| one.command.contains("sleep 30")));
        assert!(read.iter().all(|one| found.contains(&one.pid)));
        assert!(read_these(&[]).is_empty());
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn the_parent_follows_a_name_with_parentheses() {
        assert_eq!(parse_parent("12 (my (odd) name) S 7 12 12 0"), Some(7));
        assert_eq!(parse_parent("garbage"), None);
    }
}
