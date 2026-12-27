//! Read-only version/auth probes and prompt-free protocol initialization.
use super::{
    Account, AgentStatus, Auth, ProviderId,
    environment::{self, Environment},
    locate::{Cli, Flavor, locate, source},
    process::{self, Capture},
};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    io::Write,
    path::Path,
    sync::atomic::AtomicBool,
    time::{Duration, Instant},
};

const PROBE_TIMEOUT: Duration = Duration::from_secs(15);

pub(super) fn run(
    env: &Environment,
    path: &Path,
    args: &[&str],
    cancel: &AtomicBool,
) -> Option<Capture> {
    let mut command = env.command(path);
    command.args(args);
    process::run(command, PROBE_TIMEOUT, cancel, None, |_, _, _| false)
        .filter(|output| output.status.is_some())
}

fn field(value: &Value, key: &str) -> Option<String> {
    value[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn account(email: Option<String>, plan: Option<String>) -> Option<Account> {
    Some(Account { email, plan })
}

fn bool_auth(value: Option<bool>) -> Auth {
    match value {
        Some(true) => Auth::SignedIn,
        Some(false) => Auth::SignedOut,
        None => Auth::Unknown,
    }
}

fn parse_claude(value: &Value) -> (Auth, Option<Account>) {
    let auth = bool_auth(value["loggedIn"].as_bool());
    (
        auth,
        if auth == Auth::SignedIn {
            account(field(value, "email"), field(value, "subscriptionType"))
        } else {
            None
        },
    )
}

fn parse_cursor(status: &Value, about: &Value) -> (Auth, Option<Account>) {
    let auth = bool_auth(status["isAuthenticated"].as_bool());
    (
        auth,
        if auth == Auth::SignedIn {
            account(
                field(&status["userInfo"], "email").or_else(|| field(about, "userEmail")),
                field(about, "subscriptionTier"),
            )
        } else {
            None
        },
    )
}

fn parse_codex(value: &Value) -> (Auth, Option<Account>) {
    match value["account"]["type"].as_str() {
        Some("chatgpt") => (
            Auth::SignedIn,
            account(
                field(&value["account"], "email"),
                field(&value["account"], "planType"),
            ),
        ),
        Some("apiKey") => (Auth::SignedIn, account(None, Some("API key".into()))),
        _ if value.get("account").is_some_and(Value::is_null)
            && value["requiresOpenaiAuth"] == true =>
        {
            (Auth::SignedOut, None)
        }
        _ => (Auth::Unknown, None),
    }
}

fn codex_fallback(text: &str, code: Option<i32>) -> Auth {
    if code == Some(0)
        && text
            .lines()
            .any(|line| line.trim().starts_with("Logged in using "))
    {
        Auth::SignedIn
    } else if code == Some(1) && text.lines().any(|line| line.trim() == "Not logged in") {
        Auth::SignedOut
    } else {
        Auth::Unknown
    }
}

fn grok_auth(text: &str) -> Auth {
    if text.contains("You are not authenticated.") {
        Auth::SignedOut
    } else if text.lines().any(|line| {
        let line = line.trim();
        line == "You are using XAI_API_KEY."
            || line == "You are authenticated via deployment key."
            || line == "You are authenticated via XAI_API_KEY (environment variable)."
            || line.starts_with("You are logged in with ")
    }) {
        Auth::SignedIn
    } else {
        Auth::Unknown
    }
}

/// `agy login --status` exits 1 for "signed out" and for its own errors.
fn agy_auth(text: &str, code: Option<i32>) -> Auth {
    let text = text.to_lowercase();
    let failed = ["unknown", "flag", "usage:", "error", "failed"]
        .iter()
        .any(|word| text.contains(word));
    match code {
        Some(0) => Auth::SignedIn,
        Some(1) if !failed => Auth::SignedOut,
        _ => Auth::Unknown,
    }
}

fn json_output(output: Option<Capture>) -> Value {
    output
        .and_then(|output| serde_json::from_slice(&output.stdout).ok())
        .unwrap_or(Value::Null)
}

pub(super) fn version(text: &str) -> Option<String> {
    text.split_whitespace().find_map(|token| {
        let token = token
            .trim_matches(|c: char| matches!(c, '(' | ')' | '[' | ']' | ','))
            .trim_start_matches("agy_acp_server_")
            .trim_start_matches('v');
        let base = token.split(['-', '+']).next()?;
        let parts: Vec<_> = base.split('.').collect();
        (parts.len() == 3
            && parts
                .iter()
                .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit())))
        .then(|| token.to_owned())
    })
}

