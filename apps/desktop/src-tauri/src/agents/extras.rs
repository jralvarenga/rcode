//! What each CLI has besides its models: skills, plugins and MCP servers, as
//! the CLI itself lists them.
use super::{
    ProviderId,
    environment::Environment,
    keys,
    locate::{Cli, Flavor, locate},
    probe,
    process::{self, Capture},
};
use base64::Engine;
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    thread,
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(20);
/// Checking every server can take a while when one doesn't answer.
const SERVERS_TIMEOUT: Duration = Duration::from_secs(45);
/// A plugin's icon is a few KB. Anything bigger isn't worth sending.
const MAX_ICON_BYTES: u64 = 256 * 1024;

#[derive(Debug, Default, Serialize)]
pub struct Extras {
    skills: Vec<Skill>,
    plugins: Vec<Plugin>,
    commands: Vec<super::sessions::CommandOption>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Skill {
    /// How the CLI calls it, plugin included: `rstack:design`.
    name: String,
    description: Option<String>,
    /// Its file, for the CLIs that ask for it.
    path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plugin {
    id: String,
    name: String,
    description: Option<String>,
    /// A `data:` URL of the plugin's own file, or the address its CLI gives.
    icon: Option<String>,
    /// The one for a dark background, when it's another.
    icon_dark: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ServerStatus {
    Connected,
    NeedsSignIn,
    Failed,
    Disabled,
    /// It's set up, and the CLI doesn't say more.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    name: String,
    status: ServerStatus,
    /// Only the host of a remote one. The rest of its address, its command and
    /// its environment can hold secrets, so they never leave this file.
    host: Option<String>,
}

fn text(value: &Value, key: &str) -> Option<String> {
    let text = value[key].as_str()?.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

/// Descriptions are written for models. One line is enough here.
fn line(value: &Value, key: &str) -> Option<String> {
    let text = text(value, key)?;
    let words: Vec<_> = text.split_whitespace().collect();
    Some(words.join(" ").chars().take(300).collect())
}

fn list_of<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value[key].as_array().map_or(&[], Vec::as_slice)
}

fn by_name<T>(items: &mut [T], name: impl Fn(&T) -> &str) {
    items.sort_by_key(|item| name(item).to_lowercase());
}

/// Claude lists its built-in commands along with the skills.
fn claude_skills(value: &Value) -> Vec<Skill> {
    let commands = list_of(&value["response"], "commands");
    commands
        .iter()
        .filter(|command| command["builtin"] != true)
        .filter_map(|command| {
            Some(Skill {
                name: text(command, "name")?,
                description: line(command, "description"),
                path: None,
            })
        })
        .collect()
}

fn claude_plugins(value: &Value) -> Vec<Plugin> {
    let plugins = value.as_array().map_or(&[][..], Vec::as_slice);
    plugins
        .iter()
        .filter(|plugin| plugin["enabled"] == true)
        .filter_map(|plugin| {
            let id = text(plugin, "id").filter(|id| !id.ends_with("@builtin"))?;
            let folder = text(plugin, "installPath").map(PathBuf::from);
            let manifest: Value = folder
                .as_ref()
                .and_then(|folder| std::fs::read(folder.join(".claude-plugin/plugin.json")).ok())
                .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                .unwrap_or_default();
            let short = id.split('@').next().unwrap_or(&id).to_owned();
            Some(Plugin {
                name: text(plugin, "displayName").unwrap_or(short),
                description: line(plugin, "summary")
                    .or_else(|| line(plugin, "description"))
                    .or_else(|| line(&manifest, "description")),
                icon: folder.and_then(|folder| {
                    ["icon.svg", "icon.png", "assets/icon.svg", "assets/icon.png"]
                        .iter()
                        .find_map(|name| icon_file(&folder.join(name)))
                }),
                icon_dark: None,
                id,
            })
        })
        .collect()
}

/// Reads `claude mcp list`, one `name: address - status` a line.
fn claude_servers(output: &str) -> Vec<Server> {
    output
        .lines()
        .filter_map(|line| {
            let (name, rest) = line.trim().split_once(": ")?;
            let (address, status) = rest.rsplit_once(" - ")?;
            let status = if status.contains("Connected") {
                ServerStatus::Connected
            } else if status.contains("authentication") {
                ServerStatus::NeedsSignIn
            } else if status.contains("Failed") || status.contains("rror") {
                ServerStatus::Failed
            } else {
                ServerStatus::Unknown
            };
            Some(Server {
                name: name.to_owned(),
                status,
                host: host(address),
            })
        })
        .collect()
}

fn codex_skills(value: &Value) -> Vec<Skill> {
    list_of(value, "data")
        .iter()
        .flat_map(|folder| list_of(folder, "skills"))
        .filter(|skill| skill["enabled"] != false)
        .filter_map(|skill| {
            Some(Skill {
                name: text(skill, "name")?,
                description: line(&skill["interface"], "shortDescription")
                    .or_else(|| line(skill, "description")),
                path: text(skill, "path"),
            })
        })
        .collect()
}

/// `cache` is where Codex keeps its plugins' files.
fn codex_plugins(value: &Value, cache: &Path) -> Vec<Plugin> {
    let mut plugins = Vec::new();
    for market in list_of(value, "marketplaces") {
        let market_name = text(market, "name").unwrap_or_default();
        for plugin in list_of(market, "plugins") {
            let look = &plugin["interface"];
            // The ones without a name are parts of Codex itself.
            let (Some(id), Some(name)) = (text(plugin, "id"), text(look, "displayName")) else {
                continue;
            };
            // Codex's own planning is the composer's Plan.
            let is_plan = name == "Plan" && market_name.starts_with("openai");
            if plugin["enabled"] != true || plugin["installed"] == false || is_plan {
                continue;
            }
            let own_name = text(plugin, "name").unwrap_or_default();
            let icon = first_icon(look, &["composerIcon", "logo"])
                .or_else(|| cached_icon(cache, &market_name, &own_name))
                .or_else(|| address(look, &["composerIconUrl", "logoUrl"]));
            plugins.push(Plugin {
                description: line(look, "shortDescription").or_else(|| line(plugin, "description")),
                icon,
                icon_dark: first_icon(look, &["composerIconDark", "logoDark"])
                    .or_else(|| address(look, &["composerIconDarkUrl", "logoDarkUrl"])),
                id,
                name,
            });
        }
    }
    plugins
}

fn first_icon(look: &Value, keys: &[&str]) -> Option<String> {
    keys.iter()
        .filter_map(|key| text(look, key))
        .find_map(|path| icon_file(Path::new(&path)))
}

fn address(look: &Value, keys: &[&str]) -> Option<String> {
    keys.iter()
        .filter_map(|key| text(look, key))
        .find(|url| url.starts_with("https://"))
}

/// The icon in Codex's copy of a plugin, from the version saved last.
fn cached_icon(cache: &Path, market: &str, plugin: &str) -> Option<String> {
    let is_name =
        |name: &str| !name.is_empty() && !name.starts_with('.') && !name.contains(['/', '\\']);
    if !is_name(market) || !is_name(plugin) {
        return None;
    }
    let versions = std::fs::read_dir(cache.join(market).join(plugin)).ok()?;
    let latest = versions
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .max_by_key(|entry| entry.metadata().and_then(|data| data.modified()).ok())?;
    let mut files: Vec<_> = std::fs::read_dir(latest.path().join("assets"))
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .collect();
    files.sort();
    let named = |word: &str| {
        files.iter().find(|path| {
            path.file_stem()
                .is_some_and(|name| name.to_string_lossy().to_lowercase().contains(word))
        })
    };
    ["composer", "small", "icon", "logo", plugin]
        .iter()
        .filter_map(|word| named(word))
        .find_map(|path| icon_file(path))
}

fn codex_servers(value: &Value) -> Vec<Server> {
    let servers = value.as_array().map_or(&[][..], Vec::as_slice);
    servers
        .iter()
        .filter_map(|server| {
            let status = match server["auth_status"].as_str() {
                _ if server["enabled"] == false => ServerStatus::Disabled,
                Some("not_logged_in" | "notLoggedIn") => ServerStatus::NeedsSignIn,
                _ => ServerStatus::Unknown,
            };
            Some(Server {
                name: text(server, "name")?,
                status,
                host: server["transport"]["url"].as_str().and_then(host),
            })
        })
        .collect()
}

fn grok_extras(value: &Value) -> Extras {
    Extras {
        commands: Vec::new(),
        skills: list_of(value, "skills")
            .iter()
            .filter(|skill| skill["userInvocable"] != false)
            .filter_map(|skill| {
                Some(Skill {
                    name: text(skill, "name")?,
                    description: line(skill, "description"),
                    path: text(&skill["source"], "path"),
                })
            })
            .collect(),
        plugins: list_of(value, "plugins")
            .iter()
            .filter(|plugin| plugin["enabled"] != false)
            .filter_map(|plugin| {
                let name = text(plugin, "name")?;
                Some(Plugin {
                    id: text(plugin, "id").unwrap_or_else(|| name.clone()),
                    description: line(plugin, "description"),
                    icon: None,
                    icon_dark: None,
                    name,
                })
            })
            .collect(),
    }
}

fn grok_servers(value: &Value) -> Vec<Server> {
    list_of(value, "mcpServers")
        .iter()
        .filter_map(|server| {
            let status = match server["status"].as_str() {
                _ if server["enabled"] == false => ServerStatus::Disabled,
                Some("connected" | "ready") => ServerStatus::Connected,
                Some("failed" | "error") => ServerStatus::Failed,
                Some("needs_auth" | "needsAuth") => ServerStatus::NeedsSignIn,
                _ => ServerStatus::Unknown,
            };
            Some(Server {
                name: text(server, "name")?,
                status,
                host: server["url"].as_str().and_then(host),
            })
        })
        .collect()
}

/// The host of an address, without who signs in to it or its port.
fn host(address: &str) -> Option<String> {
    let rest = address
        .strip_prefix("https://")
        .or_else(|| address.strip_prefix("http://"))?;
    let authority = rest.split(['/', '?', '#', ' ']).next()?;
    let host = authority.rsplit('@').next()?.split(':').next()?;
    (!host.is_empty()).then(|| host.to_owned())
}

/// An image as a `data:` URL, so the page can show it without being given
/// access to the file. It's drawn as an image, where an SVG can't run scripts.
fn icon_file(path: &Path) -> Option<String> {
    let mime = match path.extension()?.to_str()?.to_lowercase().as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return None,
    };
    let data = path.metadata().ok()?;
    if !data.is_file() || data.len() > MAX_ICON_BYTES {
        return None;
    }
    let bytes = std::fs::read(path).ok()?;
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Some(format!("data:{mime};base64,{encoded}"))
}

struct Source {
    id: ProviderId,
    env: Environment,
    cli: Cli,
    folder: Option<PathBuf>,
}

impl Source {
    fn open(id: ProviderId, folder: Option<&str>) -> Result<Self, String> {
        let env = keys::environment(id, false);
        let cli = locate(id, &env, &AtomicBool::new(false)).ok_or("The CLI isn't installed.")?;
        Ok(Self {
            id,
            env,
            cli,
            folder: folder.map(PathBuf::from).filter(|folder| folder.is_dir()),
        })
    }

    fn run(&self, args: &[&str], timeout: Duration) -> Option<Capture> {
        let mut command = self.env.command(&self.cli.path);
        command.args(args);
        if let Some(folder) = &self.folder {
            command.current_dir(folder);
        }
        process::run(
            command,
            timeout,
            &AtomicBool::new(false),
            None,
            |_, _, _| false,
        )
        .filter(Capture::success)
    }

    fn json(&self, args: &[&str]) -> Option<Value> {
        let output = self.run(args, TIMEOUT)?;
        serde_json::from_slice(&output.stdout).ok()
    }

    fn ask(&self, follow_up: Option<(&str, Value)>) -> Option<Value> {
        probe::exchange_in(
            self.folder.as_deref(),
            self.id,
            &self.env,
            &self.cli,
            follow_up,
            TIMEOUT,
            &AtomicBool::new(false),
        )
    }

    /// Both lists, read at the same time. One the CLI can't give stays empty,
    /// unless it gave neither.
    fn both<S: Send, P: Send>(
        skills: impl FnOnce() -> Option<S> + Send,
        plugins: impl FnOnce() -> Option<P> + Send,
    ) -> Result<(Option<S>, Option<P>), String> {
        let (skills, plugins) = thread::scope(|scope| {
            let skills = scope.spawn(skills);
            let plugins = plugins();
            (skills.join().ok().flatten(), plugins)
        });
        if skills.is_none() && plugins.is_none() {
            return Err("The CLI didn't list its skills and plugins. Try again.".into());
        }
        Ok((skills, plugins))
    }
}

pub(super) fn list(id: ProviderId, folder: Option<&str>) -> Result<Extras, String> {
    let source = Source::open(id, folder)?;
    let mut extras = match id {
        ProviderId::Claude => {
            let (skills, plugins) = Source::both(
                || source.ask(None),
                || source.json(&["plugin", "list", "--json"]),
            )?;
            let init = skills.unwrap_or_default();
            Extras {
                commands: list_of(&init["response"], "commands")
                    .iter()
                    .filter(|command| command["builtin"] == true)
                    .filter_map(|command| {
                        Some(super::sessions::CommandOption {
                            name: text(command, "name")?,
                            description: line(command, "description").unwrap_or_default(),
                        })
                    })
                    .collect(),
                skills: claude_skills(&init),
                plugins: claude_plugins(&plugins.unwrap_or_default()),
            }
        }
        ProviderId::Openai => {
            let folders: Vec<_> = source.folder.iter().collect();
            let (skills, plugins) = Source::both(
                || source.ask(Some(("skills/list", json!({"cwds": folders})))),
                || source.ask(Some(("plugin/installed", json!({})))),
            )?;
            let cache = source.env.data_home("CODEX_HOME", ".codex");
            Extras {
                commands: Vec::new(),
                skills: codex_skills(&skills.unwrap_or_default()),
                plugins: codex_plugins(&plugins.unwrap_or_default(), &cache.join("plugins/cache")),
            }
        }
        ProviderId::Grok if source.cli.flavor != Flavor::LegacyAgent => {
            let value = source
                .json(&["inspect", "--json"])
                .ok_or("The CLI didn't list its skills and plugins. Try again.")?;
            grok_extras(&value)
        }
        // They have no command that lists them.
        _ => Extras::default(),
    };
    by_name(&mut extras.skills, |skill| &skill.name);
    extras.skills.dedup_by(|next, kept| next.name == kept.name);
    by_name(&mut extras.plugins, |plugin| &plugin.name);
    extras.plugins.dedup_by(|next, kept| next.name == kept.name);
    Ok(extras)
}

pub(super) fn servers(id: ProviderId, folder: Option<&str>) -> Result<Vec<Server>, String> {
    let source = Source::open(id, folder)?;
    let failed = "The CLI didn't list its MCP servers. Try again.";
    let mut servers = match id {
        ProviderId::Claude => {
            let output = source
                .run(&["mcp", "list"], SERVERS_TIMEOUT)
                .ok_or(failed)?;
            claude_servers(&output.text())
        }
        ProviderId::Openai => {
            codex_servers(&source.json(&["mcp", "list", "--json"]).ok_or(failed)?)
        }
        ProviderId::Grok if source.cli.flavor != Flavor::LegacyAgent => {
            grok_servers(&source.json(&["inspect", "--json"]).ok_or(failed)?)
        }
        _ => Vec::new(),
    };
    by_name(&mut servers, |server| &server.name);
    Ok(servers)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_lists_skills_without_its_own_commands() {
        let skills = claude_skills(&json!({"response": {"commands": [
            {"name": "compact", "description": "Compact", "builtin": true},
            {"name": "rstack:design", "description": "(rstack) Rules\n on design"},
        ]}}));
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].name, "rstack:design");
        assert_eq!(
            skills[0].description.as_deref(),
            Some("(rstack) Rules on design")
        );
    }

