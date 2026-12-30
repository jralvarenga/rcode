//! The public account and context metadata from gt and bkt. Credentials never
//! leave the CLI. Match a configured HTTPS base before asking it for any URL.
use super::{environment::Environment, process};
use serde_json::Value;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{LazyLock, Mutex, atomic::AtomicBool},
    time::{Duration, Instant},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Kind {
    Forge,
    DataCenter,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Server {
    pub kind: Kind,
    pub base: String,
    pub key: String,
    pub login: Option<String>,
    pub active: bool,
    pub ready: bool,
    pub context: Option<String>,
}

pub(crate) fn executable(kind: Kind, env: &Environment) -> Option<PathBuf> {
    match kind {
        Kind::DataCenter => env.resolve("bkt"),
        Kind::Forge => {
            // Graphite also installs a binary called gt. Its help lacks these
            // flags. Homebrew's opt path also works when Graphite wins PATH.
            env.resolve_all("gt")
                .chain([
                    PathBuf::from("/opt/homebrew/opt/gitea-cli/bin/gt"),
                    PathBuf::from("/usr/local/opt/gitea-cli/bin/gt"),
                ])
                .filter(|path| path.is_file())
                .find(|path| is_gitea_cli(env, path))
        }
    }
}

/// Whether each executable called gt is the Gitea CLI, asked once.
static GITEA_CLI: LazyLock<Mutex<HashMap<PathBuf, bool>>> = LazyLock::new(Mutex::default);

fn is_gitea_cli(env: &Environment, path: &std::path::Path) -> bool {
    if let Some(known) = GITEA_CLI
        .lock()
        .ok()
        .and_then(|known| known.get(path).copied())
    {
        return known;
    }
    let answer = asks_gitea(env, path);
    if let Ok(mut known) = GITEA_CLI.lock() {
        known.insert(path.to_owned(), answer);
    }
    answer
}

/// gt's `api` takes `--include` and `--input` (Gitea CLI 2.x). Graphite's
/// gt has no such command.
fn asks_gitea(env: &Environment, path: &std::path::Path) -> bool {
    let mut command = env.command(path);
    command.args(["api", "--help"]);
    let output = process::run(
        command,
        Duration::from_secs(4),
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    );
    output.is_some_and(|out| {
        let text = out.text();
        out.success() && text.contains("--include") && text.contains("--input")
    })
}

/// fj lists its saved host names, but offers no raw API or structured PR output.
pub(crate) fn fj_hosts(env: &Environment) -> Vec<(String, String)> {
    let Some(path) = env.resolve("fj") else {
        return Vec::new();
    };
    let mut command = env.command(&path);
    command.args(["auth", "list"]);
    let Some(output) = process::run(
        command,
        Duration::from_secs(5),
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .filter(process::Capture::success) else {
        return Vec::new();
    };
    parse_fj_hosts(&output.text())
}

fn parse_fj_hosts(output: &str) -> Vec<(String, String)> {
    output
        .lines()
        .filter_map(|line| {
            let key = line.trim();
            if key.contains('/') {
                return None;
            }
            let base = base_url(&format!("https://{key}"))?;
            Some((format!("fj|{key}"), base))
        })
        .collect()
}

/// What each CLI said last, so matching links and remotes doesn't start one
/// for every git status.
type Known = HashMap<Kind, (Instant, Option<Vec<Server>>)>;
static KNOWN: LazyLock<Mutex<Known>> = LazyLock::new(Mutex::default);

/// How long a read of the servers is reused for matching.
const KNOWN_FOR: Duration = Duration::from_secs(30);

/// Asks the CLI again, and keeps the answer for `known`.
pub(crate) fn inventory(kind: Kind, env: &Environment) -> Option<Vec<Server>> {
    let servers = executable(kind, env).and_then(|path| read_inventory(kind, env, &path));
    if let Ok(mut known) = KNOWN.lock() {
        known.insert(kind, (Instant::now(), servers.clone()));
    }
    servers
}

/// The servers the CLI listed within the last half minute, or asks it again.
pub(crate) fn known(kind: Kind, env: &Environment) -> Vec<Server> {
    let kept = KNOWN.lock().ok().and_then(|known| {
        known
            .get(&kind)
            .filter(|(at, _)| at.elapsed() < KNOWN_FOR)
            .map(|(_, servers)| servers.clone())
    });
    kept.unwrap_or_else(|| inventory(kind, env))
        .unwrap_or_default()
}

fn read_inventory(kind: Kind, env: &Environment, path: &std::path::Path) -> Option<Vec<Server>> {
    let mut command = env.command(path);
    command.args(["auth", "status", "--json"]);
    if kind == Kind::Forge {
        command.arg("host,user,active,credential_available");
    }
    if let Some(home) = std::env::var_os("HOME") {
        command.current_dir(home);
    }
    let result = process::run(
        command,
        Duration::from_secs(8),
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )?;
    let value = serde_json::from_str(&result.text()).ok()?;
    match kind {
        Kind::Forge => forge_servers(&value),
        Kind::DataCenter => dc_servers(&value),
    }
}

fn forge_servers(value: &Value) -> Option<Vec<Server>> {
    Some(
        value
            .as_array()?
            .iter()
            .filter_map(|row| {
                let base = base_url(row["host"].as_str()?)?;
                let login = row["user"]
                    .as_str()
                    .filter(|name| name_part(name))?
                    .to_owned();
                Some(Server {
                    kind: Kind::Forge,
                    key: format!("{base}|{login}"),
                    base,
                    login: Some(login),
                    active: row["active"] == true,
                    ready: row["credential_available"] != false,
                    context: None,
                })
            })
            .collect(),
    )
}

fn dc_servers(value: &Value) -> Option<Vec<Server>> {
    Some(
        value["hosts"]
            .as_array()?
            .iter()
            .filter_map(|host| {
                if host["kind"] != "dc" {
                    return None;
                }
                let key = host["key"].as_str().filter(|key| !key.starts_with('-'))?;
                let base = base_url(host["base_url"].as_str()?)?;
                let context = value["contexts"]
                    .as_array()?
                    .iter()
                    .filter(|context| context["host"] == key)
                    .filter_map(|context| {
                        Some((
                            context["name"].as_str().filter(|name| name_part(name))?,
                            context["active"] == true,
                        ))
                    })
                    .max_by_key(|(_, active)| *active)
                    .map(|(name, _)| name.to_owned());
                Some(Server {
                    kind: Kind::DataCenter,
                    base,
                    key: key.to_owned(),
                    login: host["username"]
                        .as_str()
                        .filter(|name| !name.is_empty())
                        .map(str::to_owned),
                    active: true,
                    ready: host["token_source"]
                        .as_str()
                        .is_none_or(|source| source != "none"),
                    context,
                })
            })
            .collect(),
    )
}

/// Validates before URL normalization can erase a traversal or port.
pub(crate) fn split_url(text: &str) -> Option<(&str, &str)> {
    let rest = text.strip_prefix("https://")?;
    if text.len() > 2000 || rest.contains(char::is_whitespace) || rest.contains('\\') {
        return None;
    }
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    let (host, port) = authority.split_once(':').unwrap_or((authority, ""));
    if host.is_empty()
        || !host.split('.').all(|part| {
            !part.is_empty()
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
        })
        || (authority.contains(':') && !port.parse::<u16>().is_ok_and(|port| port > 0))
        || !path
            .trim_end_matches('/')
            .split('/')
            .all(|part| path.is_empty() || name_part(part))
    {
        return None;
    }
    Some((authority, path.trim_end_matches('/')))
}

pub(crate) fn name_part(part: &str) -> bool {
    !part.is_empty()
        && part.len() <= 100
        && part != "."
        && part != ".."
        && !part.starts_with('-')
        && part
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._~-".contains(&byte))
}

/// The hosts that belong to another provider, which are never a server of the
/// person's own, so their links don't ask `gt` and `bkt` for anything.
pub(crate) fn is_public_host(host: &str) -> bool {
    matches!(
        host,
        "github.com" | "bitbucket.org" | "gitlab.com" | "cursor.com" | "origin.cursor.com"
    ) || super::azure::is_azure_hostname(host)
}

/// DNS names have no case, so the host is compared in lower case. The path
/// keeps the case it was given, since a server's paths can have one.
pub(crate) fn with_lowercase_host(text: &str) -> Option<String> {
    let rest = text.strip_prefix("https://")?;
    let end = rest.find('/').unwrap_or(rest.len());
    Some(format!(
        "https://{}{}",
        rest[..end].to_ascii_lowercase(),
        &rest[end..]
    ))
}

pub(crate) fn base_url(text: &str) -> Option<String> {
    let text = with_lowercase_host(text)?;
    let (authority, path) = split_url(&text)?;
    if is_public_host(authority) {
        return None;
    }
    let base = format!("https://{authority}");
    Some(if path.is_empty() {
        base
    } else {
        format!("{base}/{path}")
    })
}

pub(crate) fn selected(
    kind: Kind,
    base: &str,
    env: &Environment,
) -> Result<(Server, PathBuf), String> {
    let path = executable(kind, env).ok_or("Install the host's CLI in Settings → Accounts.")?;
    let server = read_inventory(kind, env, &path)
        .into_iter()
        .flatten()
        .filter(|server| server.base == base && server.ready && server.active)
        .max_by_key(|server| server.context.is_some())
        .ok_or("Connect this server in Settings → Accounts.")?;
    Ok((server, path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_host_has_no_case_and_other_providers_are_never_a_server() {
        assert_eq!(
            with_lowercase_host("https://Code.Example:8443/Team/App/pulls/4").as_deref(),
            Some("https://code.example:8443/Team/App/pulls/4")
        );
        assert_eq!(with_lowercase_host("http://code.example/a"), None);
        for host in ["github.com", "dev.azure.com", "acme.visualstudio.com"] {
            assert!(is_public_host(host), "{host}");
        }
        assert!(!is_public_host("code.example"));
    }
    use serde_json::json;

    #[test]
    fn keeps_exact_https_base_and_disregards_invalid_inventory_rows() {
        // The fields gt's `auth status --json` has (statusEntry in its source).
        let rows = json!([
            {"host":"https://code.example:8443/scm/forge/","user":"octo","active":true,"credential_available":true},
            {"host":"https://Other.Example/Forge","user":"octo","active":false,"credential_available":false},
            {"host":"https://user@code.example","user":"octo","active":true},
            {"host":"http://code.example","user":"octo","active":true},
            {"host":"https://code.example/a/../b","user":"octo","active":true}
        ]);
        let servers = forge_servers(&rows).unwrap();
        assert_eq!(servers.len(), 2);
        assert_eq!(servers[0].base, "https://code.example:8443/scm/forge");
        assert!(servers[0].ready && servers[0].active);
        // DNS has no case; the path keeps it.
        assert_eq!(servers[1].base, "https://other.example/Forge");
        assert!(!servers[1].ready);
    }

    #[test]
    fn reads_only_safe_fj_host_names() {
        assert_eq!(
            parse_fj_hosts(
                "codeberg.org
forge.example:3000
-evil.com
https://example.org
user@corp.example
"
            ),
            vec![
                ("fj|codeberg.org".into(), "https://codeberg.org".into()),
                (
                    "fj|forge.example:3000".into(),
                    "https://forge.example:3000".into()
                ),
            ],
        );
    }

    #[test]
    fn selects_a_context_for_its_data_center_host_only() {
        let rows = json!({
            // The keys bkt's `auth status --json` writes (its auth.go).
            "active_context": "cloud",
            "hosts": [
                {"key":"work","kind":"dc","base_url":"https://code.example/bitbucket",
                    "username":"j.doe","auth_method":"token","token_source":"keyring"},
                {"key":"cloud","kind":"cloud","base_url":"https://api.bitbucket.org/2.0",
                    "username":"octo","auth_method":"oauth","token_source":"keyring"}
            ],
            "contexts": [
                {"name":"works","host":"work","project_key":"KEY","workspace":"","default_repo":"","active":false},
                {"name":"-invalid","host":"work","active":true},
                {"name":"cloud","host":"cloud","workspace":"team","active":true}
            ]
        });
        let servers = dc_servers(&rows).unwrap();
        assert_eq!(servers.len(), 1);
        assert_eq!(servers[0].context.as_deref(), Some("works"));
        assert_eq!(servers[0].login.as_deref(), Some("j.doe"));
    }
}
