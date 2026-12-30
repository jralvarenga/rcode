//! Local Android transports, including devices that are still waiting for ADB authorization.
use super::{Device, Status, adb, blocking, emulator_serial, run};
use crate::cli::{environment, process};
use serde::Deserialize;
use std::{net::IpAddr, process::Command, sync::atomic::AtomicBool, time::Duration};

const PREFIX: &str = "physical:";

pub fn serial(id: &str) -> Option<&str> {
    id.strip_prefix(PREFIX)
}

pub struct Transport<'a> {
    pub serial: &'a str,
    pub state: &'a str,
    model: Option<&'a str>,
}

pub fn transports(output: &str) -> impl Iterator<Item = Transport<'_>> {
    output
        .lines()
        .skip_while(|line| line.trim() != "List of devices attached")
        .skip(1)
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let serial = fields.next()?;
            let state = fields.next()?;
            if !matches!(
                state,
                "device"
                    | "unauthorized"
                    | "offline"
                    | "no"
                    | "recovery"
                    | "sideload"
                    | "bootloader"
                    | "authorizing"
                    | "connecting"
            ) || serial.len() > 180
                || serial.starts_with('-')
                || serial
                    .chars()
                    .any(|ch| ch.is_whitespace() || ch.is_control() || ch == '|')
            {
                return None;
            }
            Some(Transport {
                serial,
                state,
                model: fields.find_map(|field| field.strip_prefix("model:")),
            })
        })
}

pub fn inventory(env: &environment::Environment) -> Result<String, String> {
    let mut command = adb(env)?;
    command.args(["devices", "-l"]);
    run(command).map(|output| output.text())
}

/// What a phone says about itself. Read in one call, since each one waits on a phone
/// that may be going away.
#[derive(Default)]
struct About {
    model: Option<String>,
    release: Option<String>,
    hardware: Option<String>,
    /// Tells two phones with the same serial apart: it's the same on USB and Wi-Fi.
    boot: Option<String>,
}

const ABOUT: &str = "getprop ro.product.model; getprop ro.build.version.release; \
getprop ro.serialno; cat /proc/sys/kernel/random/boot_id";

