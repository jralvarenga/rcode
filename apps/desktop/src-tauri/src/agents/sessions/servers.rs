//! Writes the MCP servers of Settings the way each CLI takes them for one
//! session (FR-AG-6). No CLI's own files are changed.
use super::super::tools::{self, TOKEN_VARIABLE};
use crate::{
    cli::environment::Environment,
    mcp::{Launch, found::CodexServers},
};
use serde_json::{Map, Value, json};
use std::io::{self, Write};
use tempfile::NamedTempFile;

/// Keeps the keys saved for an agent from the servers it runs, which would
/// inherit them. They get what the login shell has instead.
pub fn without_keys(servers: &mut [Launch], env: &Environment, shell: &Environment) {
    for server in servers {
        let Launch::Command { env: own, .. } = server else {
            continue;
        };
        for key in env.key_names() {
            if !own.iter().any(|(name, _)| name == key) {
                own.push((key.to_owned(), shell.var(key).unwrap_or_default()));
            }
        }
    }
}

/// Claude's `--mcp-config` as a file, which only this user can read: the
/// secrets of a command would show in the arguments of the process.
pub fn claude_file(servers: &[Launch]) -> io::Result<NamedTempFile> {
    let servers: Map<_, _> = servers
        .iter()
        .map(|server| match server {
            Launch::Command {
                name,
                command,
                args,
                env,
            } => {
                let env: Map<_, _> = named(env).collect();
                let config = json!({"type": "stdio", "command": command, "args": args, "env": env});
                (name.clone(), config)
            }
            Launch::Remote { name, url } => {
                // Claude fills it in from its environment.
                let token = format!("Bearer ${{{TOKEN_VARIABLE}}}");
                let headers = json!({"Authorization": token});
                let config = json!({"type": "http", "url": url, "headers": headers});
                (name.clone(), config)
            }
        })
        .collect();
    let mut file = tempfile::Builder::new()
        .prefix("rcode-mcp-")
        .suffix(".json")
        .tempfile()?;
    file.write_all(json!({"mcpServers": servers}).to_string().as_bytes())?;
    file.flush()?;
    Ok(file)
}

/// Keeps Claude from starting servers it has on its own, claude.ai's
/// connectors and plugins' included.
pub fn claude_left_out(names: &[String]) -> String {
    let denied: Vec<_> = names
        .iter()
        .map(|name| json!({"serverName": name}))
        .collect();
    format!("--settings={}", json!({"deniedMcpServers": denied}))
}

/// Codex's config for one thread. It joins these with its own servers by name,
/// so one it has as a command can't be given as an address or the other way
/// around, and only one it has can be turned off: the thread wouldn't start.
pub fn codex_config(
    servers: &[Launch],
    left_out: &[String],
    known: &CodexServers,
) -> Map<String, Value> {
    let mut config = Map::new();
    for server in servers {
        let is_command = matches!(server, Launch::Command { .. });
        let clashes = [&known.own, &known.folder].into_iter().any(|servers| {
            servers
                .get(server.name())
                .is_some_and(|own| *own != is_command)
        });
        if clashes {
            continue;
        }
        let value = match server {
            Launch::Command {
                command, args, env, ..
            } => {
                let env: Map<_, _> = named(env).collect();
                json!({"command": command, "args": args, "env": env, "enabled": true})
            }
            Launch::Remote { url, .. } => json!({
                "url": url,
                "bearer_token_env_var": TOKEN_VARIABLE,
                "tool_timeout_sec": tools::CALL_TIMEOUT.as_secs(),
                "enabled": true,
            }),
        };
        config.insert(format!("mcp_servers.{}", server.name()), value);
    }
    // A dot in a name would lead to another setting. Codex takes none either.
    let is_plain = |name: &&String| {
        name.chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_'))
    };
    for name in left_out.iter().filter(is_plain) {
        if known.own.contains_key(name) {
            config.insert(format!("mcp_servers.{name}.enabled"), json!(false));
        }
    }
    config
}

/// ACP's `mcpServers`. An address is left out for a CLI that can't reach one.
pub fn acp_servers(servers: &[Launch], token: &str, has_http: bool) -> Vec<Value> {
    let write = |server: &Launch| match server {
        Launch::Command {
            name,
            command,
            args,
            env,
        } => {
            let env: Vec<_> = env
                .iter()
                .map(|(name, value)| json!({"name": name, "value": value}))
                .collect();
            Some(json!({"name": name, "command": command, "args": args, "env": env}))
        }
        Launch::Remote { name, url } => has_http.then(|| http_server(name, url, token)),
    };
    servers.iter().filter_map(write).collect()
}

