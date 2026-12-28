//! rcode's command line, for a computer without a window or a script. Without
//! a command, rcode is the desktop app.
use super::{
    Options,
    place::{self, Health, Lock, Record},
    service,
};
use qrcode::{EcLevel, QrCode, render::unicode};
use reqwest::Method;
use serde_json::Value;
use std::{
    path::PathBuf,
    process::ExitCode,
    time::{Duration, Instant},
};

const HELP: &str = "\
rcode runs your coding agents. Without a command, it opens the app.

Commands:
  serve              Run the chats without a window, until it's stopped
  status             Say whether it runs, and what it's doing
  stop               Stop it, along with the agents at work
  pair               Pair a device with T3 Code's app
  pair --computer    Pair another computer that has rcode
  service install    Start it on its own when you sign in
  service uninstall  Stop starting it on its own

Options:
  --remote           With serve, let paired devices and computers connect
  --data <folder>    Where rcode keeps its data
  --resources <folder>  Where the engine that comes with rcode is
  --help, --version";

/// How long the server gets to start or to end.
const PATIENCE: Duration = Duration::from_secs(20);

#[derive(Debug, PartialEq)]
enum Command {
    Serve,
    Status,
    Stop,
    Pair { is_computer: bool },
    Install,
    Uninstall,
    Help,
    Version,
}

#[derive(Debug, Default, PartialEq)]
struct Flags {
    data: Option<PathBuf>,
    resources: Option<PathBuf>,
    is_remote: bool,
    is_computer: bool,
}

/// Runs what the arguments ask for, or returns `None` when they ask for the
/// app.
pub fn run(arguments: impl Iterator<Item = String>) -> Option<ExitCode> {
    let arguments: Vec<String> = arguments.collect();
    // What systems pass to an app they open, like macOS's `-psn_0_1234`.
    let is_command = arguments.first().is_some_and(|first| {
        matches!(
            first.as_str(),
            "serve"
                | "status"
                | "stop"
                | "pair"
                | "service"
                | "help"
                | "--help"
                | "-h"
                | "--version"
                | "-V"
        )
    });
    if !is_command && cfg!(feature = "desktop") {
        return None;
    }
    let result = parse(&arguments).and_then(|(command, flags)| perform(&command, flags));
    Some(match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    })
}

fn parse(arguments: &[String]) -> Result<(Command, Flags), String> {
    let mut words = Vec::new();
    let mut flags = Flags::default();
    let mut rest = arguments.iter();
    while let Some(argument) = rest.next() {
        let mut folder = || {
            rest.next()
                .map(PathBuf::from)
                .ok_or_else(|| format!("{argument} needs a folder."))
        };
        match argument.as_str() {
            "--data" => flags.data = Some(folder()?),
            "--resources" => flags.resources = Some(folder()?),
            "--remote" => flags.is_remote = true,
            "--computer" => flags.is_computer = true,
            "--help" | "-h" => return Ok((Command::Help, flags)),
            "--version" | "-V" => return Ok((Command::Version, flags)),
            word => words.push(word),
        }
    }
    let command = match words.as_slice() {
        ["serve"] => Command::Serve,
        ["status"] => Command::Status,
        ["stop"] => Command::Stop,
        ["pair"] => Command::Pair {
            is_computer: flags.is_computer,
        },
        ["service", "install"] => Command::Install,
        ["service", "uninstall"] => Command::Uninstall,
        [] | ["help"] => Command::Help,
        words => {
            return Err(format!(
                "rcode has no command `{}`. `rcode --help` lists them.",
                words.join(" ")
            ));
        }
    };
    Ok((command, flags))
}

