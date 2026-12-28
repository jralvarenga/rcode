//! Starts the server when the person signs in, with what each system has for
//! that: a LaunchAgent on macOS, a systemd user unit on Linux and a scheduled
//! task on Windows. Each works as T3 Code's does.
use super::place;
use crate::app::Paths;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

/// Different for each set of data, so a test build has one of its own.
fn name(data: &Path) -> String {
    let folder = data
        .file_name()
        .map_or("rcode".into(), std::ffi::OsStr::to_string_lossy);
    let safe: String = folder
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-') {
                ch
            } else {
                '-'
            }
        })
        .collect();
    format!("{safe}.server")
}

fn file(home: &Path, data: &Path) -> Option<PathBuf> {
    let name = name(data);
    if cfg!(target_os = "macos") {
        Some(home.join(format!("Library/LaunchAgents/{name}.plist")))
    } else if cfg!(target_os = "linux") {
        Some(home.join(format!(".config/systemd/user/{name}.service")))
    } else if cfg!(windows) {
        // Task Scheduler keeps its own, and this one says that it was made.
        Some(data.join("server-task.xml"))
    } else {
        None
    }
}

/// Whether this system can start it on its own.
#[cfg(feature = "desktop")]
pub fn is_supported() -> bool {
    cfg!(any(target_os = "macos", target_os = "linux", windows))
}

pub fn is_installed(home: &Path, data: &Path) -> bool {
    file(home, data).is_some_and(|file| file.is_file())
}

/// Writes the service without starting it. It's used from the next sign-in.
/// On Windows it's also started within a minute, when nothing else has the
/// chats by then.
pub fn write(paths: &Paths) -> Result<PathBuf, String> {
    let file =
        file(&paths.home, &paths.data).ok_or("rcode can't start on its own on this system yet.")?;
    let mut arguments: Vec<String> = place::serve_command(paths)?
        .iter()
        .map(|argument| argument.to_string_lossy().into_owned())
        .collect();
    let name = name(&paths.data);
    let log = place::log_file(&paths.data).to_string_lossy().into_owned();
    let content = if cfg!(target_os = "macos") {
        launch_agent(&name, &arguments, &log).into_bytes()
    } else if cfg!(windows) {
        arguments.extend(["--log".into(), log]);
        // The app has no console to hide.
        let has_console = cfg!(any(not(feature = "desktop"), debug_assertions));
        let host = has_console.then(|| system_program("conhost.exe"));
        utf16(&task(&user(), host.as_deref(), &arguments))
    } else {
        systemd_unit(&arguments).into_bytes()
    };
    let folder = file.parent().ok_or("There is no folder for it.")?;
    fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    fs::write(&file, content).map_err(|error| error.to_string())?;
    // launchd starts every agent it finds there. The others have to be told.
    let known = if cfg!(target_os = "linux") {
        let unit = format!("{name}.service");
        run("systemctl", &["--user", "daemon-reload"])
            .and_then(|()| run("systemctl", &["--user", "enable", &unit]))
    } else if cfg!(windows) {
        schtasks(&[
            "/Create",
            "/XML",
            &file.to_string_lossy(),
            "/TN",
            &task_name(&paths.data),
            "/F",
        ])
    } else {
        Ok(())
    };
    if known.is_err() {
        let _ = fs::remove_file(&file);
    }
    known.map(|()| file)
}

/// Starts the server now and at each sign-in.
pub fn install(paths: &Paths) -> Result<(), String> {
    if place::find(&paths.data).is_some() {
        return Err("rcode is running already. Stop it first, with `rcode stop`.".into());
    }
    let file = write(paths)?;
    if cfg!(target_os = "macos") {
        let domain = domain();
        // It fails when there was none, which is fine.
        let _ = run(
            "launchctl",
            &["bootout", &format!("{domain}/{}", name(&paths.data))],
        );
        run(
            "launchctl",
            &["bootstrap", &domain, &file.to_string_lossy()],
        )
    } else {
        start(&paths.home, &paths.data)
    }
}

/// Starts a service that is installed, and isn't running.
pub fn start(home: &Path, data: &Path) -> Result<(), String> {
    let name = name(data);
    if cfg!(target_os = "macos") {
        let service = format!("{}/{name}", domain());
        // One chosen in Settings is only known from the next sign-in on.
        if run("launchctl", &["print", &service]).is_ok() {
            return run("launchctl", &["kickstart", &service]);
        }
        let file = file(home, data).ok_or("There is no service.")?;
        run(
            "launchctl",
            &["bootstrap", &domain(), &file.to_string_lossy()],
        )
    } else if cfg!(windows) {
        let task = task_name(data);
        resume(home, data)?;
        // A run that is still ending makes Windows leave this one out without
        // a word. The task tries again by itself after that.
        for _ in 0..5 {
            schtasks(&["/Run", "/TN", &task])?;
            for _ in 0..6 {
                std::thread::sleep(Duration::from_millis(500));
                if place::find(data).is_some() {
                    return Ok(());
                }
            }
        }
        Ok(())
    } else {
        run(
            "systemctl",
            &["--user", "start", &format!("{name}.service")],
        )
    }
}