fn about(env: &environment::Environment, serial: &str) -> About {
    let Ok(mut command) = adb(env) else {
        return About::default();
    };
    command.args(["-s", serial, "shell", ABOUT]);
    let Some(output) = process::run(
        command,
        Duration::from_secs(3),
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .filter(process::Capture::success) else {
        return About::default();
    };
    let text = output.text();
    let mut lines = text.lines().map(|line| {
        let value = line.trim();
        (!value.is_empty() && value.len() <= 160 && !value.chars().any(char::is_control))
            .then(|| value.to_owned())
    });
    let mut next = || lines.next().flatten();
    About {
        model: next(),
        release: next().filter(|version| {
            version
                .bytes()
                .all(|byte| byte.is_ascii_digit() || byte == b'.')
        }),
        hardware: next().filter(|value| is_hardware_serial(value)),
        boot: next(),
    }
}

/// A serial that names one phone. Cheap phones and custom builds often share one.
fn is_hardware_serial(value: &str) -> bool {
    let placeholder = value.eq_ignore_ascii_case("unknown")
        || value.eq_ignore_ascii_case("0123456789abcdef")
        || value.eq_ignore_ascii_case("null")
        || value.eq_ignore_ascii_case("serial")
        || value.bytes().all(|c| c == value.as_bytes()[0]);
    !placeholder
        && (4..=64).contains(&value.len())
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
}

pub fn devices(env: &environment::Environment, inventory: &str) -> Vec<Device> {
    let phones: Vec<_> = transports(inventory)
        .filter(|device| !emulator_serial(device.serial))
        .collect();
    // In turn, a phone that hangs would hold the whole list back.
    let abouts: Vec<About> = std::thread::scope(|scope| {
        let reads: Vec<_> = phones
            .iter()
            .map(|device| {
                let ready = device.state == "device";
                scope.spawn(move || {
                    if ready {
                        about(env, device.serial)
                    } else {
                        About::default()
                    }
                })
            })
            .collect();
        reads
            .into_iter()
            .map(|read| read.join().unwrap_or_default())
            .collect()
    });
    // Two different phones with one serial can't be told apart for agents.
    let shared = |index: usize| {
        let mine = &abouts[index];
        abouts.iter().enumerate().any(|(other, about)| {
            other != index
                && about.hardware.is_some()
                && about.hardware == mine.hardware
                && (about.boot.is_none() || about.boot != mine.boot)
        })
    };
    phones
        .iter()
        .zip(&abouts)
        .enumerate()
        .map(|(index, (device, about))| {
            let status = match device.state {
                "device" => Status::Running,
                "unauthorized" => Status::Unauthorized,
                _ => Status::Offline,
            };
            let name = device
                .model
                .filter(|model| !model.is_empty())
                .map(|model| model.replace('_', " "))
                .or_else(|| about.model.clone())
                .filter(|model| !model.contains(device.serial))
                .unwrap_or_else(|| "Android device".into());
            let hardware = about.hardware.as_ref().filter(|_| !shared(index));
            let id = match hardware {
                Some(hardware) => format!("{PREFIX}{}|{hardware}", device.serial),
                None => format!("{PREFIX}{}", device.serial),
            };
            Device {
                id,
                name,
                runtime: about
                    .release
                    .as_ref()
                    .map(|version| format!("Android {version}")),
                status,
                physical: true,
            }
        })
        .collect()
}

/// Read again before every action, never from a list kept earlier.
fn hardware_serial(env: &environment::Environment, serial: &str) -> Option<String> {
    about(env, serial).hardware
}

pub fn ready_serial(env: &environment::Environment, target: &str) -> Result<String, String> {
    let (serial, expected) = target
        .split_once('|')
        .map_or((target, None), |(serial, hardware)| {
            (serial, Some(hardware))
        });
    let inventory = inventory(env)?;
    match transports(&inventory).find(|item| item.serial == serial && !emulator_serial(serial)) {
        Some(item) if item.state == "device" => {
            if let Some(expected) = expected
                && hardware_serial(env, serial).as_deref() != Some(expected)
            {
                return Err(
                    "A different Android device is connected. Choose it again to use it.".into(),
                );
            }
            Ok(item.serial.to_owned())
        }
        Some(item) if item.state == "unauthorized" => {
            Err("Allow USB debugging on the Android device.".into())
        }
        Some(_) => {
            Err("The Android device is offline. Reconnect it and allow USB debugging.".into())
        }
        None => Err("The Android device was disconnected.".into()),
    }
}

fn endpoint(address: &str, port: u16) -> Result<String, String> {
    let (address, scope) = address
        .split_once('%')
        .map_or((address, None), |(address, scope)| (address, Some(scope)));
    let invalid =
        || "Enter a private, link-local or Tailscale IP address and a valid port.".to_owned();
    let ip: IpAddr = address.parse().map_err(|_| invalid())?;
    if port == 0 {
        return Err(invalid());
    }
    match ip {
        IpAddr::V4(ip)
            if scope.is_none()
                && (ip.is_private()
                    || ip.is_link_local()
                    || matches!(ip.octets(), [100, 64..=127, _, _])) =>
        {
            Ok(format!("{ip}:{port}"))
        }
        IpAddr::V6(ip) if ip.is_unique_local() || ip.is_unicast_link_local() => {
            let suffix = match scope {
                None => String::new(),
                Some(scope)
                    if ip.is_unicast_link_local()
                        && !scope.is_empty()
                        && scope.len() <= 32
                        && scope.bytes().all(|c| {
                            c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.')
                        }) =>
                {
                    format!("%{scope}")
                }
                Some(_) => return Err(invalid()),
            };
            Ok(format!("[{ip}{suffix}]:{port}"))
        }
        _ => Err(invalid()),
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum WirelessAction {
    Pair {
        address: String,
        port: u16,
        code: String,
    },
    Connect {
        address: String,
        port: u16,
    },
    Disconnect {
        address: String,
        port: u16,
    },
}

fn wireless(mut command: Command, action: WirelessAction) -> Result<(), String> {
    let (verb, endpoint, code) = match action {
        WirelessAction::Pair {
            address,
            port,
            code,
        } => {
            if code.len() != 6 || !code.bytes().all(|c| c.is_ascii_digit()) {
                return Err("Enter the six-digit code from the Android device.".into());
            }
            ("pair", endpoint(&address, port)?, Some(format!("{code}\n")))
        }
        WirelessAction::Connect { address, port } => ("connect", endpoint(&address, port)?, None),
        WirelessAction::Disconnect { address, port } => {
            ("disconnect", endpoint(&address, port)?, None)
        }
    };
    command.args([verb, &endpoint]);
    let result = process::run(
        command,
        Duration::from_secs(15),
        &AtomicBool::new(false),
        code.as_deref(),
        |_, _, _| false,
    );
    let success = result
        .filter(process::Capture::success)
        .is_some_and(|result| {
            // ADB prints failed connection and pairing attempts even when it exits successfully.
            result.text().lines().any(|line| match verb {
                "pair" => line.starts_with("Successfully paired to "),
                "connect" => {
                    line.starts_with("connected to ") || line.starts_with("already connected to ")
                }
                _ => line.starts_with("disconnected "),
            })
        });
    if success {
        return Ok(());
    }
    // Never return ADB's output. It can contain pairing data.
    Err(match verb {
        "pair" => "Couldn’t pair. Open Pair device with pairing code on the Android device and check the address, port and code.",
        "connect" => "Couldn’t connect. Check the IP address and port on the Wireless debugging screen.",
        _ => "Couldn’t disconnect the Android device.",
    }.into())
}

#[tauri::command]
pub async fn android_wireless(action: WirelessAction) -> Result<(), String> {
    blocking(move || wireless(adb(&environment::get(false))?, action)).await
}

/// A phone's system settings stay the person's, so agents never open them.
pub fn app_on_phone(app: &str) -> Result<(), String> {
    let lower = app.to_ascii_lowercase();
    if lower.split('.').any(|part| part.contains("settings")) {
        return Err("Agents can’t open a physical device’s settings.".into());
    }
    Ok(())
}

/// `package:` links open an app's system settings, where it can be cleared or removed.
pub fn link_on_phone(url: &str) -> Result<(), String> {
    let scheme = url.split_once(':').map_or("", |(scheme, _)| scheme);
    if ["package", "android-app"].contains(&scheme.to_ascii_lowercase().as_str()) {
        return Err("Agents can’t open that kind of link on a physical device.".into());
    }
    Ok(())
}

pub fn run_input(command: Command) -> Result<(), String> {
    run(command).map(|_| ()).map_err(|_| {
        "The Android device didn’t take the input. Check that it’s connected and awake.".into()
    })
}

pub fn key_or_text(id: &str, action: super::control::Action) -> Result<(), String> {
    use super::{
        control::Action,
        input::{self, Button},
    };
    let env = environment::get(false);
    let mut command = super::android_target(&env, id)?;
    command.args(["shell", "input"]);
    match action {
        Action::Press { button } => {
            let key = match button {
                Button::Home => 3,
                Button::Back => 4,
                Button::Recents => 187,
                Button::Lock => 223, // KEYCODE_SLEEP, not a power toggle.
                key => input::android_press(key)["keycode"]
                    .as_u64()
                    .ok_or("Unknown key.")?,
            };
            command.args(["keyevent", &key.to_string()]);
        }
        Action::Type { text, .. } => {
            if text.len() > 10_000 || text.bytes().any(|c| !matches!(c, b' '..=b'~')) {
                return Err("Screenshot input supports printable ASCII text. Set up live control for other characters.".into());
            }
            if text.contains("%s") {
                return Err("Use live control to type a literal %s.".into());
            }
            if text.is_empty() {
                return Ok(());
            }
            command.args(["text", &super::quoted(&text.replace(' ', "%s"))]);
        }
        _ => return Err("This Android action is unavailable.".into()),
    }
    run_input(command)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, path::Path};

    fn fake_adb(folder: &Path, script: &str) -> environment::Environment {
        let path = folder.join("adb");
        fs::write(
            &path,
            format!("#!/bin/sh\ncd -- \"$(dirname -- \"$0\")\" || exit 1\n{script}"),
        )
        .unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        environment::Environment::fixture(folder)
    }

    #[test]
    fn lists_usb_and_wireless_without_the_emulator_sdk() {
        let folder = tempfile::tempdir().unwrap();
        let env = fake_adb(
            folder.path(),
            r#"
printf '%s\n' "$*" >> calls
case "$*" in
    'devices -l') cat inventory ;;
    '-s USB123 shell '*) printf '\n15\nUSB123\nboot-a\n' ;;
    '-s 192.168.0.2:37099 shell '*) printf 'Pixel Tablet\n16\n%s\nboot-b\n' "$(cat wireless-serial)" ;;
    '-s emulator-5554 emu avd name') printf 'Pixel_AVD\nOK\n' ;;
    *) exit 1 ;;
