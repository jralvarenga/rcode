//! The MCP servers the agents have in their own config files, so Settings can
//! list them and offer to add them to rcode's. Only read, never written, after
//! T3 Code's `AgentMcpServers`.
//!
//! The values of variables and headers stay behind: the page only gets their
//! names, and the person enters them again.
use super::config::{Field, Form};
use crate::{agents::ProviderId, cli::environment::Environment};
use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
};

/// A plain reference, alone or after how it's sent. A default (`${KEY:-sk-1}`)
/// or any other text beside it can be the secret itself.
static PLAIN_REFERENCE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:(?:Bearer|Basic|Token) )?\$\{(?:env:)?[A-Za-z_][A-Za-z0-9_]*\}$").unwrap()
});

/// A server of the agents' own, and every file that names it.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    name: String,
    /// `None` when rcode can't run it.
    server: Option<Form>,
    /// Variables and headers whose values the person enters again.
    values_to_enter: Vec<String>,
    /// Settings rcode has no place for.
    dropped: Vec<String>,
    sources: Vec<Source>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    provider: ProviderId,
    /// The file, with the home folder as `~`.
    file: String,
    /// The folder of the one project it's for.
    project: Option<String>,
    /// Turned off in the agent's own config.
    is_disabled: bool,
}

/// One server as one file has it.
struct Entry {
    name: String,
    server: Option<Form>,
    values_to_enter: Vec<String>,
    dropped: Vec<String>,
    is_disabled: bool,
    project: Option<String>,
}

type Parse = fn(&str) -> Option<Vec<Entry>>;

struct File {
    provider: ProviderId,
    path: PathBuf,
    parse: Parse,
    project: Option<PathBuf>,
}

fn files(env: &Environment, projects: &[PathBuf]) -> Vec<File> {
    use ProviderId::{Antigravity, Claude, Gemini, Grok, Openai};
    let home = env.home();
    // Without `CLAUDE_CONFIG_DIR` it's in the home folder, not in ~/.claude.
    let claude = env.data_home("CLAUDE_CONFIG_DIR", "");
    let own: [(ProviderId, PathBuf, Parse); 7] = [
        (Claude, claude.join(".claude.json"), parse_claude),
        (Openai, codex_config(env), parse_toml),
        (Grok, home.join(".cursor/mcp.json"), parse_json),
        (
            Grok,
            env.data_home("GROK_HOME", ".grok").join("config.toml"),
            parse_toml,
        ),
        (
            Antigravity,
            home.join(".gemini/config/mcp_config.json"),
            parse_json,
        ),
        (
            Antigravity,
            home.join(".gemini/antigravity/mcp_config.json"),
            parse_json,
        ),
        (Gemini, home.join(".gemini/settings.json"), parse_json),
    ];
    let in_projects: [(ProviderId, &str, Parse); 4] = [
        (Claude, ".mcp.json", parse_json),
        (Openai, ".codex/config.toml", parse_toml),
        (Grok, ".cursor/mcp.json", parse_json),
        (Gemini, ".gemini/settings.json", parse_json),
    ];
    let own = own.into_iter().map(|(provider, path, parse)| File {
        provider,
        path,
        parse,
        project: None,
    });
    let in_projects = projects
        .iter()
        // The home folder's files were read already.
        .filter(|folder| folder.is_absolute() && *folder != home)
        .flat_map(|folder| {
            in_projects.map(|(provider, name, parse)| File {
                provider,
                path: folder.join(name),
                parse,
                project: Some(folder.clone()),
            })
        });
    own.chain(in_projects).collect()
}

fn codex_config(env: &Environment) -> PathBuf {
    env.data_home("CODEX_HOME", ".codex").join("config.toml")
}

/// Every server the agents' files name, the same one in several files once.
pub fn list(env: &Environment, projects: &[PathBuf]) -> Vec<Found> {
    let mut found: Vec<Found> = Vec::new();
    let mut places: HashMap<String, usize> = HashMap::new();
    for file in files(env, projects) {
        // One the agent couldn't read either has nothing to offer.
        let entries = fs::read_to_string(&file.path)
            .ok()
            .and_then(|text| (file.parse)(&text))
            .unwrap_or_default();
        for entry in entries {
            let project = entry
                .project
                .map(PathBuf::from)
                .or_else(|| file.project.clone());
            let source = Source {
                provider: file.provider,
                file: tilde(env, &file.path),
                project: project.map(|folder| tilde(env, &folder)),
                is_disabled: entry.is_disabled,
            };
            let key = serde_json::to_string(&(&entry.name, &entry.server)).unwrap_or_default();
            if let Some(known) = places.get(&key).map(|at| &mut found[*at]) {
                known.sources.push(source);
                for setting in entry.dropped {
                    if !known.dropped.contains(&setting) {
                        known.dropped.push(setting);
                    }
                }
                continue;
            }
            places.insert(key, found.len());
            found.push(Found {
                name: entry.name,
                server: entry.server,
                values_to_enter: entry.values_to_enter,
                dropped: entry.dropped,
                sources: vec![source],
            });
        }
    }
    found.sort_by_key(|server| server.name.to_lowercase());
    found
}

