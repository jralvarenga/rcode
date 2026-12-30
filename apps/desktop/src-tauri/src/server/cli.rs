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
  pair --browser     Use rcode itself from a browser
  ssh-server         Open loopback access for an SSH-managed computer
  connect            Turn on T3 Connect, and sign in when it's needed
  connect status     Say how T3 Connect is doing
  connect off        Turn it off, and take this computer out of T3
  mcp url            Say where agents outside rcode connect, over MCP
  service install    Start it on its own when you sign in
  service status     Say whether it does, and where its log is
  service restart    Start it again, along with its agents
  service uninstall  Stop starting it on its own

Options:
  --remote           With serve, let paired devices and computers connect
  --log <file>       With serve, write there instead of the terminal
  --data <folder>    Where rcode keeps its data
  --resources <folder>  Where the engine that comes with rcode is
  --help, --version";

/// How long the server gets to start or to end.
const PATIENCE: Duration = Duration::from_secs(20);
/// How long the server gets to ask T3.
const T3_PATIENCE: Duration = Duration::from_secs(40);

#[derive(Debug, PartialEq)]
enum Command {
    Serve,
    Status,
    Stop,
    Pair(PairKind),
    SshServer(bool),
    Connect,
    ConnectStatus,
    ConnectOff,
    McpUrl,
    Install,
    ServiceStatus,
    Restart,
    Uninstall,
    Help,
    Version,
}

/// What `rcode pair` lets in, as the server calls it.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum PairKind {
    #[default]
    Device,
    Computer,
    Browser,
}

impl PairKind {
    fn name(self) -> &'static str {
        match self {
            Self::Device => "device",
            Self::Computer => "computer",
            Self::Browser => "browser",
        }
    }
}

#[derive(Debug, Default, PartialEq)]
struct Flags {
    data: Option<PathBuf>,
    resources: Option<PathBuf>,
    is_remote: bool,
    pairs: PairKind,
    log: Option<PathBuf>,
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
                | "ssh-server"
                | "connect"
                | "mcp"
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
        let mut path = |what: &str| {
            rest.next()
                .map(PathBuf::from)
                .ok_or_else(|| format!("{argument} needs a {what}."))
        };
        match argument.as_str() {
            "--data" => flags.data = Some(path("folder")?),
            "--resources" => flags.resources = Some(path("folder")?),
            "--log" => flags.log = Some(path("file")?),
            "--remote" => flags.is_remote = true,
            "--computer" => flags.pairs = PairKind::Computer,
            "--browser" => flags.pairs = PairKind::Browser,
            "--help" | "-h" => return Ok((Command::Help, flags)),
            "--version" | "-V" => return Ok((Command::Version, flags)),
            word => words.push(word),
        }
    }
    let command = match words.as_slice() {
        ["serve"] => Command::Serve,
        ["status"] => Command::Status,
        ["stop"] => Command::Stop,
        ["pair"] => Command::Pair(flags.pairs),
        ["ssh-server"] => Command::SshServer(flags.pairs == PairKind::Computer),
        ["connect"] | ["connect", "on"] => Command::Connect,
        ["connect", "status"] => Command::ConnectStatus,
        ["connect", "off"] => Command::ConnectOff,
        ["mcp", "url"] => Command::McpUrl,
        ["service", "install"] => Command::Install,
        ["service"] | ["service", "status"] => Command::ServiceStatus,
        ["service", "restart"] => Command::Restart,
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
            if let Some(log) = &flags.log {
                return serve_into(log, &flags);
            }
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
            // First, also when it doesn't run: it could be about to.
            let paused = service::pause(&home()?, &data);
            if let Some((record, _)) = place::find(&data) {
                stop(&record, &data, false)?;
                println!("rcode stopped.");
            } else {
                println!("rcode isn't running as a server.");
            }
            match paused {
                Ok(true) => {
                    println!("It stays off until you open the app or run `rcode service restart`.")
                }
                Ok(false) => {}
                Err(error) => {
                    return Err(format!("It could start again on its own. {error}"));
                }
            }
        }
        Command::Pair(kind) => {
            let record = running(flags.data)?;
            let path = format!("/rcode/pair?kind={}", kind.name());
            print_pairing(&record.ask(Method::POST, &path)?, *kind)?;
        }
        Command::SshServer(pair) => {
            let data = data(flags.data)?;
            let record = place::Record::read(&data).ok_or("Run `rcode serve` first.")?;
            let response = record.ask(Method::POST, &format!("/rcode/ssh?pair={pair}"))?;
            println!("RCODE_SSH {response}");
        }
        Command::Connect => connect(&running(flags.data)?)?,
        Command::ConnectStatus => {
            let answer = running(flags.data)?.ask(Method::GET, "/rcode/connect")?;
            println!("{}", describe_connect(&read_connect(&answer)?));
        }
        Command::ConnectOff => {
            let record = running(flags.data)?;
            record.ask_within(T3_PATIENCE, Method::POST, "/rcode/connect/off")?;
            println!("T3 Connect is off.");
        }
        Command::McpUrl => {
            let data = data(flags.data)?;
            println!("{}", crate::remote::outside::describe_address(&data)?);
        }
        Command::Install => {
            let paths = place::paths(flags.data, flags.resources)?;
            service::install(&paths)?;
            println!("rcode starts on its own from now on, and is starting now.");
            if let Err(advice) = service::linger() {
                println!("{advice}");
            }
        }
        Command::ServiceStatus => {
            println!(
                "{}",
                service::describe(&home()?, &data(flags.data.clone())?)
            );
            match found(flags.data)? {
                Some((_, health)) => println!("{}", describe(&health)),
                None => println!("It isn't running now."),
            }
        }
        Command::Restart => {
            let data = data(flags.data)?;
            if !service::is_installed(&home()?, &data) {
                return Err("Install the service first, with `rcode service install`.".into());
            }
            // Before the server stops, so one that can't start again goes on.
            service::resume(&home()?, &data)?;
            if let Some((record, _)) = place::find(&data) {
                stop(&record, &data, true)?;
            }
            service::start(&home()?, &data)?;
            println!("rcode is starting again.");
        }
        Command::Uninstall => {
            service::uninstall(flags.data)?;
            println!("rcode doesn't start on its own anymore.");
        }
    }
    Ok(())
}