esac
"#,
        );
        let inventory_path = folder.path().join("inventory");
        fs::write(
            &inventory_path,
            concat!(
                "* daemon started successfully\n",
                "List of devices attached\r\n",
                "USB123                device usb:2-1 model:Pixel_8 transport_id:10\r\n",
                "192.168.0.2:37099\tdevice transport_id:11\n",
                "USB456               unauthorized usb:2-2\n",
                "USB789               offline transport_id:12\n",
                "emulator-5554        device model:sdk_gphone64\n",
            ),
        )
        .unwrap();
        let hardware = folder.path().join("wireless-serial");
        fs::write(&hardware, "TABLET123\n").unwrap();
        let list = serde_json::to_value(super::super::android_devices(&env).unwrap()).unwrap();
        assert_eq!(
            list,
            serde_json::json!([
                {"id":"physical:USB123|USB123","name":"Pixel 8","runtime":"Android 15","status":"running","physical":true},
                {"id":"physical:192.168.0.2:37099|TABLET123","name":"Pixel Tablet","runtime":"Android 16","status":"running","physical":true},
                {"id":"physical:USB456","name":"Android device","runtime":null,"status":"unauthorized","physical":true},
                {"id":"physical:USB789","name":"Android device","runtime":null,"status":"offline","physical":true}
            ])
        );
        assert!(
            ready_serial(&env, "USB456")
                .unwrap_err()
                .contains("Allow USB debugging")
        );
        assert!(
            ready_serial(&env, "USB789")
                .unwrap_err()
                .contains("offline")
        );
        assert_eq!(
            ready_serial(&env, "192.168.0.2:37099|TABLET123").unwrap(),
            "192.168.0.2:37099"
        );
        fs::write(hardware, "OTHER-TABLET\n").unwrap();
        assert!(
            ready_serial(&env, "192.168.0.2:37099|TABLET123")
                .unwrap_err()
                .contains("different")
        );
        assert!(ready_serial(&env, "emulator-5554").is_err());
        fs::write(inventory_path, "List of devices attached\n\n").unwrap();
        assert!(
            ready_serial(&env, "USB123|USB123")
                .unwrap_err()
                .contains("disconnected")
        );
        let calls = fs::read_to_string(folder.path().join("calls")).unwrap();
        assert!(
            !calls
                .lines()
                .any(|line| line.starts_with("-s USB456") || line.starts_with("-s USB789"))
        );
    }

    #[test]
    fn a_serial_two_phones_share_or_a_placeholder_gets_no_agent_id() {
        let folder = tempfile::tempdir().unwrap();
        let env = fake_adb(
            folder.path(),
            r#"
case "$*" in
    'devices -l') printf 'List of devices attached\nAAA device\n10.0.0.9:5555 device\nBBB device\nCCC device\nDDD device\nEEE device\nSLOW device\n' ;;
    '-s AAA shell '*|'-s 10.0.0.9:5555 shell '*) printf 'A\n14\nSAME123\nboot-1\n' ;;
    '-s BBB shell '*) printf 'B\n14\nTWIN777\nboot-2\n' ;;
    '-s CCC shell '*) printf 'C\n14\nTWIN777\nboot-3\n' ;;
    '-s DDD shell '*) printf 'D\n14\n0123456789ABCDEF\nboot-4\n' ;;
    '-s EEE shell '*) printf 'E\n14\n00000000\nboot-5\n' ;;
    '-s SLOW shell '*) sleep 20 ;;
    *) exit 1 ;;