/// The servers of Codex's own, and whether each is a command. It joins what a
/// session adds with them by name, and refuses a command with an address.
pub struct CodexServers {
    /// In the person's config, which Codex always reads.
    pub own: HashMap<String, bool>,
    /// In the folder's and those above it in its repository, which it reads once
    /// the person trusts them.
    pub folder: HashMap<String, bool>,
}

pub fn codex_servers(env: &Environment, folder: &Path) -> CodexServers {
    let read = |path: PathBuf| -> HashMap<String, bool> {
        let entries = fs::read_to_string(path)
            .ok()
            .and_then(|text| parse_toml(&text))
            .unwrap_or_default();
        entries
            .into_iter()
            .map(|entry| (entry.name, matches!(entry.server, Some(Form::Stdio { .. }))))
            .collect()
    };
    let root = folder.ancestors().find(|above| above.join(".git").exists());
    // The nearest one has the last word, so it's read last.
    let mut folders: Vec<_> = folder
        .ancestors()
        .take_while(|above| root.is_some_and(|root| above.starts_with(root)))
        .collect();
    if folders.is_empty() {
        folders.push(folder);
    }
    CodexServers {
        own: read(codex_config(env)),
        folder: folders
            .into_iter()
            .rev()
            .flat_map(|above| read(above.join(".codex/config.toml")))
            .collect(),
    }
}