pub(super) fn empty_status(id: ProviderId) -> AgentStatus {
    let provider = id.definition();
    AgentStatus {
        id,
        installed: false,
        path: None,
        version: None,
        latest_version: None,
        update_available: false,
        auth: Auth::Unknown,
        account: None,
        install_command: provider.install.into(),
        sign_in_command: provider.sign_in_command(),
        update_command: None,
        source: None,
        edits_without_asking: false,
        message: None,
    }
}

pub(super) fn status(id: ProviderId, env: &Environment) -> AgentStatus {
    status_cancellable(id, env, &AtomicBool::new(false))
}

pub(super) fn status_cancellable(
    id: ProviderId,
    env: &Environment,
    cancel: &AtomicBool,
) -> AgentStatus {
    let mut result = empty_status(id);
    let Some(cli) = locate(id, env, cancel) else {
        if env.shell_failed {
            result.message = Some("Couldn't read your login shell, so a CLI installed in an unusual place may be missed. Refresh to try again.".into());
        }
        return result;
    };
    let path = cli.path.clone();
    result.installed = true;
    result.path = Some(path.to_string_lossy().into_owned());
    result.source = Some(source(&path));
    result.sign_in_command = cli.sign_in_command(id);
    result.update_command = cli.update_command(id);
    result.edits_without_asking = cli.flavor == Flavor::LegacyAgent;
    result.version = cli.version.clone().or_else(|| {
        run(env, &path, &["--version"], cancel)
            .filter(Capture::success)
            .and_then(|output| version(&output.combined()))
    });
    let mut update_check_failed = false;
    let (auth, account) = match id {
        ProviderId::Claude => parse_claude(&json_output(run(
            env,
            &path,
            &["auth", "status", "--json"],
            cancel,
        ))),
        ProviderId::Openai => {
            if let Some(value) = exchange(
                id,
                env,
                &cli,
                Some(("account/read", json!({}))),
                PROBE_TIMEOUT,
                cancel,
            ) {
                parse_codex(&value)
            } else {
                let auth = run(env, &path, &["login", "status"], cancel)
                    .map(|output| {
                        codex_fallback(&output.combined(), output.status.and_then(|s| s.code()))
                    })
                    .unwrap_or(Auth::Unknown);
                (auth, None)
            }
        }
        ProviderId::Grok if cli.flavor == Flavor::LegacyAgent => {
            let about = json_output(run(env, &path, &["about", "--format", "json"], cancel));
            result.version = field(&about, "cliVersion").or(result.version);
            let status = json_output(run(env, &path, &["status", "--format", "json"], cancel));
            parse_cursor(&status, &about)
        }
        ProviderId::Grok if cli.flavor == Flavor::LegacyGrok => {
            let auth = run(env, &path, &["models"], cancel)
                .map(|output| grok_auth(&output.combined()))
                .unwrap_or(Auth::Unknown);
            (auth, None)
        }
        ProviderId::Grok => {
            let update = json_output(run(env, &path, &["update", "--check", "--json"], cancel));
            result.version = field(&update, "currentVersion").or(result.version);
            result.latest_version = field(&update, "latestVersion");
            update_check_failed =
                !update["error"].is_null() || update["updateAvailable"].as_bool().is_none();
            result.update_available = !update_check_failed && update["updateAvailable"] == true;
            let auth = run(env, &path, &["models"], cancel)
                .map(|output| grok_auth(&output.combined()))
                .unwrap_or(Auth::Unknown);
            (auth, None)
        }
        ProviderId::Antigravity => (
            run(env, &path, &["login", "--status"], cancel)
                .map(|output| agy_auth(&output.combined(), output.status.and_then(|s| s.code())))
                .unwrap_or(Auth::Unknown),
            None,
        ),
        ProviderId::Gemini => (Auth::Unknown, None),
    };
    if cli.flavor != Flavor::Current {
        result.update_available = true;
    }
    result.auth = auth;
    result.account = account;
    result.message = if id == ProviderId::Gemini {
        Some(
            "Gemini CLI has no way to check sign-in from outside. Open it to see your account."
                .into(),
        )
    } else if result.version.is_none() {
        Some("Couldn't read its version. Run it once in your terminal, then refresh.".into())
    } else if auth == Auth::Unknown {
        Some("Couldn't check sign-in. Run it once in your terminal, then refresh.".into())
    } else if cli.flavor != Flavor::Current {
        Some(match cli.flavor {
            Flavor::LegacyAgent => "This is the older Cursor CLI. Updating moves it to Grok Build 2, which also takes over the agent, grok and cursor-agent commands.",
            _ => "This is the older Grok CLI. Updating moves it to Grok Build 2, which adds models from other providers.",
        }.into())
    } else if update_check_failed {
        Some("Could not check for CLI updates. Try refreshing or checking in your terminal.".into())
    } else {
        None
    };
    result
}