esac
"#,
        );
        let started = std::time::Instant::now();
        let inventory = inventory(&env).unwrap();
        let ids: Vec<_> = devices(&env, &inventory)
            .into_iter()
            .map(|device| (device.id, device.name))
            .collect();
        // A phone that hangs holds the rest back for a moment at most.
        assert!(started.elapsed() < Duration::from_secs(10));
        let ids: Vec<_> = ids
            .iter()
            .map(|(id, name)| (id.as_str(), name.as_str()))
            .collect();
        assert_eq!(
            ids,
            [
                // The same phone on USB and Wi-Fi.
                ("physical:AAA|SAME123", "A"),
                ("physical:10.0.0.9:5555|SAME123", "A"),
                ("physical:BBB", "B"),
                ("physical:CCC", "C"),
                ("physical:DDD", "D"),
                ("physical:EEE", "E"),
                ("physical:SLOW", "Android device"),
            ]
        );
    }

    #[test]
    fn wireless_pairing_passes_the_code_on_stdin_and_checks_adb_success() {
        let folder = tempfile::tempdir().unwrap();
        let env = fake_adb(
            folder.path(),
            r#"
printf '%s\n' "$#" "$@" >> args
case "$1" in
    pair)
        IFS= read -r code
        [ "$code" = 123456 ] || exit 1
        printf 'Successfully paired to %s\n' "$2"
        ;;
    connect)
        if [ "$2" = '100.127.2.3:5555' ]; then printf 'already connected to %s\n' "$2"
        else printf 'cannot connect to %s\n' "$2"; fi
        ;;
    disconnect) printf 'disconnected %s\n' "$2" ;;
