//! Any CLI that lists and loads its conversations over ACP.
use super::{Environment, Session, Sessions, State, title_of};
use crate::{
    agents::{
        ProviderId,
        locate::locate,
        sessions::{acp::replay::replay, replay::Transcript},
    },
    cli::process,
};
use serde_json::{Value, json};
use std::{io::Write, path::Path, sync::atomic::AtomicBool, time::Duration};

const LIST_TIMEOUT: Duration = Duration::from_secs(45);
const LOAD_TIMEOUT: Duration = Duration::from_secs(90);
/// More pages than anyone has, for a CLI that never says it's done.
const MAX_PAGES: usize = 100;
/// The code of ACP for an account that isn't signed in.
const SIGNED_OUT: i64 = -32000;

#[derive(Debug, PartialEq)]
enum Failure {
    NotInstalled,
    SignedOut,
    Unsupported,
    Other,
}

impl Failure {
    fn of(error: &Value) -> Self {
        match error["code"].as_i64() {
            Some(SIGNED_OUT) => Self::SignedOut,
            Some(-32601) => Self::Unsupported,
            _ => Self::Other,
        }
    }
}

/// Asks a CLI one thing after another. `next` gets every answer, the one to
/// `initialize` first, and says what to ask then, or nothing to end.
fn converse(
    id: ProviderId,
    env: &Environment,
    folder: &Path,
    timeout: Duration,
    mut next: impl FnMut(&Value) -> Result<Option<(&'static str, Value)>, Failure>,
    mut update: impl FnMut(Value),
) -> Result<(), Failure> {
    let cancel = AtomicBool::new(false);
    let cli = locate(id, env, &cancel).ok_or(Failure::NotInstalled)?;
    let mut command = env.command(&cli.path);
    command.args(cli.handshake(id)).current_dir(folder);
    let initialize = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": 1,
        "clientCapabilities": {},
        "clientInfo": {"name": "rcode", "version": "0.1.0"},
    }});
    let mut request = 1;
    let mut pending = Vec::new();
    let mut result = Err(Failure::Other);
    process::run_with_stdout_limit(
        command,
        timeout,
        &cancel,
        Some(&format!("{initialize}\n")),
        0,
        |is_stdout, bytes, stdin| {
            if !is_stdout || request == 0 {
                return false;
            }
            let searched = pending.len();
            pending.extend_from_slice(bytes);
            let Some(last) = pending[searched..].iter().rposition(|byte| *byte == b'\n') else {
                return false;
            };
            let rest = pending.split_off(searched + last + 1);
            for line in std::mem::replace(&mut pending, rest).split(|byte| *byte == b'\n') {
                let Ok(message) = serde_json::from_slice::<Value>(line) else {
                    continue;
                };
                let mut send = |message: Value| {
                    if let Some(stdin) = stdin.as_mut() {
                        let _ = stdin.write_all(format!("{message}\n").as_bytes());
                    }
                };
                if message["method"] == "session/update" {
                    update(message["params"]["update"].clone());
                } else if message["method"].is_string() {
                    // rcode offers nothing here, and it can wait for an answer.
                    if !message["id"].is_null() {
                        send(json!({"jsonrpc": "2.0", "id": message["id"], "error": {
                            "code": -32601, "message": "Method not found",
                        }}));
                    }
                } else if message["id"] == request {
                    let answer = match message.get("error") {
                        Some(error) => Err(Failure::of(error)),
                        None => next(&message["result"]),
                    };
                    let (method, params) = match answer {
                        Ok(Some(question)) => question,
                        end => {
                            result = end.map(|_| ());
                            request = 0;
                            return true;
                        }
                    };
                    request += 1;
                    send(
                        json!({"jsonrpc": "2.0", "id": request, "method": method, "params": params}),
                    );
                }
            }
            false
        },
    );
    result
}

pub fn list(id: ProviderId, env: &Environment) -> Result<Sessions, String> {
    let mut sessions = Vec::new();
    let mut pages = 0;
    let result = converse(
        id,
        env,
        env.home(),
        LIST_TIMEOUT,
        |answer| {
            pages += 1;
            if pages == 1 {
                let about = &answer["agentCapabilities"];
                if about["loadSession"] != true || about["sessionCapabilities"]["list"].is_null() {
                    return Err(Failure::Unsupported);
                }
                return Ok(Some(("session/list", json!({}))));
            }
            let page = answer["sessions"].as_array().map_or(&[][..], Vec::as_slice);
            sessions.extend(page.iter().filter_map(session));
            let cursor = answer["nextCursor"].as_str();
            Ok(cursor
                .filter(|_| pages <= MAX_PAGES)
                .map(|cursor| ("session/list", json!({"cursor": cursor}))))
        },
        |_| {},
    );
    match result {
        Ok(()) => Ok(Sessions::found(sessions)),
        Err(Failure::NotInstalled) => Ok(Sessions::empty(State::NotInstalled)),
        Err(Failure::SignedOut) => Ok(Sessions::empty(State::SignedOut)),
        Err(Failure::Unsupported) => Ok(Sessions::empty(State::Unsupported)),
        Err(Failure::Other) => Err("The CLI didn't list its conversations. Try again.".into()),
    }
}

fn session(session: &Value) -> Option<Session> {
    let updated_at = session["updatedAt"]
        .as_str()
        .and_then(|time| chrono::DateTime::parse_from_rfc3339(time).ok())
        .map_or(0, |time| time.timestamp_millis());
    let id = session["sessionId"].as_str()?.to_owned();
    let mut found = Session::new(id, session["cwd"].as_str()?, updated_at);
    found.title = session["title"].as_str().and_then(title_of);
    Some(found)
}

pub fn read(
    id: ProviderId,
    env: &Environment,
    session: &str,
    folder: &str,
) -> Result<Transcript, String> {
    let folder = Path::new(folder);
    if !folder.is_absolute() || !folder.is_dir() {
        return Err("The folder of this conversation is gone.".into());
    }
    let mut updates = Vec::new();
    let mut is_open = false;
    let result = converse(
        id,
        env,
        folder,
        LOAD_TIMEOUT,
        |_| {
            Ok((!std::mem::replace(&mut is_open, true)).then(|| {
                let params = json!({"sessionId": session, "cwd": folder, "mcpServers": []});
                ("session/load", params)
            }))
        },
        |update| updates.push((None, update)),
    );
    match result {
        Ok(()) => Ok(replay(updates.into_iter())),
        Err(Failure::NotInstalled) => Err("Its CLI isn't installed.".into()),
        Err(Failure::SignedOut) => Err("Sign in to its CLI first.".into()),
        Err(_) => Err("The CLI couldn't open this conversation. Try again.".into()),
    }
}
