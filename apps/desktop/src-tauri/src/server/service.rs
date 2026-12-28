//! Starts the server when the person signs in, with what each system has for
//! that: a LaunchAgent on macOS, a systemd user unit on Linux.
use super::place;
use crate::app::Paths;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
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
    } else {
        None
    }
}

/// Whether this system can start it on its own.
#[cfg(feature = "desktop")]
pub fn is_supported() -> bool {
    cfg!(any(target_os = "macos", target_os = "linux"))
}

pub fn is_installed(home: &Path, data: &Path) -> bool {
    file(home, data).is_some_and(|file| file.is_file())
}

/// Writes the service without starting it. It's used from the next sign-in.
pub fn write(paths: &Paths) -> Result<PathBuf, String> {
    let file =
        file(&paths.home, &paths.data).ok_or("rcode can't start on its own on this system yet.")?;
    let program = place::program().ok_or("rcode can't find its own program.")?;
    let arguments = [
        program.to_string_lossy().into_owned(),
        "serve".into(),
        "--data".into(),
        paths.data.to_string_lossy().into_owned(),
        "--resources".into(),
        paths.resources.to_string_lossy().into_owned(),
    ];
    let log = paths.data.join("server.log");
    let content = if cfg!(target_os = "macos") {
        launch_agent(&name(&paths.data), &arguments, &log)
    } else {
        systemd_unit(&arguments)
    };
    let folder = file.parent().ok_or("There is no folder for it.")?;
    fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    fs::write(&file, content).map_err(|error| error.to_string())?;
    // launchd starts every agent it finds there, systemd only enabled ones.
    if cfg!(target_os = "linux") {
        let unit = format!("{}.service", name(&paths.data));
        let enabled = run("systemctl", &["--user", "daemon-reload"])
            .and_then(|()| run("systemctl", &["--user", "enable", &unit]));
        if enabled.is_err() {
            let _ = fs::remove_file(&file);
        }
        enabled?;
    }
    Ok(file)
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
        let unit = format!("{}.service", name(&paths.data));
        run("systemctl", &["--user", "start", &unit])
    }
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

fn domain() -> String {
    #[cfg(unix)]
    // SAFETY: it only reads this process's user.
    let user = unsafe { libc::getuid() };
    #[cfg(not(unix))]
    let user = 0;
    format!("gui/{user}")
}

fn run(program: &str, arguments: &[&str]) -> Result<(), String> {
    let output = Command::new(program)
        .args(arguments)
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
fn launch_agent(name: &str, arguments: &[String], log: &Path) -> String {
    let arguments: String = arguments
        .iter()
        .map(|argument| format!("    <string>{}</string>\n", escape_xml(argument)))
        .collect();
    let log = escape_xml(&log.to_string_lossy());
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_with_special_characters_stay_one_argument() {
        let arguments = ["/a b/rcode".to_owned(), "/R&D/100%/$x".to_owned()];
        let agent = launch_agent("n", &arguments, Path::new("/log"));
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
}
