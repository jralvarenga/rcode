//! iOS simulators, Android emulators and physical Android devices (FR-PR-3, FR-OR-6).
pub mod control;
pub mod hub;
mod input;
pub mod physical;
pub mod stream;
mod tree;

use crate::cli::{environment, process};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{LazyLock, Mutex, atomic::AtomicBool},
    time::Duration,
};
use tauri::{AppHandle, ipc::Response};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Ios,
    Android,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Stopped,
    Starting,
    Running,
    Unauthorized,
    Offline,
}

#[derive(Serialize)]
pub struct Device {
    id: String,
    name: String,
    runtime: Option<String>,
    status: Status,
    physical: bool,
}

static ANDROID_STARTS: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);

fn run(command: Command) -> Result<process::Capture, String> {
    run_with_stdout_limit(command, 8 * 1024 * 1024)
}

fn run_with_stdout_limit(command: Command, limit: usize) -> Result<process::Capture, String> {
    let program = command.get_program().to_string_lossy().into_owned();
    let result = process::run_with_stdout_limit(
        command,
        Duration::from_secs(10),
        &AtomicBool::new(false),
        None,
        limit,
        |_, _, _| false,
    )
    .ok_or_else(|| format!("Couldn’t start {program}."))?;
    if result.success() {
        return Ok(result);
    }
    let detail = result.combined();
    let detail = detail.trim();
    Err(if result.status.is_none() {
        format!("{program} didn’t respond in time.")
    } else if detail.is_empty() {
        format!("{program} exited with an error.")
    } else {
        detail.to_owned()
    })
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| e.to_string())?
}

fn xcode(env: &environment::Environment) -> Result<Command, String> {
    if !cfg!(target_os = "macos") {
        return Err("iOS Simulator requires Xcode on macOS.".into());
    }
    Ok(env.command(Path::new("/usr/bin/xcrun")))
}

fn android_command(
    env: &environment::Environment,
    tool: &str,
    directory: &str,
) -> Result<Command, String> {
    let executable = if cfg!(windows) {
        format!("{tool}.exe")
    } else {
        tool.to_owned()
    };
    let sdk_fallback = if cfg!(target_os = "macos") {
        "Library/Android/sdk"
    } else if cfg!(windows) {
        "AppData/Local/Android/Sdk"
    } else {
        "Android/Sdk"
    };
    let path = env.resolve(&executable).or_else(|| {
        [
            env.data_home("ANDROID_HOME", sdk_fallback),
            env.data_home("ANDROID_SDK_ROOT", sdk_fallback),
        ]
        .into_iter()
        .map(|sdk| sdk.join(directory).join(&executable))
        .find(|path| environment::executable(path))
    });
    path.map(|path| env.command(&path))
        .ok_or_else(|| format!("Install {tool} through Android Studio’s SDK Manager."))
}

fn adb(env: &environment::Environment) -> Result<Command, String> {
    android_command(env, "adb", "platform-tools")
}

fn emulator(env: &environment::Environment) -> Result<Command, String> {
    android_command(env, "emulator", "emulator")
}

#[derive(Deserialize)]
struct Simulators {
    devices: BTreeMap<String, Vec<Simulator>>,
}

#[derive(Deserialize)]
struct Simulator {
    udid: String,
    name: String,
    state: String,
}

fn ios_devices(env: &environment::Environment) -> Result<Vec<Device>, String> {
    let mut command = xcode(env)?;
    command.args(["simctl", "list", "devices", "available", "--json"]);
    let simulators: Simulators =
        serde_json::from_slice(&run(command)?.stdout).map_err(|e| e.to_string())?;
    Ok(simulators
        .devices
        .into_iter()
        .filter_map(|(runtime, devices)| {
            let version = runtime.strip_prefix("com.apple.CoreSimulator.SimRuntime.iOS-")?;
            let runtime = format!("iOS {}", version.replace('-', "."));
            Some(devices.into_iter().map(move |device| Device {
                id: device.udid,
                name: device.name,
                runtime: Some(runtime.clone()),
                physical: false,
                status: match device.state.as_str() {
                    "Booted" => Status::Running,
                    "Booting" => Status::Starting,
                    _ => Status::Stopped,
                },
            }))
        })
        .flatten()
        .collect())
}

fn emulator_serial(serial: &str) -> bool {
    serial
        .strip_prefix("emulator-")
        .is_some_and(|port| port.parse::<u16>().is_ok())
}

fn avd_name(env: &environment::Environment, serial: &str) -> Result<String, String> {
    let mut command = adb(env)?;
    command.args(["-s", serial, "emu", "avd", "name"]);
    let output = run(command)?.text();
    if let Some(name) = output
        .lines()
        .next()
        .filter(|_| output.lines().last() == Some("OK"))
    {
        return Ok(name.to_owned());
    }
    Err("The Android emulator did not report its virtual device name.".into())
}

