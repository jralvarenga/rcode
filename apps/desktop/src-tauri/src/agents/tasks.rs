//! Owns the latest setup task for each provider and streams bounded output.
use super::{
    Auth, ProviderId, Source,
    environment::{self, Environment, executable},
    keys,
    locate::{Cli, Flavor, locate, source},
    probe, process, sessions,
};
use crate::app::{AppHandle, State};
use crate::cli::stream::{self, Transcript};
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    SignIn,
    Install,
    Update,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Running,
    Succeeded,
    Failed,
    Cancelled,
    HandedOff,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTask {
    id: ProviderId,
    kind: Kind,
    status: Status,
    command: String,
    output: Vec<String>,
    url: Option<String>,
    message: Option<String>,
}

struct Entry {
    task: AgentTask,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct TaskState(Mutex<HashMap<ProviderId, Entry>>);

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn agent_tasks(state: State<'_, TaskState>) -> Vec<AgentTask> {
    state
        .0
        .lock()
        .unwrap()
        .values()
        .map(|entry| entry.task.clone())
        .collect()
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn cancel_agent_task(id: ProviderId, state: State<'_, TaskState>) {
    if let Some(entry) = state.0.lock().unwrap().get(&id)
        && entry.task.status == Status::Running
    {
        entry.cancel.store(true, Ordering::SeqCst);
    }
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn start_agent_task(
    id: ProviderId,
    kind: Kind,
    app: AppHandle,
) -> Result<AgentTask, String> {
    crate::app::async_runtime::spawn_blocking(move || start(id, kind, app))
        .await
        .map_err(|_| "Could not start the task. Try again.".to_owned())?
}

fn start(id: ProviderId, kind: Kind, app: AppHandle) -> Result<AgentTask, String> {
    let provider = id.definition();
    // Without the keys saved here, so signing in is always the person's own.
    let env = environment::get(false);
    let cli = locate(id, &env, &AtomicBool::new(false));
    let command = match kind {
        Kind::Install if cli.is_none() => provider.install.to_owned(),
        Kind::Install => return Err("The CLI is already installed. Refresh its status.".into()),
        Kind::SignIn => cli
            .as_ref()
            .map(|cli| cli.sign_in_command(id))
            .ok_or("Install the CLI before signing in.")?,
        Kind::Update => cli
            .as_ref()
            .and_then(|cli| cli.update_command(id))
            .ok_or("This installation cannot be updated here. Use its original installer.")?,
    };
    let task = AgentTask {
        id,
        kind,
        status: Status::Running,
        command,
        output: Vec::new(),
        url: None,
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
            return Err(
                "A task is already running for this provider. Cancel it or wait for it to finish."
                    .into(),
            );
        }
        entries.insert(
            id,
            Entry {
                task: task.clone(),
                cancel: cancel.clone(),
            },
        );
        let _ = app.emit("agent-task", &task);
    }
    let initial = task.clone();
    crate::app::async_runtime::spawn_blocking(move || {
        execute(app, initial, env, cli.as_ref(), cancel)
    });
    Ok(task)
}

fn task_command(task: &AgentTask, env: &Environment, cli: Option<&Cli>) -> Option<Command> {
    let provider = task.id.definition();
    match task.kind {
        Kind::SignIn => {
            let mut command = env.command(&cli?.path);
            command.args(provider.login);
            Some(command)
        }
        Kind::Install | Kind::Update => {
            if task.kind == Kind::Update
                && let Some(args) = cli?.update_args(task.id)
            {
                let mut command = env.command(&cli?.path);
                command.args(args);
                return Some(command);
            }
            if task.command.contains('|') {
                let mut command = env.command(Path::new("/bin/bash"));
                command.args(["-o", "pipefail", "-c", &task.command]);
                if task.id == ProviderId::Openai {
                    command.env("CODEX_NON_INTERACTIVE", "1");
                }
                Some(command)
            } else {
                let mut words = task.command.split_whitespace();
                let name = words.next()?;
                // The npm beside the CLI owns its folder. Another Node version's
                // npm would install a second copy instead of updating this one.
                let sibling = cli
                    .filter(|cli| source(&cli.path) == Source::Npm)
                    .and_then(|cli| cli.path.parent())
                    .map(|dir| dir.join(name))
                    .filter(|path| executable(path));
                let program = sibling.or_else(|| env.resolve(name))?;
                let mut command = env.command(&program);
                command.args(words);
                Some(command)
            }
        }
    }
}

fn publish(app: &AppHandle, task: &AgentTask) {
    if task.kind == Kind::Update && task.status != Status::Running {
        sessions::clear_known_flags();
    }
    let state = app.state::<TaskState>();
    let mut entries = state.0.lock().unwrap();
    if let Some(entry) = entries.get_mut(&task.id) {
        entry.task = task.clone();
        if entry.task.status != Status::Running && entry.cancel.load(Ordering::SeqCst) {
            entry.task.status = Status::Cancelled;
            entry.task.message = None;
        }
        let _ = app.emit("agent-task", &entry.task);
    }
}

fn execute(
    app: AppHandle,
    mut task: AgentTask,
    env: Environment,
    cli: Option<&Cli>,
    cancel: Arc<AtomicBool>,
) {
    if task.kind == Kind::SignIn && task.id.definition().login_asks {
        let args = task.id.definition().login;
        let result = handoff(&env, cli.map(|cli| cli.path.as_path()), args, &cancel);
        task.status = if result {
            Status::HandedOff
        } else {
            Status::Failed
        };
        if !result {
            task.message = Some(format!(
                "Could not open Terminal. Run {} in your terminal to sign in.",
                task.command
            ));
        }
        publish(&app, &task);
        return;
    }
    let timeout = Duration::from_secs(if task.kind == Kind::SignIn { 600 } else { 900 });
    let Some(command) = task_command(&task, &env, cli) else {
        let program = task.command.split_whitespace().next().unwrap_or_default();
        task.message = Some(format!(
            "{program} isn't installed. Install it, then try again."
        ));
        task.status = Status::Failed;
        publish(&app, &task);
        return;
    };
    let (capture, transcript) = stream::run(command, timeout, &cancel, |transcript| {
        show(&mut task, transcript);
        publish(&app, &task);
    });
    show(&mut task, &transcript);
    if cancel.load(Ordering::SeqCst) {
        task.status = Status::Cancelled;
    } else if capture.as_ref().is_some_and(process::Capture::success) {
        let verification = match task.kind {
            Kind::SignIn => verify_sign_in(probe::status_cancellable(task.id, &env, &cancel).auth),
            Kind::Install
                if locate(task.id, &keys::environment(task.id, true), &cancel).is_none() =>
            {
                Err(
                    "The installer finished, but rcode can't find the CLI. Open a new terminal to check it, then refresh.",
                )
            }
            Kind::Update
                if cli.is_some_and(|cli| cli.flavor != Flavor::Current)
                    && locate(task.id, &keys::environment(task.id, true), &cancel)
                        .is_none_or(|cli| cli.flavor != Flavor::Current) =>
            {
                Err(
                    "The updater finished, but the older CLI is still the one installed. Check its output.",
                )
            }
            _ => Ok(()),
        };
        match verification {
            Ok(()) => task.status = Status::Succeeded,
            Err(message) => {
                task.status = Status::Failed;
                task.message = Some(message.into());
            }
        }
    } else {
        task.status = Status::Failed;
        task.message = Some(
            if capture.is_some_and(|capture| capture.status.is_none()) {
                "It took too long, so rcode stopped it. Try again."
            } else {
                "The command failed. Check its output, then try again."
            }
            .into(),
        );
    }
    publish(&app, &task);
}

fn show(task: &mut AgentTask, transcript: &Transcript) {
    task.output.clone_from(&transcript.lines);
    if task.kind == Kind::SignIn {
        task.url.clone_from(&transcript.url);
    }
}

fn verify_sign_in(auth: Auth) -> Result<(), &'static str> {
    if auth == Auth::SignedOut {
        Err("Sign-in ended, but the CLI still reports you're signed out. Try again.")
    } else {
        Ok(())
    }
}

/// Opens a CLI in Terminal to sign in there. The script it runs never holds a
/// key: the terminal has the person's own environment.
#[cfg(target_os = "macos")]
fn handoff(env: &Environment, path: Option<&Path>, args: &[&str], cancel: &AtomicBool) -> bool {
    use std::{fs::OpenOptions, io::Write, os::unix::fs::OpenOptionsExt};
    let Some(path) = path else { return false };
    let mut random = [0; 16];
    if getrandom::fill(&mut random).is_err() {
        return false;
    }
    let script = std::env::temp_dir().join(format!(
        "rcode-sign-in-{:032x}.command",
        u128::from_ne_bytes(random)
    ));
    let quote = |s: &str| format!("'{}'", s.replace('\'', "'\\''"));
    let Ok(mut file) = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o700)
        .open(&script)
    else {
        return false;
    };
    if writeln!(
        file,
        "#!/bin/sh\nrm -f \"$0\"\n{} {}\n",
        quote(&path.to_string_lossy()),
        args.join(" ")
    )
    .is_err()
    {
        let _ = std::fs::remove_file(&script);
        return false;
    }
    drop(file);
    let mut command = env.command(Path::new("/usr/bin/open"));
    command.args(["-a", "Terminal"]).arg(&script);
    let ok = process::run(command, Duration::from_secs(15), cancel, None, |_, _, _| {
        false
    })
    .is_some_and(|capture| capture.success());
    if !ok {
        let _ = std::fs::remove_file(&script);
    }
    ok
}

