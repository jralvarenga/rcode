//! Read-only version/auth probes and prompt-free protocol initialization.
use super::{
    Account, AgentStatus, Auth, ProviderId,
    environment::Environment,
    keys::{self, CODEX_KEY},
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
const API_KEY: &str = "API key";
const FREE_MODELS: &str = "Free models";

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

/// `opencode auth list`, which has one line for each model provider. It works
/// without any, with the free models.
fn opencode_auth(text: &str) -> (Auth, Option<Account>) {
    let text = text.trim();
    if text.is_empty() {
        return (Auth::Unknown, None);
    }
    let plan = if text.contains("No authenticated integrations") {
        FREE_MODELS.to_owned()
    } else {
        let name = |line: &str| line.split("  ").next().unwrap_or(line).trim().to_owned();
        let mut names: Vec<_> = text.lines().map(name).filter(|n| !n.is_empty()).collect();
        names.dedup();
        names.truncate(4);
        names.join(", ")
    };
    (Auth::SignedIn, account(None, Some(plan)))
}

fn parse_copilot(value: &Value) -> (Auth, Option<Account>) {
    let auth = bool_auth(value["isAuthenticated"].as_bool());
    let has_token = matches!(value["authType"].as_str(), Some("env" | "token"));
    let account = Account {
        email: field(value, "login"),
        plan: has_token.then(|| API_KEY.into()),
    };
    (auth, (auth == Auth::SignedIn).then_some(account))
}

/// `fx status --json` names what it signs in with, or says it's `missing`.
fn parse_fx(value: &Value) -> (Auth, Option<Account>) {
    match value["auth"].as_str() {
        Some("missing") => (Auth::SignedOut, None),
        Some(source) => {
            let plan = source.ends_with("_API_KEY").then(|| API_KEY.to_owned());
            (Auth::SignedIn, account(None, plan))
        }
        None => (Auth::Unknown, None),
    }
}

/// `kiro-cli whoami` answers `null` when signed out, with more lines after it.
fn kiro_auth(text: &str) -> (Auth, Option<Account>) {
    let mut values = serde_json::Deserializer::from_str(text).into_iter::<Value>();
    let Some(Ok(value)) = values.next() else {
        return (Auth::Unknown, None);
    };
    if value.get("account").is_some_and(Value::is_null) {
        return (Auth::SignedOut, None);
    }
    let Some(kind) = field(&value, "accountType") else {
        return (Auth::Unknown, None);
    };
    let plan = if kind == "ApiKey" {
        API_KEY.into()
    } else {
        kind
    };
    (Auth::SignedIn, account(field(&value, "email"), Some(plan)))
}

/// Pi and Muse only list the models the person can use, so having any is
/// being signed in. `providers` names who they're from.
fn models_auth(models: Option<&Value>, providers: bool) -> (Auth, Option<Account>) {
    let Some(models) = models.and_then(|value| value["models"].as_array()) else {
        return (Auth::Unknown, None);
    };
    if models.is_empty() {
        return (Auth::SignedOut, None);
    }
    let mut names: Vec<_> = models
        .iter()
        .filter_map(|model| model["provider"].as_str())
        .collect();
    names.sort_unstable();
    names.dedup();
    let plan = (providers && names.len() <= 4).then(|| names.join(", "));
    (Auth::SignedIn, account(None, plan))
}

fn json_output(output: Option<Capture>) -> Value {
    output
        .and_then(|output| serde_json::from_slice(&output.stdout).ok())
        .unwrap_or(Value::Null)
}

pub(super) fn version(text: &str) -> Option<String> {
    text.split_whitespace().find_map(|token| {
        let token = token
            .trim_matches(|c: char| matches!(c, '(' | ')' | '[' | ']' | ',' | '.'))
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
        // Without `--standalone` it leaves a server running.
        ProviderId::Opencode => run(env, &path, &["auth", "list", "--standalone"], cancel)
            .filter(Capture::success)
            .map(|output| opencode_auth(&String::from_utf8_lossy(&output.stdout)))
            .unwrap_or((Auth::Unknown, None)),
        ProviderId::Copilot => ask_copilot(env, &path, "auth.getStatus", PROBE_TIMEOUT, cancel)
            .map_or((Auth::Unknown, None), |value| parse_copilot(&value)),
        ProviderId::Fx => parse_fx(&json_output(run(env, &path, &["status", "--json"], cancel))),
        ProviderId::Kiro => run(env, &path, &["whoami", "--format", "json"], cancel)
            .map(|output| kiro_auth(&String::from_utf8_lossy(&output.stdout)))
            .unwrap_or((Auth::Unknown, None)),
        ProviderId::Pi => models_auth(pi_models(env, &path, PROBE_TIMEOUT, cancel).as_ref(), true),
        ProviderId::Muse => models_auth(
            muse_models(env, &path, PROBE_TIMEOUT, cancel).as_ref(),
            false,
        ),
    };
    let (auth, account) = with_key(id, env, &cli, cancel, (auth, account));
    if cli.flavor != Flavor::Current {
        result.update_available = true;
    }
    result.auth = auth;
    result.account = account;
    let is_unchecked = matches!(
        id,
        ProviderId::Claude | ProviderId::Gemini | ProviderId::Antigravity
    );
    result.message = if is_unchecked && env.has_keys() {
        Some("Your key is only checked when an agent uses it.".into())
    } else if id == ProviderId::Gemini {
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
    } else if id == ProviderId::Opencode && is_free(result.account.as_ref()) {
        Some(
            "OpenCode works with its free models as it is. Sign in or add a key to use others."
                .into(),
        )
    } else if id == ProviderId::Grok && env.has_keys() && auth == Auth::SignedOut {
        Some("The CLI doesn't accept the key saved here. Check it, or remove it.".into())
    } else if update_check_failed {
        Some("Could not check for CLI updates. Try refreshing or checking in your terminal.".into())
    } else {
        None
    };
    result
}

fn is_free(account: Option<&Account>) -> bool {
    account.is_some_and(|account| account.plan.as_deref() == Some(FREE_MODELS))
}

/// How sign-in stands with a key saved in rcode, for the CLIs whose own status
/// doesn't look at keys.
fn with_key(
    id: ProviderId,
    env: &Environment,
    cli: &Cli,
    cancel: &AtomicBool,
    found: (Auth, Option<Account>),
) -> (Auth, Option<Account>) {
    if !env.has_keys() {
        return found;
    }
    let signed_in = (Auth::SignedIn, account(None, Some(API_KEY.into())));
    match id {
        ProviderId::Gemini | ProviderId::Antigravity | ProviderId::Claude => signed_in,
        // It says so when it lists the models. The other generations report
        // their key themselves.
        ProviderId::Grok if cli.flavor == Flavor::LegacyAgent => {
            match run(env, &cli.path, &["models"], cancel) {
                Some(output) if output.combined().contains("API key is invalid") => {
                    (Auth::SignedOut, None)
                }
                Some(output) if output.success() => signed_in,
                _ => (Auth::Unknown, None),
            }
        }
        ProviderId::Grok if found.0 == Auth::SignedIn => signed_in,
        _ => found,
    }
}

/// Asks Copilot's headless server one thing, which takes no session. It frames
/// messages like a language server does.
pub(super) fn ask_copilot(
    env: &Environment,
    path: &Path,
    method: &str,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Option<Value> {
    let mut command = env.command(path);
    command.args(["--headless", "--stdio", "--no-auto-update"]);
    let request = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": {}}).to_string();
    let request = format!("Content-Length: {}\r\n\r\n{request}", request.len());
    let mut pending = Vec::new();
    let mut result = None;
    process::run(
        command,
        timeout,
        cancel,
        Some(&request),
        |stdout, bytes, _| {
            if !stdout || result.is_some() {
                return false;
            }
            pending.extend_from_slice(bytes);
            while let Some(message) = take_frame(&mut pending) {
                if let Some(reply) = response(&message, ProviderId::Copilot, 1) {
                    result = reply.ok();
                    return true;
                }
            }
            false
        },
    );
    result
}

/// Takes the next whole message out of what has arrived.
fn take_frame(pending: &mut Vec<u8>) -> Option<Vec<u8>> {
    let end = pending.windows(4).position(|bytes| bytes == b"\r\n\r\n")?;
    let header = String::from_utf8_lossy(&pending[..end]).to_lowercase();
    let length = header
        .lines()
        .find_map(|line| line.strip_prefix("content-length:")?.trim().parse().ok())
        .unwrap_or(0usize);
    let start = end + 4;
    if pending.len() < start.checked_add(length)? {
        return None;
    }
    let message = pending[start..start + length].to_vec();
    pending.drain(..start + length);
    Some(message)
}

/// The models Pi can use with what it's signed in to.
pub(super) fn pi_models(
    env: &Environment,
    path: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Option<Value> {
    let requests = json!({"id": "1", "type": "get_available_models"});
    ask_lines(
        env,
        path,
        &["--mode", "rpc", "--no-session"],
        vec![format!("{requests}\n")],
        |value| {
            (value["type"] == "response" && value["id"] == "1")
                .then(|| (value["success"] == true).then(|| value["data"].clone()))
        },
        timeout,
        cancel,
    )
}

/// The models of a Muse account. Its server is told to do nothing else.
pub(super) fn muse_models(
    env: &Environment,
    path: &Path,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Option<Value> {
    let hello = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "clientInfo": {"name": "rcode", "title": "rcode", "version": env!("CARGO_PKG_VERSION")},
        "capabilities": {"requestedCapabilities": []},
    }});
    let ready = json!({"jsonrpc": "2.0", "method": "initialized"});
    let models = json!({"jsonrpc": "2.0", "id": 2, "method": "model/list", "params": {}});
    ask_lines(
        env,
        path,
        &[
            "serve",
            "--disable-shell",
            "--disable-write",
            "--no-session-log",
        ],
        vec![format!("{hello}\n"), format!("{ready}\n{models}\n")],
        |value| {
            let id = value["id"]
                .as_i64()
                .filter(|_| value.get("method").is_none())?;
            let result = value.get("result").cloned();
            match id {
                // Only a refusal ends it here.
                1 => result.is_none().then_some(None),
                2 => Some(result),
                _ => None,
            }
        },
        timeout,
        cancel,
    )
}

/// Talks to a CLI in lines of JSON: each request goes out once the one before
/// had an answer, and `read` says which message ends it, and with what.
fn ask_lines(
    env: &Environment,
    path: &Path,
    args: &[&str],
    requests: Vec<String>,
    read: impl Fn(&Value) -> Option<Option<Value>>,
    timeout: Duration,
    cancel: &AtomicBool,
) -> Option<Value> {
    let mut command = env.command(path);
    command
        .args(args)
        .env("MUSE_NO_AUTO_UPDATE", "1")
        .current_dir(std::env::temp_dir());
    let mut requests = requests.into_iter();
    let first = requests.next()?;
    let mut lines = Lines::default();
    let mut result = None;
    process::run(
        command,
        timeout,
        cancel,
        Some(&first),
        |stdout, bytes, stdin| {
            if !stdout || result.is_some() {
                return false;
            }
            for line in lines.take(bytes) {
                let Ok(value) = serde_json::from_slice::<Value>(&line) else {
                    continue;
                };
                if let Some(end) = read(&value) {
                    result = end;
                    return true;
                }
                if value["id"].is_i64()
                    && let (Some(stdin), Some(next)) = (stdin.as_mut(), requests.next())
                {
                    let _ = stdin.write_all(next.as_bytes());
                }
            }
            false
        },
    );
    result
}

/// Splits what arrives into whole lines.
#[derive(Default)]
struct Lines(Vec<u8>);

impl Lines {
    fn take(&mut self, bytes: &[u8]) -> Vec<Vec<u8>> {
        self.0.extend_from_slice(bytes);
        let mut lines = Vec::new();
        while let Some(end) = self.0.iter().position(|byte| *byte == b'\n') {
            lines.push(self.0.drain(..=end).collect());
        }
        if self.0.len() > 8 * 1024 * 1024 {
            self.0.clear();
        }
        lines
    }
}

/// Opens an ACP session where there is nothing to read, to see what it offers.
/// `next` gets each answer and says what to ask after it, until it's done.
pub(super) fn open_acp(
    id: ProviderId,
    env: &Environment,
    cli: &Cli,
    timeout: Duration,
    cancel: &AtomicBool,
    // Gets null for a request that was refused.
    mut next: impl FnMut(&Value) -> Option<(&'static str, Value)>,
) {
    let Ok(folder) = tempfile::tempdir() else {
        return;
    };
    let mut command = env.command(&cli.path);
    command.args(cli.handshake(id)).current_dir(folder.path());
    let mut request_id = 1;
    let mut write = |method: &str, params: Value| {
        let message =
            json!({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params});
        request_id += 1;
        format!("{message}\n")
    };
    let hello = write("initialize", acp_hello());
    let mut opening = Vec::new();
    if let Some(method) = key_method(id, env) {
        opening.push(write("authenticate", json!({"methodId": method})));
    }
    let new = json!({"cwd": folder.path(), "mcpServers": []});
    opening.push(write("session/new", new));
    let mut opening = opening.into_iter();
    let mut lines = Lines::default();
    let mut answered = 0;
    process::run(
        command,
        timeout,
        cancel,
        Some(&hello),
        |stdout, bytes, stdin| {
            if !stdout {
                return false;
            }
            for line in lines.take(bytes) {
                let Some(reply) = response(&line, id, answered + 1) else {
                    continue;
                };
                answered += 1;
                let request = match (opening.next(), reply) {
                    (Some(request), Ok(_)) => request,
                    (Some(_), Err(())) => return true,
                    (None, reply) => {
                        let Some((method, params)) = next(&reply.unwrap_or_default()) else {
                            return true;
                        };
                        write(method, params)
                    }
                };
                if let Some(stdin) = stdin {
                    let _ = stdin.write_all(request.as_bytes());
                }
            }
            false
        },
    );
}

/// OpenCode's agents with their rules, a project's own included, or null when
/// it can't list them.
pub(super) fn opencode_agents(env: &Environment, cli: &Cli, folder: &Path) -> Value {
    let mut command = env.command(&cli.path);
    command
        .args(["debug", "agents", "--standalone"])
        .current_dir(folder);
    let cancel = AtomicBool::new(false);
    process::run(command, PROBE_TIMEOUT, &cancel, None, |_, _, _| false)
        .filter(|output| output.success())
        .and_then(|output| serde_json::from_slice(&output.stdout).ok())
        .unwrap_or_default()
}

fn acp_hello() -> Value {
    json!({
        "protocolVersion": 1,
        "clientCapabilities": {},
        "clientInfo": {"name": "rcode", "version": env!("CARGO_PKG_VERSION")},
    })
}

/// The id Codex answers its key with, past the probe's own.
const SIGN_IN: i64 = 3;

/// The sign-in an ACP CLI has to be told to use for a key saved in rcode.
pub(super) fn key_method(id: ProviderId, env: &Environment) -> Option<&'static str> {
    (id == ProviderId::Antigravity && env.has_keys()).then_some("gemini-api-key")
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
    } else if id == ProviderId::Pi {
        (value["type"] == "response" && value["id"] == *request_id.to_string()).then(|| {
            (value["success"] == true)
                .then(|| value["data"].clone())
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

/// Has Codex keep the key it's given in memory only, so its own sign-in stays
/// as it is.
pub(super) fn codex_flags(id: ProviderId, env: &Environment) -> &'static [&'static str] {
    if id == ProviderId::Openai && env.key(CODEX_KEY).is_some() {
        &["-c", "cli_auth_credentials_store=\"ephemeral\""]
    } else {
        &[]
    }
}

pub(super) fn codex_sign_in(id: u64, key: &str) -> Value {
    let params = json!({"type": "apiKey", "apiKey": key});
    json!({"id": id, "method": "account/login/start", "params": params})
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
        ProviderId::Pi => json!({"id": "1", "type": "get_state"}),
        _ => json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": acp_hello()}),
    };
    let follow_up = follow_up.map(|(method, params)| {
        if id == ProviderId::Claude {
            let mut request = params;
            request["subtype"] = method.into();
            let message = json!({"type":"control_request","request_id":"2","request":request});
            return format!("{message}\n");
        }
        let request = json!({"jsonrpc":"2.0","id":2,"method":method,"params":params});
        format!("{request}\n")
    });
    // What Codex hears before the request. It only knows its key once it has
    // answered, and a refused one shows in what comes after.
    let mut sign_in = (id == ProviderId::Openai && follow_up.is_some())
        .then(|| {
            env.key(CODEX_KEY)
                .map(|key| codex_sign_in(SIGN_IN as u64, key))
        })
        .flatten();
    let ready = json!({"method":"initialized"});
    let ready = (id == ProviderId::Openai).then(|| format!("{ready}\n"));
    let mut ready = ready.unwrap_or_default();
    let mut command = env.command(&cli.path);
    command.args(codex_flags(id, env)).args(cli.handshake(id));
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
                    if value.is_err() && request_id != SIGN_IN {
                        return true;
                    }
                    let Some(request) = follow_up.as_ref().filter(|_| request_id != 2) else {
                        result = value.ok();
                        return true;
                    };
                    let mut message = std::mem::take(&mut ready);
                    if let Some(sign_in) = sign_in.take() {
                        request_id = SIGN_IN;
                        message.push_str(&format!("{sign_in}\n"));
                    } else {
                        request_id = 2;
                        message.push_str(request);
                    }
                    if let Some(stdin) = stdin {
                        let _ = stdin.write_all(message.as_bytes());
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
    let env = keys::environment(id, false);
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
    fn reads_the_sign_in_of_the_newer_agents() {
        let plan = |(auth, account): (Auth, Option<Account>)| {
            (auth, account.and_then(|account| account.plan))
        };
        assert_eq!(
            plan(opencode_auth("No authenticated integrations\n")),
            (Auth::SignedIn, Some(FREE_MODELS.into()))
        );
        assert_eq!(
            plan(opencode_auth(
                "Anthropic  ANTHROPIC_API_KEY  environment\nOpenAI  oauth  file\n"
            )),
            (Auth::SignedIn, Some("Anthropic, OpenAI".into()))
        );
        assert_eq!(opencode_auth("").0, Auth::Unknown);

        let copilot = json!({"isAuthenticated": false, "statusMessage": "Not authenticated"});
        assert_eq!(plan(parse_copilot(&copilot)), (Auth::SignedOut, None));
        let copilot = json!({"isAuthenticated": true, "authType": "user", "login": "octocat"});
        let (auth, account) = parse_copilot(&copilot);
        assert_eq!(auth, Auth::SignedIn);
        assert_eq!(account.unwrap().email.as_deref(), Some("octocat"));

        assert_eq!(
            plan(parse_fx(&json!({"auth": "missing"}))).0,
            Auth::SignedOut
        );
        assert_eq!(
            plan(parse_fx(&json!({"auth": "AI_GATEWAY_API_KEY"}))),
            (Auth::SignedIn, Some(API_KEY.into()))
        );
        assert_eq!(parse_fx(&Value::Null).0, Auth::Unknown);

        assert_eq!(kiro_auth("{\"account\":null}\n").0, Auth::SignedOut);
        assert_eq!(
            plan(kiro_auth(
                "{\"accountType\":\"ApiKey\",\"email\":null}\nProfile: x"
            )),
            (Auth::SignedIn, Some(API_KEY.into()))
        );
        assert_eq!(kiro_auth("error: offline").0, Auth::Unknown);

        assert_eq!(models_auth(None, true).0, Auth::Unknown);
        assert_eq!(
            models_auth(Some(&json!({"models": []})), true).0,
            Auth::SignedOut
        );
        let models =
            json!({"models": [{"provider": "xai"}, {"provider": "openai"}, {"provider": "xai"}]});
        assert_eq!(
            plan(models_auth(Some(&models), true)),
            (Auth::SignedIn, Some("openai, xai".into()))
        );
    }

    #[test]
    fn reads_framed_messages_that_arrive_in_pieces() {
        let mut pending = b"Content-Length: 2\r\n\r\n{}Content-Length: 4\r\n\r\nnu".to_vec();
        assert_eq!(take_frame(&mut pending).as_deref(), Some(&b"{}"[..]));
        assert_eq!(take_frame(&mut pending), None);
        pending.extend_from_slice(b"ll");
        assert_eq!(take_frame(&mut pending).as_deref(), Some(&b"null"[..]));
        assert!(pending.is_empty());
    }

    #[test]
    fn codex_keeps_a_saved_key_in_memory() {
        let mut env = Environment::fixture(Path::new("/tmp"));
        assert!(codex_flags(ProviderId::Openai, &env).is_empty());
        env.add_key(CODEX_KEY, "secret".into());
        let flags = codex_flags(ProviderId::Openai, &env);
        assert!(flags[1].contains("ephemeral") && !flags.concat().contains("secret"));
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
        assert_eq!(
            version("GitHub Copilot CLI 1.0.129.").as_deref(),
            Some("1.0.129")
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
            let mut state = status(provider.id, &keys::environment(provider.id, false));
            if let Some(account) = &mut state.account {
                account.email = account.email.as_ref().map(|_| "***".into());
            }
            println!("{state:?} {:?}", test_connection(provider.id));
        }
    }
}