    #[test]
    fn claude_lists_enabled_plugins_of_the_user() {
        let plugins = claude_plugins(&json!([
            {"id": "rstack@synced", "enabled": true, "summary": "Skills"},
            {"id": "off@synced", "enabled": false},
            {"id": "tools@builtin", "enabled": true},
        ]));
        let names: Vec<_> = plugins.iter().map(|plugin| plugin.name.as_str()).collect();
        assert_eq!(names, ["rstack"]);
    }

    #[test]
    fn claude_servers_keep_only_their_host() {
        let servers = claude_servers(
            "Checking MCP server health…\n\n\
             claude.ai Linear: https://mcp.linear.app/mcp?key=secret - ✔ Connected\n\
             notion: https://user:pass@mcp.notion.com:443/mcp (HTTP) - ! Needs authentication\n\
             local: npx -y tool --token secret - ✘ Failed to connect\n",
        );
        let found: Vec<_> = servers
            .iter()
            .map(|server| (server.name.as_str(), server.status, server.host.as_deref()))
            .collect();
        assert_eq!(
            found,
            [
                (
                    "claude.ai Linear",
                    ServerStatus::Connected,
                    Some("mcp.linear.app")
                ),
                ("notion", ServerStatus::NeedsSignIn, Some("mcp.notion.com")),
                ("local", ServerStatus::Failed, None),
            ]
        );
        assert!(!serde_json::to_string(&servers).unwrap().contains("secret"));
    }