#[cfg(not(target_os = "macos"))]
fn handoff(_: &Environment, _: Option<&Path>, _: &[&str], _: &AtomicBool) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    #[test]
    fn exit_zero_signed_out_and_cancel() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("rcode-agent-fixture-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("claude");
        std::fs::write(
            &path,
            r#"#!/bin/sh
case "$*" in
  "--version") echo '2.1.354 (Claude Code)' ;;
  "auth status --json") echo '{"loggedIn":false}'; exit 1 ;;
  "auth login") exit 0 ;;
  *) sleep 60 ;;
esac
"#,
        )
        .unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        let env = Environment::fixture(&root);
        let cancel = AtomicBool::new(false);
        let task = AgentTask {
            id: ProviderId::Claude,
            kind: Kind::SignIn,
            status: Status::Running,
            command: "claude auth login".into(),
            output: Vec::new(),
            url: None,
            message: None,
        };
        let cli = locate(ProviderId::Claude, &env, &cancel).unwrap();
        let command = task_command(&task, &env, Some(&cli)).unwrap();
        assert!(
            process::run(command, Duration::from_secs(1), &cancel, None, |_, _, _| {
                false
            })
            .unwrap()
            .success()
        );
        assert!(verify_sign_in(probe::status_cancellable(task.id, &env, &cancel).auth).is_err());
        let command = env.command(&path);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(100));
                cancel.store(true, Ordering::SeqCst);
            });
            assert!(
                !process::run(command, Duration::from_secs(5), &cancel, None, |_, _, _| {
                    false
                })
                .unwrap()
                .success()
            );
        });
        std::fs::remove_dir_all(root).unwrap();
    }
}