fn tilde(env: &Environment, path: &Path) -> String {
    match path.strip_prefix(env.home()) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

fn text(entry: &Map<String, Value>, key: &str) -> Option<String> {
    entry.get(key)?.as_str().map(str::to_owned)
}

fn texts(entry: &Map<String, Value>, key: &str) -> Vec<String> {
    let items = entry.get(key).and_then(Value::as_array);
    items
        .into_iter()
        .flatten()
        .filter_map(|item| item.as_str().map(str::to_owned))
        .collect()
}

/// Collects variables or headers, the first of each name.
struct Fields {
    fields: Vec<Field>,
    seen: HashSet<String>,
    to_enter: Vec<String>,
    are_headers: bool,
}

impl Fields {
    fn new(are_headers: bool) -> Self {
        Self {
            fields: Vec::new(),
            seen: HashSet::new(),
            to_enter: Vec::new(),
            are_headers,
        }
    }

    fn add(&mut self, name: &str, value: String, is_secret: bool) {
        let name = name.trim();
        let key = if self.are_headers {
            name.to_lowercase()
        } else {
            name.to_owned()
        };
        if name.is_empty() || !self.seen.insert(key) {
            return;
        }
        if is_secret {
            self.to_enter.push(name.to_owned());
        }
        self.fields.push(Field {
            name: name.to_owned(),
            value: if is_secret { String::new() } else { value },
            is_secret,
            saved_as: None,
            secret_ref: None,
            reference: None,
        });
    }

    /// Adds what a table says. A value that is written out stays behind.
    fn add_table(&mut self, table: Option<&Value>) {
        for (name, value) in table.and_then(Value::as_object).into_iter().flatten() {
            if let Some(value) = value.as_str() {
                let is_plain = value.is_empty() || PLAIN_REFERENCE.is_match(value);
                self.add(name, value.to_owned(), !is_plain);
            }
        }
    }
}

const JSON_KEYS: [&str; 10] = [
    "type",
    "command",
    "args",
    "env",
    "url",
    "serverUrl",
    "httpUrl",
    "headers",
    "disabled",
    "enabled",
];

fn json_entry(name: &str, value: &Value, project: Option<&str>) -> Option<Entry> {
    let entry = value.as_object()?;
    let kind = text(entry, "type");
    let address = ["httpUrl", "url", "serverUrl"]
        .into_iter()
        .find_map(|key| text(entry, key));
    let mut fields = Fields::new(!entry.contains_key("command"));
    let server = if let Some(command) = text(entry, "command") {
        fields.add_table(entry.get("env"));
        Some(Form::Stdio {
            command,
            args: texts(entry, "args"),
            env: std::mem::take(&mut fields.fields),
        })
    } else {
        let url = address?;
        // rcode only speaks the transport that replaced these.
        if matches!(kind.as_deref(), Some("sse" | "ws")) {
            None
        } else {
            fields.add_table(entry.get("headers"));
            Some(Form::Http {
                url,
                headers: std::mem::take(&mut fields.fields),
                oauth: None,
            })
        }
    };
    let is_disabled = match entry.get("enabled") {
        Some(enabled) => enabled == false,
        None => entry
            .get("disabled")
            .is_some_and(|disabled| disabled == true),
    };
    Some(Entry {
        name: name.to_owned(),
        server,
        values_to_enter: fields.to_enter,
        dropped: unknown_keys(entry, &JSON_KEYS),
        is_disabled,
        project: project.map(str::to_owned),
    })
}

fn unknown_keys(entry: &Map<String, Value>, known: &[&str]) -> Vec<String> {
    entry
        .keys()
        .filter(|key| !known.contains(&key.as_str()))
        .cloned()
        .collect()
}

fn json_servers(servers: &Value, project: Option<&str>) -> Vec<Entry> {
    let servers = servers.as_object();
    servers
        .into_iter()
        .flatten()
        .filter_map(|(name, entry)| json_entry(name, entry, project))
        .collect()
}

/// The `mcpServers` most CLIs share.
fn parse_json(text: &str) -> Option<Vec<Entry>> {
    let file: Value = serde_json::from_str(&without_comments(text)).ok()?;
    Some(json_servers(&file["mcpServers"], None))
}

/// Claude's own file has the person's servers, then those of each project.
fn parse_claude(text: &str) -> Option<Vec<Entry>> {
    let file: Value = serde_json::from_str(text).ok()?;
    let mut entries = json_servers(&file["mcpServers"], None);
    for (folder, project) in file["projects"].as_object().into_iter().flatten() {
        entries.extend(json_servers(&project["mcpServers"], Some(folder)));
    }
    Some(entries)
}

const TOML_KEYS: [&str; 9] = [
    "command",
    "args",
    "env",
    "env_vars",
    "url",
    "bearer_token_env_var",
    "http_headers",
    "env_http_headers",
    "enabled",
];

/// Codex's `[mcp_servers.<name>]` tables, which Grok Build has too.
fn parse_toml(text: &str) -> Option<Vec<Entry>> {
    let file: Value = toml::from_str(text).ok()?;
    let servers = file["mcp_servers"].as_object();
    let entries = servers.into_iter().flatten().filter_map(|(name, value)| {
        let entry = value.as_object()?;
        let mut fields = Fields::new(!entry.contains_key("command"));
        let server = if let Some(command) = self::text(entry, "command") {
            fields.add_table(entry.get("env"));
            // Passed on from the environment, unless it isn't set there.
            let passed = entry.get("env_vars").and_then(Value::as_array);
            for item in passed.into_iter().flatten() {
                if let Some(name) = item.as_str().or_else(|| item["name"].as_str()) {
                    fields.add(name, format!("${{{}:-}}", name.trim()), false);
                }
            }
            Form::Stdio {
                command,
                args: texts(entry, "args"),
                env: std::mem::take(&mut fields.fields),
            }
        } else {
            let url = self::text(entry, "url")?;
            fields.add_table(entry.get("http_headers"));
            if let Some(name) = self::text(entry, "bearer_token_env_var") {
                fields.add(
                    "Authorization",
                    format!("Bearer ${{{}}}", name.trim()),
                    false,
                );
            }
            let named = entry.get("env_http_headers").and_then(Value::as_object);
            for (header, name) in named.into_iter().flatten() {
                if let Some(name) = name.as_str() {
                    fields.add(header, format!("${{{}:-}}", name.trim()), false);
                }
            }
            Form::Http {
                url,
                headers: std::mem::take(&mut fields.fields),
                oauth: None,
            }
        };
        Some(Entry {
            name: name.clone(),
            server: Some(server),
            values_to_enter: fields.to_enter,
            dropped: unknown_keys(entry, &TOML_KEYS),
            is_disabled: entry.get("enabled").is_some_and(|enabled| enabled == false),
            project: None,
        })
    });
    Some(entries.collect())
}

/// Blanks out the comments some of these files have, outside of strings.
fn without_comments(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_string = false;
    while let Some(ch) = chars.next() {
        match (ch, chars.peek()) {
            ('\\', Some(_)) if in_string => {
                out.push(ch);
                out.extend(chars.next());
                continue;
            }
            ('"', _) => in_string = !in_string,
            ('/', Some('/')) if !in_string => {
                while chars.next_if(|next| *next != '\n').is_some() {}
                continue;
            }
            ('/', Some('*')) if !in_string => {
                chars.next();
                let mut last = ' ';
                for next in chars.by_ref() {
                    if last == '*' && next == '/' {
                        break;
                    }
                    last = next;
                }
                continue;
            }
            _ => {}
        }
        out.push(ch);
    }
    out
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use serde_json::json;

    fn home(files: &[(&str, &str)]) -> (tempfile::TempDir, Environment) {
        let folder = tempfile::tempdir().unwrap();
        for (name, text) in files {
            let path = folder.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        let env = Environment::fixture(folder.path());
        (folder, env)
    }

    #[test]
    fn written_values_stay_behind_and_references_come_along() {
        let (_home, env) = home(&[
            (
                ".claude.json",
                r#"{"mcpServers": {"db": {"command": "npx", "args": ["db"], "timeout": 5,
                    "env": {"KEY": "hunter2", "URL": "${DB_URL}", "OLD": "${X:-hunter2}"}}}}"#,
            ),
            (
                ".codex/config.toml",
                "[mcp_servers.web]\nurl = \"https://a.example\"\n\
                 bearer_token_env_var = \"WEB_TOKEN\"\nhttp_headers = { X-Key = \"hunter2\" }\n",
            ),
        ]);
        let found = serde_json::to_value(list(&env, &[])).unwrap();
        assert!(!found.to_string().contains("hunter2"), "{found}");
        assert_eq!(found[0]["valuesToEnter"], json!(["KEY", "OLD"]));
        assert_eq!(found[0]["dropped"], json!(["timeout"]));
        assert_eq!(found[1]["valuesToEnter"], json!(["X-Key"]));
        let headers = &found[1]["server"]["headers"];
        assert_eq!(headers[1]["value"], "Bearer ${WEB_TOKEN}");
    }

    #[test]
    fn the_same_server_is_listed_once_with_every_file() {
        let same = r#"{"mcpServers": {"neon": {"type": "http", "url": "https://mcp.neon.tech"}}}"#;
        let (folder, env) = home(&[
            (".gemini/settings.json", &format!("// mine\n{same}")),
            (".gemini/config/mcp_config.json", same),
            ("app/.mcp.json", same),
        ]);
        let project = folder.path().join("app");
        let found = serde_json::to_value(list(&env, &[project])).unwrap();
        assert_eq!(found.as_array().unwrap().len(), 1);
        let sources: Vec<_> = found[0]["sources"]
            .as_array()
            .unwrap()
            .iter()
            .map(|source| (source["provider"].as_str().unwrap(), &source["project"]))
            .collect();
        assert_eq!(
            sources,
            [
                ("antigravity", &Value::Null),
                ("gemini", &Value::Null),
                ("claude", &json!("~/app")),
            ]
        );
    }

    #[test]
    fn claude_keeps_servers_per_project_too() {
        let entries = parse_claude(
            r#"{"projects": {"/work/app": {"mcpServers": {
                "old": {"type": "sse", "url": "https://a.example/sse"},
                "off": {"command": "x", "disabled": true}}}}}"#,
        )
        .unwrap();
        let [off, old] = &entries[..] else {
            panic!("{} entries", entries.len());
        };
        assert_eq!(off.project.as_deref(), Some("/work/app"));
        assert!(off.is_disabled);
        assert!(old.server.is_none());
    }

    #[test]
    fn codex_also_reads_the_folders_above_up_to_the_repository() {
        let server = |name: &str| format!("[mcp_servers.{name}]\ncommand = \"x\"\n");
        let (folder, env) = home(&[
            ("work/.codex/config.toml", &server("outside")),
            ("work/repo/.git/HEAD", ""),
            ("work/repo/.codex/config.toml", &server("root")),
            ("work/repo/app/.codex/config.toml", &server("app")),
        ]);
        let known = codex_servers(&env, &folder.path().join("work/repo/app"));
        let mut names: Vec<_> = known.folder.into_keys().collect();
        names.sort();
        assert_eq!(names, ["app", "root"]);
    }

    #[test]
    fn comments_inside_strings_are_text() {
        let text = r#"{"a": "https://x // y", /* no */ "b": "\"//"} // end"#;
        let value: Value = serde_json::from_str(&without_comments(text)).unwrap();
        assert_eq!(value, json!({"a": "https://x // y", "b": "\"//"}));
    }

    /// Prints only names and files, never what is in them.
    #[test]
    #[ignore = "reads the agents' own files on this computer"]
    fn live_found_servers() {
        for found in list(&crate::cli::environment::get(false), &[]) {
            let files: Vec<_> = found.sources.iter().map(|from| &from.file).collect();
            let has_server = found.server.is_some();
            println!("{} {files:?} usable: {has_server}", found.name);
        }
    }
}