fn home() -> Result<PathBuf, String> {
    std::env::home_dir().ok_or_else(|| "This user has no home folder.".into())
}

/// Runs the server with a log in a file, for Windows' tasks, which can't say
/// where a program writes. It ends well when a server is there already, since
/// such a task looks every minute.
fn serve_into(log: &std::path::Path, flags: &Flags) -> Result<(), String> {
    let data = data(flags.data.clone())?;
    if Lock::take(&data)?.is_none() {
        return Ok(());
    }
    let log = place::open_log(log).map_err(|error| error.to_string())?;
    let errors = log.try_clone().map_err(|error| error.to_string())?;
    let program = place::program().ok_or("rcode can't find its own program.")?;
    let mut command = std::process::Command::new(program);
    command.arg("serve").arg("--data").arg(&data);
    if let Some(resources) = &flags.resources {
        command.arg("--resources").arg(resources);
    }
    if flags.is_remote {
        command.arg("--remote");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(place::NO_WINDOW);
    }
    let ended = command
        .stdin(std::process::Stdio::null())
        .stdout(log)
        .stderr(errors)
        .status()
        .map_err(|error| error.to_string())?;
    if ended.success() {
        Ok(())
    } else {
        Err(format!("rcode's server ended: {ended}"))
    }
}

fn data(given: Option<PathBuf>) -> Result<PathBuf, String> {
    // Any folder will do for the resources, since nothing is started here.
    Ok(place::paths(given, Some(PathBuf::from("/")))?.data)
}

fn found(given: Option<PathBuf>) -> Result<Option<(Record, Health)>, String> {
    Ok(place::find(&data(given)?))
}

fn running(given: Option<PathBuf>) -> Result<Record, String> {
    let (record, _) =
        found(given)?.ok_or("Start rcode first, with `rcode serve` or `rcode service install`.")?;
    Ok(record)
}

/// Turns T3 Connect on, and waits until this computer can be reached.
fn connect(record: &Record) -> Result<(), String> {
    println!(
        "The T3 Code apps signed in to your T3 Code account will be able to use rcode here, terminals included. The connection goes through T3 and Cloudflare."
    );
    let mut answer = record.ask_within(T3_PATIENCE, Method::POST, "/rcode/connect")?;
    let mut said = String::new();
    loop {
        let status = read_connect(&answer)?;
        let line = describe_connect(&status);
        match status["phase"]["kind"].as_str() {
            Some("online") => {
                println!("{line}");
                return Ok(());
            }
            Some("stopped") => return Err(line),
            Some("off") => return Err("T3 Connect was turned off.".into()),
            _ => {}
        }
        if line != said {
            println!("{line}");
            said = line;
        }
        std::thread::sleep(Duration::from_secs(1));
        answer = record.ask(Method::GET, "/rcode/connect")?;
    }
}

fn read_connect(answer: &str) -> Result<Value, String> {
    serde_json::from_str(answer).map_err(|error| error.to_string())
}