/// A server of ACP's that is an address on this computer.
pub fn http_server(name: &str, url: &str, token: &str) -> Value {
    let authorization = format!("Bearer {token}");
    json!({
        "type": "http",
        "name": name,
        "url": url,
        "headers": [{"name": "Authorization", "value": authorization}],
    })
}

fn named(env: &[(String, String)]) -> impl Iterator<Item = (String, Value)> {
    env.iter().map(|(name, value)| (name.clone(), json!(value)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn servers() -> [Launch; 2] {
        [
            Launch::Command {
                name: "db".into(),
                command: "/bin/db".into(),
                args: vec!["-y".into()],
                env: vec![("KEY".into(), "hunter2".into())],
            },
            Launch::Remote {
                name: "web".into(),
                url: "http://127.0.0.1:1/servers/web".into(),
            },
        ]
    }

    fn known(own: &[(&str, bool)], folder: &[(&str, bool)]) -> CodexServers {
        let map = |servers: &[(&str, bool)]| -> HashMap<String, bool> {
            let servers = servers.iter();
            servers.map(|(name, is)| ((*name).into(), *is)).collect()
        };
        CodexServers {
            own: map(own),
            folder: map(folder),
        }
    }

    #[test]
    fn servers_never_inherit_a_saved_key() {
        let home = std::path::Path::new("/home/me");
        let mut env = Environment::fixture(home);
        env.add_key("ANTHROPIC_API_KEY", "saved".into());
        env.add_key("KEY", "saved".into());
        let mut shell = Environment::fixture(home);
        let given = |shell: &Environment| {
            let mut servers = servers();
            without_keys(&mut servers, &env, shell);
            let Launch::Command { env, .. } = &servers[0] else {
                panic!();
            };
            env.iter().cloned().collect::<HashMap<_, _>>()
        };
        assert_eq!(given(&shell)["ANTHROPIC_API_KEY"], "");
        // What the person gave the server stays.
        assert_eq!(given(&shell)["KEY"], "hunter2");
        shell.set("ANTHROPIC_API_KEY", "shell");
        assert_eq!(given(&shell)["ANTHROPIC_API_KEY"], "shell");
    }

    #[test]
    fn claude_reads_them_from_a_private_file() {
        let file = claude_file(&servers()).unwrap();
        let text = std::fs::read_to_string(file.path()).unwrap();
        let config: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(config["mcpServers"]["db"]["env"]["KEY"], "hunter2");
        assert_eq!(
            config["mcpServers"]["web"]["headers"]["Authorization"],
            "Bearer ${RCODE_TOOLS_TOKEN}"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = file.path().metadata().unwrap().permissions().mode();
            assert_eq!(mode & 0o077, 0);
        }
    }

    #[test]
    fn codex_only_turns_off_what_it_has() {
        let off = ["mine", "theirs", "a.b"].map(str::to_owned);
        let known = known(&[("mine", true), ("a.b", true)], &[("theirs", true)]);
        let config = codex_config(&servers(), &off, &known);
        assert_eq!(config["mcp_servers.mine.enabled"], false);
        assert_eq!(
            config["mcp_servers.web"]["bearer_token_env_var"],
            TOKEN_VARIABLE
        );
        assert_eq!(config["mcp_servers.db"]["env"]["KEY"], "hunter2");
        // Only rcode's own tools wait for the person.
        assert_eq!(
            config["mcp_servers.web"]["tool_timeout_sec"],
            tools::CALL_TIMEOUT.as_secs()
        );
        assert_eq!(config.len(), 3);
    }

    #[test]
    fn codex_keeps_its_own_server_of_another_kind() {
        let known = known(&[("db", false)], &[("web", true)]);
        assert!(codex_config(&servers(), &[], &known).is_empty());
    }

    #[test]
    fn acp_skips_addresses_it_cant_reach() {
        let all = acp_servers(&servers(), "secret", true);
        assert_eq!(all[0]["env"][0], json!({"name": "KEY", "value": "hunter2"}));
        assert_eq!(all[1]["headers"][0]["value"], "Bearer secret");
        assert_eq!(acp_servers(&servers(), "secret", false).len(), 1);
    }
}
