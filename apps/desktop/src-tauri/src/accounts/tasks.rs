//! Runs a host's own sign-in and install commands and reports their progress.
use super::{Auth, HostId, status};
use crate::app::{AppHandle, State};
use crate::cli::{
    environment::{self, Environment},
    process::Capture,
    stream::{self, Transcript},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::Path,
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

const EVENT: &str = "account-task";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    SignIn,
    Install,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Running,
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountTask {
    id: HostId,
    kind: Kind,
    status: Status,
    command: String,
    output: Vec<String>,
    /// Where to finish signing in.
    url: Option<String>,
    /// The one-time code that page asks for.
    code: Option<String>,
    message: Option<String>,
}

struct Entry {
    task: AccountTask,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct TaskState(Mutex<HashMap<HostId, Entry>>);

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn account_tasks(state: State<'_, TaskState>) -> Vec<AccountTask> {
    let entries = state.0.lock().unwrap();
    entries.values().map(|entry| entry.task.clone()).collect()
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn cancel_account_task(id: HostId, state: State<'_, TaskState>) {
    if let Some(entry) = state.0.lock().unwrap().get(&id)
        && entry.task.status == Status::Running
    {
        entry.cancel.store(true, Ordering::SeqCst);
    }
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn start_account_task(
    id: HostId,
    kind: Kind,
    app: AppHandle,
) -> Result<AccountTask, String> {
    super::blocking(move || start(id, kind, app)).await
}

fn start(id: HostId, kind: Kind, app: AppHandle) -> Result<AccountTask, String> {
    let host = id.definition();
    let env = environment::get(false);
    let command = task_command(id, kind, &env)?;
    let task = AccountTask {
        id,
        kind,
        status: Status::Running,
        command: match kind {
            Kind::SignIn => host.sign_in_command(),
            Kind::Install => host.install.to_owned(),
        },
        output: Vec::new(),
        url: None,
        code: None,
        message: None,
    };
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let state = app.state::<TaskState>();
        let mut entries = state.0.lock().unwrap();
        if entries
            .get(&id)
            .is_some_and(|entry| entry.task.status == Status::Running)
        {
            return Err("This is already running. Cancel it or wait for it to finish.".into());
        }
        entries.insert(
            id,
            Entry {
                task: task.clone(),
                cancel: cancel.clone(),
            },
        );
        let _ = app.emit(EVENT, &task);
    }
    let running = task.clone();
    crate::app::async_runtime::spawn_blocking(move || {
        execute(&app, running, command, &env, &cancel)
    });
    Ok(task)
}

fn task_command(id: HostId, kind: Kind, env: &Environment) -> Result<Command, String> {
    let host = id.definition();
    let path = id.executable(env);
    match (kind, path) {
        (Kind::SignIn, None) => Err(format!("Install {} before signing in.", host.binary)),
        (Kind::SignIn, Some(_)) if id.self_hosted().is_some() => {
            Err("Sign in through the CLI in your terminal, then refresh Accounts.".into())
        }
        (Kind::SignIn, Some(_)) if host.login.is_empty() => {
            Err("Connect it in the 1Password app, under Settings → Developer.".into())
        }
        (Kind::SignIn, Some(path)) => {
            let mut command = env.command(&path);
            command
                .args(host.login)
                .env("GH_NO_UPDATE_NOTIFIER", "1")
                // `az login` would otherwise wait for a subscription to be
                // picked in a terminal it doesn't have.
                .env("AZURE_CORE_LOGIN_EXPERIENCE_V2", "off");
            Ok(command)
        }
        // `az` without its azure-devops extension: the install adds it.
        (Kind::Install, Some(path))
            if id == HostId::Azure && !status::has_azure_extension(env, &path) =>
        {
            let mut command = env.command(&path);
            command.args(
                status::AZURE_EXTENSION_INSTALL
                    .split_whitespace()
                    .skip(1)
                    .chain(["--only-show-errors"]),
            );
            Ok(command)
        }
        (Kind::Install, Some(_)) => Err(format!(
            "{} is already installed. Refresh the list.",
            host.binary
        )),
        (Kind::Install, None) if host.install.contains("&&") && env.resolve("brew").is_none() => {
            Err(format!(
                "Installing {} needs Homebrew. Get it from brew.sh, or install the CLI another way and refresh.",
                host.binary
            ))
        }
        (Kind::Install, None) if host.install.contains(['|', '&']) => {
            let mut command = env.command(Path::new("/bin/bash"));
            command.args(["-o", "pipefail", "-c", host.install]);
            Ok(command)
        }
        (Kind::Install, None) => {
            let mut words = host.install.split_whitespace();
            let program = words.next().unwrap_or_default();
            let path = env.resolve(program).ok_or_else(|| {
                format!("Installing {} needs Homebrew. Get it from brew.sh, or install the CLI another way and refresh.", host.binary)
            })?;
            let mut command = env.command(&path);
            command.args(words);
            Ok(command)
        }
    }
}

fn publish(app: &AppHandle, task: &AccountTask) {
    let state = app.state::<TaskState>();
    let mut entries = state.0.lock().unwrap();
    if let Some(entry) = entries.get_mut(&task.id) {
        entry.task = task.clone();
        let _ = app.emit(EVENT, &entry.task);
    }
}

fn execute(
    app: &AppHandle,
    mut task: AccountTask,
    command: Command,
    env: &Environment,
    cancel: &AtomicBool,
) {
    let timeout = Duration::from_secs(900);
    let (capture, transcript) = stream::run(command, timeout, cancel, |transcript| {
        show(&mut task, transcript);
        publish(app, &task);
    });
    show(&mut task, &transcript);
    if cancel.load(Ordering::SeqCst) {
        task.status = Status::Cancelled;
    } else if let Err(message) = outcome(&task, capture.as_ref(), env) {
        task.status = Status::Failed;
        task.message = Some(message);
    } else {
        task.status = Status::Succeeded;
    }
    publish(app, &task);
}

fn show(task: &mut AccountTask, transcript: &Transcript) {
    task.output.clone_from(&transcript.lines);
    if task.kind == Kind::SignIn {
        task.url.clone_from(&transcript.url);
        task.code = transcript
            .lines
            .iter()
            .rev()
            .find_map(|line| one_time_code(line));
    }
}

/// Finds a device code such as `ABCD-1234`.
fn one_time_code(line: &str) -> Option<String> {
    line.split(|c: char| !c.is_ascii_alphanumeric() && c != '-')
        .find(|word| {
            word.len() == 9
                && word.char_indices().all(|(index, c)| {
                    if index == 4 {
                        c == '-'
                    } else {
                        c.is_ascii_uppercase() || c.is_ascii_digit()
                    }
                })
        })
        .map(str::to_owned)
}

/// Checks that the command really did its job: an exit code alone doesn't.
fn outcome(task: &AccountTask, capture: Option<&Capture>, env: &Environment) -> Result<(), String> {
    let binary = task.id.definition().binary;
    let Some(capture) = capture else {
        return Err(format!("{binary} couldn't start. Try again."));
    };
    if capture.status.is_none() {
        return Err("It took too long, so rcode stopped it. Try again.".into());
    }
    if !capture.success() {
        return Err("The command failed. Check its output, then try again.".into());
    }
    match task.kind {
        Kind::SignIn => match status::read(task.id, env).auth {
            Auth::SignedIn => Ok(()),
            Auth::SignedOut => Err(format!(
                "Sign-in ended, but {binary} still says you're signed out. Try again."
            )),
            Auth::Unknown => Err(format!(
                "Sign-in ended, but {binary} didn't say who is signed in. Check again in a moment."
            )),
        },
        Kind::Install if task.id.executable(&environment::get(true)).is_none() => Err(format!(
            "The installer finished, but rcode can't find {binary}. Check it in a new terminal, then refresh."
        )),
        Kind::Install if task.id == HostId::Azure && !status::read(task.id, &environment::get(false)).installed => Err(
            "The installer finished, but az still has no azure-devops extension. Check it in a new terminal, then refresh.".into()
        ),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_device_codes() {
        for line in [
            "! First copy your one-time code: AB12-CD34",
            "! One-time code (AB12-CD34) copied to clipboard",
        ] {
            assert_eq!(one_time_code(line).as_deref(), Some("AB12-CD34"));
        }
        for line in ["Open https://github.com/login/device", "one-time", ""] {
            assert_eq!(one_time_code(line), None);
        }
    }

    #[cfg(unix)]
    #[test]
    fn needs_the_cli_to_sign_in_and_homebrew_to_install() {
        let root = std::env::temp_dir().join(format!("rcode-no-cli-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let env = Environment::fixture(&root);
        let error = |id, kind| task_command(id, kind, &env).err().unwrap_or_default();
        assert!(error(HostId::Gitlab, Kind::SignIn).contains("Install glab"));
        assert!(error(HostId::Gitlab, Kind::Install).contains("Homebrew"));
        assert_eq!(error(HostId::Origin, Kind::Install), "");
        assert!(error(HostId::Azure, Kind::SignIn).contains("Install az"));
        assert!(error(HostId::Azure, Kind::Install).contains("Homebrew"));
        std::fs::remove_dir_all(root).unwrap();
    }
}