    #[test]
    fn codex_lists_plugins_a_person_would_know() {
        let plugins = codex_plugins(
            &json!({"marketplaces": [{"name": "m", "plugins": [
                {"id": "github@m", "name": "github", "enabled": true, "interface": {
                    "displayName": "GitHub", "shortDescription": "Triage PRs",
                    "logoUrl": "https://files.example/logo.png",
                }},
                {"id": "internal@m", "name": "internal", "enabled": true, "interface": null},
                {"id": "off@m", "name": "off", "enabled": false,
                 "interface": {"displayName": "Off"}},
            ]}]}),
            Path::new("/nowhere"),
        );
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins[0].name, "GitHub");
        assert_eq!(
            plugins[0].icon.as_deref(),
            Some("https://files.example/logo.png")
        );
    }

    #[test]
    fn codex_servers_never_carry_their_environment() {
        let servers = codex_servers(&json!([
            {"name": "db", "enabled": true, "auth_status": "unsupported",
             "transport": {"type": "stdio", "command": "db", "env": {"KEY": "secret"}}},
            {"name": "web", "enabled": true, "auth_status": "not_logged_in",
             "transport": {"type": "streamable_http", "url": "https://mcp.example.com/a"}},
            {"name": "old", "enabled": false, "transport": {}},
        ]));
        assert_eq!(servers[1].status, ServerStatus::NeedsSignIn);
        assert_eq!(servers[1].host.as_deref(), Some("mcp.example.com"));
        assert_eq!(servers[2].status, ServerStatus::Disabled);
        assert!(!serde_json::to_string(&servers).unwrap().contains("secret"));
    }

    #[test]
    fn cached_icons_stay_in_the_cache() {
        assert_eq!(cached_icon(Path::new("/"), "..", "etc"), None);
        assert_eq!(cached_icon(Path::new("/"), "a/b", "etc"), None);
    }

    /// Asks the CLIs installed here. Run with `cargo test live_ -- --ignored`.
    #[test]
    #[ignore = "needs the agent CLIs"]
    fn live_extras_of_installed_clis() {
        for id in [ProviderId::Claude, ProviderId::Openai, ProviderId::Grok] {
            let started = std::time::Instant::now();
            match list(id, Some(env!("CARGO_MANIFEST_DIR"))) {
                Ok(extras) => println!(
                    "{id:?}: {} skills, plugins {:?}, {:?}",
                    extras.skills.len(),
                    extras
                        .plugins
                        .iter()
                        .map(|plugin| (
                            plugin.name.as_str(),
                            plugin
                                .icon
                                .as_deref()
                                .map(|icon| icon.chars().take(22).collect::<String>())
                        ))
                        .collect::<Vec<_>>(),
                    started.elapsed()
                ),
                Err(error) => println!("{id:?}: {error}"),
            }
            println!("  servers {:?}", servers(id, None));
        }
    }
}