/// The reply to our request: its result, or `Err` when the CLI refused it.
/// `None` is any other message.
fn response(line: &[u8], id: ProviderId, request_id: i64) -> Option<Result<Value, ()>> {
    let value: Value = serde_json::from_slice(line).ok()?;
    if id == ProviderId::Claude {
        (value["type"] == "control_response"
            && value["response"]["request_id"] == *request_id.to_string())
        .then(|| {
            (value["response"]["subtype"] == "success")
                .then(|| value["response"].clone())
                .ok_or(())
        })
    } else if value["id"] == request_id && value.get("method").is_none() {
        Some(
            value
                .get("result")
                .filter(|result| result.is_object())
                .cloned()
                .ok_or(()),
        )
    } else {
        None
    }
}

/// Opens the CLI's agent protocol and returns its first reply, or the reply to
/// `follow_up`, a method and its parameters. Never sends a prompt.
pub(super) fn exchange(
    id: ProviderId,
    env: &Environment,
    cli: &Cli,
    follow_up: Option<(&str, Value)>,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Option<Value> {
    exchange_in(None, id, env, cli, follow_up, timeout, cancel)
}

/// The same, with the CLI started in a folder, since what it offers can
/// depend on the project.
pub(super) fn exchange_in(
    folder: Option<&Path>,
    id: ProviderId,
    env: &Environment,
    cli: &Cli,
    follow_up: Option<(&str, Value)>,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Option<Value> {
    let initial = match id {
        ProviderId::Openai => {
            json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"rcode","title":"rcode","version":"0.1.0"}}})
        }
        ProviderId::Claude => {
            json!({"type":"control_request","request_id":"1","request":{"subtype":"initialize"}})
        }
        _ => {
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{},"clientInfo":{"name":"rcode","version":"0.1.0"}}})
        }
    };
    let follow_up = follow_up.map(|(method, params)| {
        if id == ProviderId::Claude {
            let mut request = params;
            request["subtype"] = method.into();
            let message = json!({"type":"control_request","request_id":"2","request":request});
            return format!("{message}\n");
        }
        let request = json!({"jsonrpc":"2.0","id":2,"method":method,"params":params});
        if id == ProviderId::Openai {
            format!("{}\n{request}\n", json!({"method":"initialized"}))
        } else {
            format!("{request}\n")
        }
    });
    let mut command = env.command(&cli.path);
    command.args(cli.handshake(id));
    if let Some(folder) = folder {
        command.current_dir(folder);
    }
    let mut pending = Vec::new();
    let mut request_id = 1;
    let mut result = None;
    process::run(
        command,
        timeout,
        cancel,
        Some(&format!("{initial}\n")),
        |stdout, bytes, stdin| {
            if !stdout || result.is_some() {
                return false;
            }
            pending.extend_from_slice(bytes);
            while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
                let line: Vec<_> = pending.drain(..=end).collect();
                if let Some(value) = response(&line, id, request_id) {
                    let Ok(value) = value else { return true };
                    let Some(request) = follow_up.as_ref().filter(|_| request_id == 1) else {
                        result = Some(value);
                        return true;
                    };
                    request_id = 2;
                    if let Some(stdin) = stdin {
                        let _ = stdin.write_all(request.as_bytes());
                    }
                    return false;
                }
            }
            if pending.len() > 8 * 1024 * 1024 {
                pending.clear();
            }
            false
        },
    );
    result
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionResult {
    ok: bool,
    protocol: &'static str,
    elapsed_ms: u128,
    message: Option<String>,
}

impl ConnectionResult {
    pub fn failed(id: ProviderId, elapsed_ms: u128) -> Self {
        Self {
            ok: false,
            protocol: id.definition().protocol,
            elapsed_ms,
            message: Some(
                "The CLI didn't complete the handshake. Install it, sign in or update it, then test again."
                    .into(),
            ),
        }
    }
}