/// Has a service that `pause` turned off start on its own again.
pub fn resume(home: &Path, data: &Path) -> Result<(), String> {
    if !cfg!(windows) || !is_installed(home, data) {
        return Ok(());
    }
    schtasks(&["/Change", "/TN", &task_name(data), "/ENABLE"])
}

/// Keeps a server that is stopped from coming back by itself. Only Windows
/// needs it, whose task looks every minute whether the server is there.
/// Returns whether the service is off until it's started again.
pub fn pause(home: &Path, data: &Path) -> Result<bool, String> {
    if !cfg!(windows) || !is_installed(home, data) {
        return Ok(false);
    }
    let task = task_name(data);
    let paused = schtasks(&["/Change", "/TN", &task, "/DISABLE"]);
    // One deleted in Task Scheduler can't start the server either.
    if paused.is_err() && schtasks(&["/Query", "/TN", &task]).is_err() {
        return Ok(false);
    }
    paused.map(|()| true)
}

/// Has the server go on after the person signs out, and start with the
/// computer. Only Linux can, and there it's what a server without a screen
/// needs. The error says what to run instead.
pub fn linger() -> Result<(), String> {
    if !cfg!(target_os = "linux") || is_lingering() {
        return Ok(());
    }
    // Most systems let a person do it for themselves.
    let _ = run("loginctl", &["enable-linger", "--no-ask-password"]);
    if is_lingering() {
        return Ok(());
    }
    Err(
        "It ends when you sign out. To keep it running, also run `sudo loginctl enable-linger \"$(id -un)\"`."
            .into(),
    )
}

fn is_lingering() -> bool {
    let user = user_id().to_string();
    Command::new("loginctl")
        .args(["show-user", &user, "--property=Linger", "--value"])
        .output()
        .is_ok_and(|output| output.stdout.trim_ascii() == b"yes")
}

/// Whether it's installed, and what is in its way.
pub fn describe(home: &Path, data: &Path) -> String {
    if !is_installed(home, data) {
        return "rcode doesn't start on its own. `rcode service install` changes that.".into();
    }
    let mut lines = vec!["rcode starts on its own when you sign in.".to_owned()];
    if cfg!(target_os = "linux") {
        lines.push(if is_lingering() {
            "It also starts with the computer, and goes on after you sign out.".into()
        } else {
            "It ends when you sign out. `sudo loginctl enable-linger \"$(id -un)\"` keeps it running.".into()
        });
    }
    let log = if cfg!(target_os = "linux") {
        format!("journalctl --user -u {}", name(data))
    } else {
        place::log_file(data).display().to_string()
    };
    lines.push(format!("Log: {log}"));
    lines.join("\n")
}

/// Doesn't start it anymore. One that runs goes on until it's stopped, unless
/// the system ends it along with its service.
pub fn uninstall_for(home: &Path, data: &Path) -> Result<(), String> {
    let Some(file) = file(home, data).filter(|file| file.is_file()) else {
        return Ok(());
    };
    if cfg!(target_os = "linux") {
        let unit = format!("{}.service", name(data));
        let _ = run("systemctl", &["--user", "disable", &unit]);
    } else if cfg!(windows) {
        let task = task_name(data);
        let deleted = schtasks(&["/Delete", "/TN", &task, "/F"]);
        // It can be gone already, and one that stays would start the server.
        if deleted.is_err() && schtasks(&["/Query", "/TN", &task]).is_ok() {
            return deleted;
        }
    }
    fs::remove_file(file).map_err(|error| error.to_string())
}

pub fn uninstall(data: Option<PathBuf>) -> Result<(), String> {
    // It works without the engine, as after a move of the app.
    let paths = place::paths(data, Some(PathBuf::from("/")))?;
    if !is_installed(&paths.home, &paths.data) {
        return Err("rcode doesn't start on its own.".into());
    }
    uninstall_for(&paths.home, &paths.data)
}

/// This user's number, which only Unix has.
fn user_id() -> u32 {
    #[cfg(unix)]
    // SAFETY: it only reads this process's user.
    let user = unsafe { libc::getuid() };
    #[cfg(not(unix))]
    let user = 0;
    user
}

fn domain() -> String {
    format!("gui/{}", user_id())
}

/// The account whose sign-in starts the task, as `DOMAIN\user`.
fn user() -> String {
    let read = |name| std::env::var(name).unwrap_or_default();
    format!("{}\\{}", read("USERDOMAIN"), read("USERNAME"))
}

/// Its own for each user, since they share the computer's list of tasks.
fn task_name(data: &Path) -> String {
    let user: String = user()
        .chars()
        .map(|ch| if ch.is_alphanumeric() { ch } else { '-' })
        .collect();
    format!("{}-{user}", name(data))
}

/// One of Windows' own, never one of the same name in another folder.
fn system_program(name: &str) -> String {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
    format!("{root}\\System32\\{name}")
}

fn schtasks(arguments: &[&str]) -> Result<(), String> {
    run(&system_program("schtasks.exe"), arguments)
}