fn perform(command: &Command, flags: Flags) -> Result<(), String> {
    match command {
        Command::Help => println!("{HELP}"),
        Command::Version => println!("rcode {}", env!("CARGO_PKG_VERSION")),
        Command::Serve => {
            return super::run(Options {
                data: flags.data,
                resources: flags.resources,
                is_remote: flags.is_remote,
            });
        }
        Command::Status => match found(flags.data)? {
            Some((_, health)) => println!("{}", describe(&health)),
            None => println!("rcode isn't running as a server."),
        },
        Command::Stop => {
            let data = data(flags.data)?;
            let Some((record, _)) = place::find(&data) else {
                println!("rcode isn't running as a server.");
                return Ok(());
            };
            stop(&record, &data)?;
            println!("rcode stopped.");
        }
        Command::Pair { is_computer } => {
            let Some((record, _)) = found(flags.data)? else {
                return Err(
                    "Start rcode first, with `rcode serve` or `rcode service install`.".into(),
                );
            };
            let answer =
                record.ask(Method::POST, &format!("/rcode/pair?computer={is_computer}"))?;
            print_pairing(&answer, *is_computer)?;
        }
        Command::Install => {
            let paths = place::paths(flags.data, flags.resources)?;
            service::install(&paths)?;
            println!("rcode starts on its own from now on, and is starting now.");
            if cfg!(target_os = "linux") {
                println!(
                    "It ends when you sign out. To keep it running, also run `loginctl enable-linger`."
                );
            }
        }
        Command::Uninstall => {
            service::uninstall(flags.data)?;
            println!("rcode doesn't start on its own anymore.");
        }
    }
    Ok(())
}

fn data(given: Option<PathBuf>) -> Result<PathBuf, String> {
    // Any folder will do for the resources, since nothing is started here.
    Ok(place::paths(given, Some(PathBuf::from("/")))?.data)
}

fn found(given: Option<PathBuf>) -> Result<Option<(Record, Health)>, String> {
    Ok(place::find(&data(given)?))
}

/// Asks the server to stop and waits until its data is free.
pub fn stop(record: &Record, data: &std::path::Path) -> Result<(), String> {
    record.ask(Method::POST, "/rcode/stop")?;
    let deadline = Instant::now() + PATIENCE;
    while Lock::take(data)?.is_none() {
        if Instant::now() > deadline {
            return Err("rcode’s server is taking too long to stop.".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Ok(())
}

fn describe(health: &Health) -> String {
    let page = match health.page.as_deref() {
        Some("window") => "in a window",
        Some(_) => "without a window",
        None => "starting",
    };
    let agents = match (health.working, health.waiting) {
        (0, 0) => "No agent is working.".to_owned(),
        (working, waiting) => format!("Agents working: {working}. Waiting for you: {waiting}."),
    };
    format!("rcode {} is running, {page}. {agents}", health.version)
}

fn print_pairing(answer: &str, is_computer: bool) -> Result<(), String> {
    let pairing: Value = serde_json::from_str(answer).map_err(|error| error.to_string())?;
    let links = pairing["links"].as_array().cloned().unwrap_or_default();
    let Some(first) = links.first().and_then(|link| link["url"].as_str()) else {
        return Err("This computer isn't on a network others can reach it over.".into());
    };
    if is_computer {
        println!("On the other computer, open Settings → Remote access → Add computer and paste:");
    } else {
        println!("Scan this with T3 Code's app:\n");
        let code = QrCode::with_error_correction_level(first, EcLevel::L)
            .map_err(|error| error.to_string())?;
        println!("{}", code.render::<unicode::Dense1x2>().build());
        println!("Or open one of these there:");
    }
    for link in &links {
        let network = match link["kind"].as_str() {
            Some("tailscale") => "over Tailscale, encrypted",
            _ => "over the local network, not encrypted",
        };
        println!(
            "  {}  ({network})",
            link["url"].as_str().unwrap_or_default()
        );
    }
    println!("\nIt works once, for five minutes.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(line: &str) -> Result<(Command, Flags), String> {
        let words: Vec<String> = line.split_whitespace().map(str::to_owned).collect();
        parse(&words)
    }

    #[test]
    fn reads_commands_and_options_in_any_order() {
        let (command, flags) = read("serve --remote --data /srv/rcode").unwrap();
        assert_eq!(command, Command::Serve);
        assert!(flags.is_remote);
        assert_eq!(flags.data, Some("/srv/rcode".into()));
        assert_eq!(
            read("--data /srv pair --computer").unwrap().0,
            Command::Pair { is_computer: true }
        );
        assert_eq!(read("service install").unwrap().0, Command::Install);
        assert_eq!(read("").unwrap().0, Command::Help);
    }

    #[test]
    fn refuses_what_it_does_not_know() {
        assert!(read("serve now").unwrap_err().contains("serve now"));
        assert!(read("serve --port").is_err());
        assert!(read("serve --data").unwrap_err().contains("--data"));
    }

    #[cfg(feature = "desktop")]
    #[test]
    fn opens_the_app_without_a_command() {
        assert!(run(std::iter::empty()).is_none());
        assert!(run(std::iter::once("-psn_0_1234".to_owned())).is_none());
    }
}