esac
"#,
        );
        wireless(
            adb(&env).unwrap(),
            WirelessAction::Pair {
                address: "fe80::42%en0".into(),
                port: 39001,
                code: "123456".into(),
            },
        )
        .unwrap();
        wireless(
            adb(&env).unwrap(),
            WirelessAction::Connect {
                address: "100.127.2.3".into(),
                port: 5555,
            },
        )
        .unwrap();
        wireless(
            adb(&env).unwrap(),
            WirelessAction::Disconnect {
                address: "10.0.0.1".into(),
                port: 5555,
            },
        )
        .unwrap();
        assert!(
            wireless(
                adb(&env).unwrap(),
                WirelessAction::Connect {
                    address: "10.0.0.2".into(),
                    port: 5555,
                }
            )
            .is_err()
        );
        assert!(
            wireless(
                adb(&env).unwrap(),
                WirelessAction::Pair {
                    address: "10.0.0.2".into(),
                    port: 5555,
                    code: "1234567".into(),
                }
            )
            .is_err()
        );
        assert_eq!(
            fs::read_to_string(folder.path().join("args")).unwrap(),
            "2\npair\n[fe80::42%en0]:39001\n2\nconnect\n100.127.2.3:5555\n2\ndisconnect\n10.0.0.1:5555\n2\nconnect\n10.0.0.2:5555\n"
        );
    }

    #[test]
    fn settings_stay_out_of_reach_on_a_phone() {
        assert!(app_on_phone("com.example.app").is_ok());
        for app in [
            "com.android.settings",
            "com.google.android.settings.intelligence",
            "com.samsung.android.SettingsReceiver",
        ] {
            assert!(app_on_phone(app).is_err(), "{app}");
        }
        assert!(link_on_phone("https://example.com").is_ok());
        assert!(link_on_phone("PACKAGE:com.example.app").is_err());
        assert!(link_on_phone("android-app://com.android.settings").is_err());
    }

    #[test]
    fn wireless_targets_are_literal_local_addresses() {
        for address in [
            "192.168.1.20",
            "172.31.1.2",
            "169.254.20.1",
            "fd7a:115c:a1e0::1",
            "fe80::2%en0",
        ] {
            assert!(endpoint(address, 1).is_ok(), "{address}");
        }
        for address in [
            "a.local",
            "10.0.0.1:10",
            ".10.0.0.1",
            "010.0.0.1",
            "-a",
            "10.0.0.1;ls",
            "1.1.1.1",
            "100.128.0.1",
            "127.0.0.1",
            "::1",
            "::ffff:10.0.0.0",
            "0.0.0.0",
            "224.0.0.1",
            "10.0.0.1%en0",
            "fe80::1%en0%a",
            "fc00::1%en0",
            "2001:db8::1",
        ] {
            assert!(endpoint(address, 5555).is_err(), "{address}");
        }
        assert!(endpoint("192.168.1.20", 0).is_err());
    }
}