fn running_avds(env: &environment::Environment) -> Result<HashMap<String, String>, String> {
    let inventory = physical::inventory(env)?;
    Ok(avds_from_inventory(env, &inventory))
}

fn avds_from_inventory(env: &environment::Environment, inventory: &str) -> HashMap<String, String> {
    physical::transports(inventory)
        .filter(|device| emulator_serial(device.serial) && device.state == "device")
        .filter_map(|device| Some((avd_name(env, device.serial).ok()?, device.serial.to_owned())))
        .collect()
}

fn android_devices(env: &environment::Environment) -> Result<Vec<Device>, String> {
    let inventory = physical::inventory(env);
    let avds = android_avds(env, inventory.as_deref().unwrap_or_default());
    match (inventory, avds) {
        (Ok(inventory), avds) => Ok(avds
            .unwrap_or_default()
            .into_iter()
            .chain(physical::devices(env, &inventory))
            .collect()),
        (Err(_), Ok(avds)) if !avds.is_empty() => Ok(avds),
        (Err(error), _) => Err(error),
    }
}

fn android_avds(env: &environment::Environment, inventory: &str) -> Result<Vec<Device>, String> {
    let mut command = emulator(env)?;
    command.arg("-list-avds");
    let output = run(command)?.text();
    let running = avds_from_inventory(env, inventory);
    let starts = ANDROID_STARTS.lock().unwrap();
    Ok(output
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(|name| Device {
            id: name.to_owned(),
            name: name.replace('_', " "),
            runtime: None,
            physical: false,
            status: if running.contains_key(name) {
                Status::Running
            } else if starts.contains(name) {
                Status::Starting
            } else {
                Status::Stopped
            },
        })
        .collect())
}

fn valid_simulator(id: &str) -> Result<(), String> {
    let is_valid = id.len() == 36
        && id.bytes().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        });
    if is_valid {
        return Ok(());
    }
    Err("Invalid iOS simulator identifier.".into())
}

fn sim_command(
    env: &environment::Environment,
    operation: &str,
    id: &str,
) -> Result<Command, String> {
    let mut command = xcode(env)?;
    valid_simulator(id)?;
    command.args(["simctl", operation, id]);
    Ok(command)
}

fn open_simulator(env: &environment::Environment, id: &str) -> Result<(), String> {
    let mut find = xcode(env)?;
    find.args(["--find", "simctl"]);
    let output = run(find)?.text();
    let developer = Path::new(output.trim())
        .ancestors()
        .find(|path| path.file_name().is_some_and(|name| name == "Developer"))
        .ok_or("Select a full Xcode installation to open the simulator.")?;
    let hub = developer
        .with_file_name("Applications")
        .join("DeviceHub.app");
    let mut command = env.command(Path::new("/usr/bin/open"));
    if hub.is_dir() {
        command.args(["-a"]).arg(hub);
    } else {
        command
            .arg("-a")
            .arg(developer.join("Applications/Simulator.app"))
            .args(["--args", "-CurrentDeviceUDID", id]);
    }
    run(command).map(|_| ())
}

fn start_android(
    env: &environment::Environment,
    id: String,
    show_window: bool,
) -> Result<(), String> {
    if physical::serial(&id).is_some() {
        return Err("Physical Android devices are started on the device itself.".into());
    }
    let mut command = emulator(env)?;
    let inventory = physical::inventory(env).unwrap_or_default();
    let devices = android_avds(env, &inventory)?;
    let device = devices
        .iter()
        .find(|device| device.id == id)
        .ok_or("This Android virtual device no longer exists.")?;
    if !matches!(device.status, Status::Stopped) {
        return Ok(());
    }
    let mut active = ANDROID_STARTS.lock().unwrap();
    if active.contains(&id) {
        return Ok(());
    }
    if !show_window {
        command.arg("-no-window");
        // Without a window it would draw with the processor, too slow to stream.
        if cfg!(any(target_os = "macos", windows)) {
            command.args(["-gpu", "host"]);
        }
    }
    let log = tempfile::tempfile().map_err(|e| e.to_string())?;
    command
        .args(["-avd", &id])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(log.try_clone().map_err(|e| e.to_string())?);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    active.insert(id.clone());
    drop(active);

    // Report immediate configuration failures and reap longer-lived emulators.
    std::thread::sleep(Duration::from_millis(450));
    if let Ok(Some(status)) = child.try_wait() {
        forget_android_start(&id);
        if !status.success() {
            use std::io::{Read, Seek};
            let mut log = log;
            let _ = log.rewind();
            let mut error = String::new();
            let _ = log.take(4096).read_to_string(&mut error);
            return Err(if error.trim().is_empty() {
                format!("The Android emulator exited with {status}.")
            } else {
                error.trim().to_owned()
            });
        }
    } else {
        std::thread::spawn(move || {
            let _ = child.wait();
            forget_android_start(&id);
        });
    }
    Ok(())
}