pub fn test_connection(id: ProviderId) -> ConnectionResult {
    let started = Instant::now();
    let env = environment::get(false);
    let cancel = AtomicBool::new(false);
    let ok = locate(id, &env, &cancel).is_some_and(|cli| {
        exchange(id, &env, &cli, None, Duration::from_secs(30), &cancel).is_some()
    });
    let elapsed_ms = started.elapsed().as_millis();
    if ok {
        ConnectionResult {
            ok,
            protocol: id.definition().protocol,
            elapsed_ms,
            message: None,
        }
    } else {
        ConnectionResult::failed(id, elapsed_ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn auth_parsers() {
        assert_eq!(parse_claude(&json!({"loggedIn":true})).0, Auth::SignedIn);
        assert_eq!(parse_claude(&json!({"loggedIn":false})).0, Auth::SignedOut);
        assert_eq!(parse_claude(&Value::Null).0, Auth::Unknown);
        assert_eq!(
            parse_cursor(&json!({"isAuthenticated":true}), &Value::Null).0,
            Auth::SignedIn
        );
        assert_eq!(
            parse_cursor(&json!({"isAuthenticated":false}), &Value::Null).0,
            Auth::SignedOut
        );
        assert_eq!(parse_cursor(&Value::Null, &Value::Null).0, Auth::Unknown);
        assert_eq!(
            parse_codex(&json!({"account":{"type":"chatgpt"}})).0,
            Auth::SignedIn
        );
        assert_eq!(
            parse_codex(&json!({"account":{"type":"apiKey"}}))
                .1
                .unwrap()
                .plan
                .as_deref(),
            Some("API key")
        );
        assert_eq!(
            parse_codex(&json!({"account":null,"requiresOpenaiAuth":true})).0,
            Auth::SignedOut
        );
        assert_eq!(
            parse_codex(&json!({"account":null,"requiresOpenaiAuth":false})).0,
            Auth::Unknown
        );
        assert_eq!(parse_codex(&Value::Null).0, Auth::Unknown);
        assert_eq!(
            codex_fallback("Logged in using ChatGPT", Some(0)),
            Auth::SignedIn
        );
        assert_eq!(codex_fallback("Not logged in", Some(1)), Auth::SignedOut);
        assert_eq!(codex_fallback("corrupt", Some(0)), Auth::Unknown);
        assert_eq!(grok_auth("You are not authenticated."), Auth::SignedOut);
        assert_eq!(grok_auth("random output"), Auth::Unknown);
        assert_eq!(
            grok_auth("You are authenticated via deployment key."),
            Auth::SignedIn
        );
        assert_eq!(agy_auth("", Some(0)), Auth::SignedIn);
        assert_eq!(agy_auth("Not signed in", Some(1)), Auth::SignedOut);
        assert_eq!(agy_auth("unknown flag: --status", Some(1)), Auth::Unknown);
    }
    #[test]
    fn versions() {
        assert_eq!(version("2.1.354 (Claude Code)").as_deref(), Some("2.1.354"));
        assert_eq!(version("codex-cli 0.177.4").as_deref(), Some("0.177.4"));
        assert_eq!(
            version("2026.11.22-e9042b2").as_deref(),
            Some("2026.11.22-e9042b2")
        );
        assert_eq!(
            version("grok 1.0.116 (hash) [stable]").as_deref(),
            Some("1.0.116")
        );
        assert_eq!(version("invalid"), None);
    }
    #[test]
    fn interleaved_notifications() {
        assert!(
            response(
                br#"{"method":"account/updated","params":{}}"#,
                ProviderId::Openai,
                2
            )
            .is_none()
        );
        assert!(response(br#"{"id":1,"result":{}}"#, ProviderId::Openai, 2).is_none());
        assert_eq!(
            response(br#"{"id":2,"error":{}}"#, ProviderId::Openai, 2),
            Some(Err(()))
        );
        assert!(
            response(
                br#"{"id":2,"result":{"account":null}}"#,
                ProviderId::Openai,
                2
            )
            .is_some()
        );
        assert!(
            response(
                br#"{"type":"control_response","response":{"request_id":"1","subtype":"success"}}"#,
                ProviderId::Claude,
                1
            )
            .is_some()
        );
    }
    #[test]
    #[ignore]
    fn live_status_and_handshakes() {
        for provider in &super::super::PROVIDERS {
            let mut state = status(provider.id, &environment::get(false));
            if let Some(account) = &mut state.account {
                account.email = account.email.as_ref().map(|_| "***".into());
            }
            println!("{state:?} {:?}", test_connection(provider.id));
        }
    }
}