fn run(program: &str, arguments: &[&str]) -> Result<(), String> {
    let mut command = Command::new(program);
    command.args(arguments);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(place::NO_WINDOW);
    }
    let output = command
        .output()
        .map_err(|error| format!("{program} couldn't start: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    let reason = String::from_utf8_lossy(&output.stderr);
    Err(format!("{program} failed. {}", reason.trim()))
}

fn escape_xml(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// It starts again only after a crash, so `rcode stop` means it.
fn launch_agent(name: &str, arguments: &[String], log: &str) -> String {
    let arguments: String = arguments
        .iter()
        .map(|argument| format!("    <string>{}</string>\n", escape_xml(argument)))
        .collect();
    let log = escape_xml(log);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{name}</string>
  <key>ProgramArguments</key>
  <array>
{arguments}  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>{log}</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
</dict>
</plist>
"#
    )
}

/// systemd reads `%` and `$` in a command itself.
fn escape_unit(text: &str) -> String {
    let text = text
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('%', "%%")
        .replace('$', "$$");
    format!("\"{text}\"")
}

fn systemd_unit(arguments: &[String]) -> String {
    let command: Vec<String> = arguments.iter().map(|one| escape_unit(one)).collect();
    format!(
        "[Unit]\n\
         Description=rcode server\n\
         \n\
         [Service]\n\
         ExecStart={}\n\
         Restart=on-failure\n\
         RestartSec=30\n\
         KillMode=mixed\n\
         TimeoutStopSec=20\n\
         \n\
         [Install]\n\
         WantedBy=default.target\n",
        command.join(" ")
    )
}

/// A path can't have quotes on Windows, and only a backslash before the closing
/// one would escape it.
fn quote(argument: &str) -> String {
    let end = argument.len() - argument.trim_end_matches('\\').len();
    format!("\"{argument}{}\"", "\\".repeat(end))
}

/// A task for Windows' Task Scheduler. It looks every minute whether the server
/// is there, since Windows doesn't start one again that ended with an error.
/// `host` is a console without a window, for a program that wants one.
fn task(user: &str, host: Option<&str>, arguments: &[String]) -> String {
    let (program, arguments) = match host {
        Some(host) => (host, [&["--headless".to_owned()], arguments].concat()),
        None => (arguments[0].as_str(), arguments[1..].to_vec()),
    };
    let line: Vec<String> = arguments
        .iter()
        .map(|one| {
            if one == "--headless" {
                one.clone()
            } else {
                quote(one)
            }
        })
        .collect();
    let user = escape_xml(user);
    let program = escape_xml(program);
    let line = escape_xml(&line.join(" "));
    // Priority 5 is normal, and tasks run below it unless told otherwise.
    format!(
        r#"<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>rcode server</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <UserId>{user}</UserId>
    </LogonTrigger>
    <TimeTrigger>
      <StartBoundary>2000-01-01T00:00:00</StartBoundary>
      <Repetition>
        <Interval>PT1M</Interval>
      </Repetition>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>{user}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>5</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>{program}</Command>
      <Arguments>{line}</Arguments>
    </Exec>
  </Actions>
</Task>
"#
    )
}

/// How Task Scheduler reads files: UTF-16, with a mark that says so.
fn utf16(text: &str) -> Vec<u8> {
    let mark = std::iter::once(0xFEFF);
    mark.chain(text.encode_utf16())
        .flat_map(u16::to_le_bytes)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_with_special_characters_stay_one_argument() {
        let arguments = ["/a b/rcode".to_owned(), "/R&D/100%/$x".to_owned()];
        let agent = launch_agent("n", &arguments, "/log");
        assert!(agent.contains("<string>/a b/rcode</string>"));
        assert!(agent.contains("<string>/R&amp;D/100%/$x</string>"));
        let unit = systemd_unit(&arguments);
        assert!(unit.contains("ExecStart=\"/a b/rcode\" \"/R&D/100%%/$$x\"\n"));
    }

    #[test]
    fn other_data_has_a_service_of_its_own() {
        let one = name(Path::new("/data/com.jralvarenga.rcode"));
        assert_eq!(one, "com.jralvarenga.rcode.server");
        assert_ne!(one, name(Path::new("/data/com.jralvarenga.rcode.test")));
    }

    #[test]
    fn the_windows_task_hides_a_console_and_quotes_its_paths() {
        let arguments = [
            r"C:\R&D\rcode.exe".to_owned(),
            "serve".into(),
            r"D:\my data\".into(),
        ];
        let app = task(r"PC\me", None, &arguments);
        assert!(app.contains(r"<Command>C:\R&amp;D\rcode.exe</Command>"));
        assert!(app.contains(r#"<Arguments>"serve" "D:\my data\\"</Arguments>"#));
        assert!(app.contains(r"<UserId>PC\me</UserId>"));
        let console = task(r"PC\me", Some(r"C:\conhost.exe"), &arguments);
        assert!(console.contains(r"<Command>C:\conhost.exe</Command>"));
        let line = r#"<Arguments>--headless "C:\R&amp;D\rcode.exe" "serve""#;
        assert!(console.contains(line), "{console}");
        assert_eq!(utf16("<T")[..4], [0xFF, 0xFE, b'<', 0]);
    }
}