fn forget_android_start(id: &str) {
    ANDROID_STARTS.lock().unwrap().remove(id);
}

fn android_target_serial(env: &environment::Environment, id: &str) -> Result<String, String> {
    if let Some(serial) = physical::serial(id) {
        return physical::ready_serial(env, serial);
    }
    running_avds(env)?
        .remove(id)
        .ok_or_else(|| "This Android emulator is not ready.".into())
}

fn android_target(env: &environment::Environment, id: &str) -> Result<Command, String> {
    let serial = android_target_serial(env, id)?;
    let mut command = adb(env)?;
    command.args(["-s", &serial]);
    Ok(command)
}

fn screenshot(platform: Platform, id: &str) -> Result<Vec<u8>, String> {
    let env = environment::get(false);
    let png = match platform {
        Platform::Ios => {
            // Xcode 27 can treat "-" as a filename even though help advertises stdout.
            let directory = tempfile::tempdir().map_err(|e| e.to_string())?;
            let path = directory.path().join("screen.png");
            let mut command = sim_command(&env, "io", id)?;
            command.args(["screenshot", "--type=png"]).arg(&path);
            run(command)?;
            std::fs::read(path).map_err(|e| e.to_string())?
        }
        Platform::Android => {
            let mut command = android_target(&env, id)?;
            command.args(["exec-out", "screencap", "-p"]);
            // A high-resolution PNG can exceed the ordinary CLI capture limit.
            run_with_stdout_limit(command, 32 * 1024 * 1024)?.stdout
        }
    };
    if !png.starts_with(b"\x89PNG\r\n\x1a\n") || !png.ends_with(b"IEND\xaeB\x60\x82") {
        return Err("The device did not return a complete screenshot.".into());
    }
    Ok(png)
}

/// Starts an app that is installed. The caller checked its id.
fn launch_app(platform: Platform, id: &str, app: &str, restart: bool) -> Result<(), String> {
    let env = environment::get(false);
    match platform {
        Platform::Ios => {
            let mut command = xcode(&env)?;
            valid_simulator(id)?;
            command.args(["simctl", "launch"]);
            if restart {
                command.arg("--terminate-running-process");
            }
            command.args([id, app]);
            run(command).map(|_| ())
        }
        Platform::Android => {
            if restart {
                let mut stop = android_target(&env, id)?;
                stop.args(["shell", "am", "force-stop", app]);
                run(stop)?;
            }
            let mut command = android_target(&env, id)?;
            command.args(["shell", "monkey", "-p", app]);
            command.args(["-c", "android.intent.category.LAUNCHER", "1"]);
            // It says so in words, and its exit code isn't always an error.
            match run(command).map(|result| result.combined()) {
                Ok(output) if !output.contains("No activities found") => Ok(()),
                _ => Err(format!("{app} isn’t installed, or has nothing to open.")),
            }
        }
    }
}

/// Opens a link in the app that takes it. The caller checked it.
fn open_link(platform: Platform, id: &str, url: &str) -> Result<(), String> {
    let env = environment::get(false);
    match platform {
        Platform::Ios => {
            let mut command = sim_command(&env, "openurl", id)?;
            command.arg(url);
            run(command).map(|_| ())
        }
        Platform::Android => {
            let mut command = android_target(&env, id)?;
            // adb joins these into one line for the device's shell.
            command.args(["shell", "am", "start", "-W"]);
            command.args(["-a", "android.intent.action.VIEW", "-d", &quoted(url)]);
            if run(command)?.combined().contains("Error:") {
                return Err("No app on the device opens that link.".into());
            }
            Ok(())
        }
    }
}