fn describe_connect(status: &Value) -> String {
    let phase = &status["phase"];
    let reason = phase["reason"].as_str().unwrap_or_default();
    match phase["kind"].as_str() {
        Some("signingIn") => {
            let url = phase["url"].as_str().unwrap_or_default();
            match phase["code"].as_str() {
                Some(code) => format!("Open {url} on any device and enter {code}"),
                None => "Waiting for the sign-in in the browser.".into(),
            }
        }
        Some("settingUp") => "Setting up the connection…".into(),
        Some("connecting") => "Connecting…".into(),
        Some("online") => format!(
            "T3 Connect is on, as {}. Apps connected: {}.",
            status["account"].as_str().unwrap_or("your T3 Code account"),
            status["apps"].as_array().map_or(0, |apps| {
                apps.iter().filter(|app| app["isConnected"] == true).count()
            })
        ),
        Some("retrying") => format!("Trying again. {reason}"),
        Some("stopped") => {
            format!("T3 Connect stopped. {reason} Run `rcode connect` to try again.")
        }
        _ => "T3 Connect is off.".into(),
    }
}

/// Asks the server to stop and waits until its data is free. One that is
/// replaced right away keeps its T3 Connect tunnel for the next.
pub fn stop(record: &Record, data: &std::path::Path, is_replaced: bool) -> Result<(), String> {
    record.ask(Method::POST, &format!("/rcode/stop?replaced={is_replaced}"))?;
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

fn print_pairing(answer: &str, kind: PairKind) -> Result<(), String> {
    let pairing: Value = serde_json::from_str(answer).map_err(|error| error.to_string())?;
    let links = pairing["links"].as_array().cloned().unwrap_or_default();
    if kind == PairKind::Browser {
        // It works without a network, and through a tunnel to a server.
        let (port, code) = (
            &pairing["port"],
            pairing["code"].as_str().unwrap_or_default(),
        );
        println!("Open rcode in a browser on this computer:");
        println!("  http://localhost:{port}/#token={code}");
        println!(
            "From another one, `ssh -L {port}:localhost:{port} <this computer>` makes that link work there."
        );
        if !links.is_empty() {
            println!("\nOr open one of these on any device, or scan the first:");
        }
    }
    let Some(first) = links.first().and_then(|link| link["url"].as_str()) else {
        if kind == PairKind::Browser {
            println!("\nIt works once, for five minutes.");
            return Ok(());
        }
        return Err("This computer isn't on a network others can reach it over.".into());
    };
    if kind == PairKind::Computer {
        println!("On the other computer, open Settings → Remote access → Add computer and paste:");
    } else {
        if kind == PairKind::Device {
            println!("Scan this with T3 Code's app:\n");
        }
        let code = QrCode::with_error_correction_level(first, EcLevel::L)
            .map_err(|error| error.to_string())?;
        println!("{}", code.render::<unicode::Dense1x2>().build());
        if kind == PairKind::Device {
            println!("Or open one of these there:");
        }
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
            Command::Pair(PairKind::Computer)
        );
        let browser = Command::Pair(PairKind::Browser);
        assert_eq!(read("pair --browser").unwrap().0, browser);
        assert_eq!(read("service restart").unwrap().0, Command::Restart);
        assert_eq!(read("service install").unwrap().0, Command::Install);
        for line in ["service", "service status"] {
            assert_eq!(read(line).unwrap().0, Command::ServiceStatus);
        }
        let (command, flags) = read("serve --log /srv/log").unwrap();
        assert_eq!(command, Command::Serve);
        assert_eq!(flags.log, Some("/srv/log".into()));
        assert_eq!(read("connect").unwrap().0, Command::Connect);
        assert_eq!(read("connect off").unwrap().0, Command::ConnectOff);
        assert_eq!(read("").unwrap().0, Command::Help);
    }

    #[test]
    fn says_how_t3_connect_is_doing() {
        let say = |phase: Value| {
            describe_connect(&serde_json::json!({
                "account": "me@example.com",
                "phase": phase,
                "apps": [{ "isConnected": true }, { "isConnected": false }],
            }))
        };
        assert_eq!(
            say(serde_json::json!({ "kind": "signingIn", "url": "https://a.b", "code": "AB" })),
            "Open https://a.b on any device and enter AB"
        );
        assert_eq!(
            say(serde_json::json!({ "kind": "online" })),
            "T3 Connect is on, as me@example.com. Apps connected: 1."
        );
        assert!(say(serde_json::json!({ "kind": "retrying", "reason": "Why." })).contains("Why."));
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