/// A word a shell takes as it is.
fn quoted(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

#[tauri::command]
pub async fn list_devices(platform: Platform, refresh: bool) -> Result<Vec<Device>, String> {
    blocking(move || {
        let env = environment::get(refresh);
        match platform {
            Platform::Ios => ios_devices(&env),
            Platform::Android => android_devices(&env),
        }
    })
    .await
}

#[tauri::command]
pub async fn start_device(platform: Platform, id: String, show_window: bool) -> Result<(), String> {
    blocking(move || {
        let env = environment::get(false);
        match platform {
            Platform::Ios => {
                let command = sim_command(&env, "boot", &id)?;
                let state = ios_devices(&env)?
                    .into_iter()
                    .find(|device| device.id == id)
                    .ok_or("This iOS simulator no longer exists.")?;
                if matches!(state.status, Status::Stopped) {
                    run(command)?;
                }
                if show_window {
                    open_simulator(&env, &id)?;
                }
                Ok(())
            }
            Platform::Android => start_android(&env, id, show_window),
        }
    })
    .await
}

#[tauri::command]
pub async fn stop_device(platform: Platform, id: String) -> Result<(), String> {
    blocking(move || {
        let env = environment::get(false);
        let command = match platform {
            Platform::Ios => sim_command(&env, "shutdown", &id)?,
            Platform::Android => {
                if physical::serial(&id).is_some() {
                    return Err("Physical Android devices cannot be shut down here.".into());
                }
                let mut command = android_target(&env, &id)?;
                command.args(["emu", "kill"]);
                command
            }
        };
        run(command).map(|_| ())
    })
    .await
}

#[tauri::command]
pub async fn device_frame(platform: Platform, id: String) -> Result<Response, String> {
    blocking(move || screenshot(platform, &id).map(Response::new)).await
}

#[tauri::command]
pub async fn save_device_screenshot(
    app: AppHandle,
    platform: Platform,
    id: String,
) -> Result<(), String> {
    blocking(move || {
        let image = screenshot(platform, &id)?;
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("PNG image", &["png"])
            .set_file_name("device-screenshot.png")
            .blocking_save_file()
        else {
            return Ok(());
        };
        let path: PathBuf = path.into_path().map_err(|e| e.to_string())?;
        std::fs::write(path, image).map_err(|e| e.to_string())
    })
    .await
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum AndroidInput {
    Home,
    Back,
    Wake,
    Press {
        button: input::Button,
    },
    Text {
        text: String,
    },
    Tap {
        x: u16,
        y: u16,
    },
    Swipe {
        x: u16,
        y: u16,
        to_x: u16,
        to_y: u16,
    },
}

#[tauri::command]
pub async fn android_input(id: String, input: AndroidInput) -> Result<(), String> {
    blocking(move || {
        let env = environment::get(false);
        if physical::serial(&id).is_some() {
            match input {
                AndroidInput::Press { button } => {
                    return physical::key_or_text(&id, control::Action::Press { button });
                }
                AndroidInput::Text { text } => {
                    return physical::key_or_text(
                        &id,
                        control::Action::Type {
                            text,
                            submit: false,
                        },
                    );
                }
                AndroidInput::Wake => {
                    let mut command = android_target(&env, &id)?;
                    command.args(["shell", "input", "keyevent", "KEYCODE_WAKEUP"]);
                    return physical::run_input(command);
                }
                _ => {}
            }
        }
        let mut command = android_target(&env, &id)?;
        command.args(["shell", "input"]);
        match input {
            AndroidInput::Wake | AndroidInput::Press { .. } | AndroidInput::Text { .. } => {
                return Err("This input needs live control for emulators.".into());
            }
            AndroidInput::Home => command.args(["keyevent", "KEYCODE_HOME"]),
            AndroidInput::Back => command.args(["keyevent", "KEYCODE_BACK"]),
            AndroidInput::Tap { x, y } => command.args(["tap", &x.to_string(), &y.to_string()]),
            AndroidInput::Swipe { x, y, to_x, to_y } => command.args([
                "swipe",
                &x.to_string(),
                &y.to_string(),
                &to_x.to_string(),
                &to_y.to_string(),
                "300",
            ]),
        };
        if physical::serial(&id).is_some() {
            physical::run_input(command)
        } else {
            run(command).map(|_| ())
        }
    })
    .await
}

/// Every device that runs, as the hub names them.
#[cfg(test)]
async fn running_for_test() -> Vec<(Platform, String)> {
    blocking(|| {
        let env = environment::get(false);
        let is_running = |device: &Device| matches!(device.status, Status::Running);
        let simulators = ios_devices(&env).unwrap_or_default().into_iter();
        let inventory = physical::inventory(&env).unwrap_or_default();
        let emulators = android_avds(&env, &inventory)
            .unwrap_or_default()
            .into_iter();
        let simulators = simulators
            .filter(is_running)
            .map(|device| (Platform::Ios, device.id));
        let emulators = emulators.filter(is_running).map(|device| {
            let serial = android_target_serial(&env, &device.id).unwrap();
            (Platform::Android, serial)
        });
        Ok(simulators.chain(emulators).collect())
    })
    .await
    .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_stays_one_word_for_the_devices_shell() {
        assert_eq!(quoted("https://a.com/?b=1&c=2"), "'https://a.com/?b=1&c=2'");
        assert_eq!(quoted("a://';reboot #"), r"'a://'\'';reboot #'");
    }

    #[test]
    fn only_takes_simulator_ids() {
        assert!(valid_simulator("CBCCBC3A-734F-4A5B-8BE2-28516B0CAE34").is_ok());
        assert!(valid_simulator("booted").is_err());
        assert!(valid_simulator("CBCCBC3A-734F-4A5B-8BE2-28516B0CAE3/").is_err());
    }
}
