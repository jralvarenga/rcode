//! The MCP servers rcode gives its agents, and the file it keeps them in.
//!
//! The file holds secrets, so only this user can read it, and the page never
//! gets them back: it sees which values are saved, and sends their names to
//! keep them. T3 Code's settings work the same way.
use super::oauth::Grant;
use crate::{cli::environment::Environment, secrets::vault::VaultRef};
use regex::Regex;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs,
    io::Write,
    net::IpAddr,
    path::Path,
    sync::LazyLock,
};

const LONGEST_NAME: usize = 48;
/// rcode's own server is called this, and the CLIs name tools after servers.
const RESERVED: &str = "rcode";

/// `${NAME}` and `${NAME:-default}` as in Claude Code's files, and
/// `${env:NAME}` as in Cursor's.
static REFERENCE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\$\{(?:env:)?([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}").unwrap());

/// Everything in `mcp.json`.
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Saved {
    pub servers: BTreeMap<String, Server>,
    /// Servers of the agents' own that rcode's chats leave out, by name.
    pub agent_servers_off: BTreeSet<String>,
    pub sign_ins: BTreeMap<String, Grant>,
}

#[derive(Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Server {
    pub is_enabled: bool,
    pub transport: Transport,
}

#[derive(Clone, PartialEq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Transport {
    Stdio {
        command: String,
        args: Vec<String>,
        env: Vec<Variable>,
    },
    Http {
        url: String,
        headers: Vec<Variable>,
        oauth: Option<Client>,
    },
}

/// An environment variable or a header.
#[derive(Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Variable {
    pub name: String,
    pub value: String,
    pub is_secret: bool,
    /// Where 1Password keeps it, in place of `value`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<VaultRef>,
}

/// A client the person registered with the server's sign-in, for the servers
/// that don't let rcode register one.
#[derive(Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Client {
    pub id: String,
    pub secret: Option<String>,
    /// Where 1Password keeps the secret, in place of `secret`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference: Option<VaultRef>,
    /// Who the client belongs to, when it isn't the server's own address.
    pub issuer: Option<String>,
    /// Where the secret may go, when it isn't the issuer's own address.
    pub token_endpoint: Option<String>,
}

/// A server as the page shows and edits it.
#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Form {
    Stdio {
        command: String,
        args: Vec<String>,
        env: Vec<Field>,
    },
    Http {
        url: String,
        headers: Vec<Field>,
        oauth: Option<ClientForm>,
    },
}

/// A variable whose saved secret stays behind.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Field {
    pub name: String,
    /// Empty for a saved secret, and when it comes back empty it's kept.
    pub value: String,
    pub is_secret: bool,
    /// The name its secret is saved under.
    pub saved_as: Option<String>,
    /// Where 1Password keeps it. It isn't a secret, so the page gets it back.
    #[serde(default)]
    pub reference: Option<VaultRef>,
    /// A one-use reference an agent got from `request_secret`, in place of
    /// the value. Only agents send it, and it never comes back.
    #[serde(default, skip_serializing)]
    pub secret_ref: Option<RefUse>,
}

/// Where a secret's value is, and what goes before it, such as `Bearer `.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefUse {
    pub secret_ref: String,
    #[serde(default)]
    pub prefix: Option<String>,
}

impl RefUse {
    fn value(&self, values: &BTreeMap<String, String>) -> Result<String, String> {
        let value = values
            .get(&self.secret_ref)
            .ok_or("That secretRef isn't valid.")?;
        Ok(format!(
            "{}{value}",
            self.prefix.as_deref().unwrap_or_default()
        ))
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientForm {
    id: String,
    /// What was typed. Never sent to the page.
    secret: Option<String>,
    has_saved_secret: bool,
    #[serde(default)]
    reference: Option<VaultRef>,
    issuer: Option<String>,
    token_endpoint: Option<String>,
    /// What an agent sends in place of `secret`.
    #[serde(default, skip_serializing)]
    secret_ref: Option<RefUse>,
}

impl Saved {
    pub fn read(path: &Path) -> Result<Self, String> {
        match fs::read(path) {
            // Without the reason, since it can quote what is in the file.
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|_| format!("{} can't be read.", path.display())),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(error) => Err(error.to_string()),
        }
    }

    /// Replaces the file at once, readable only by this user.
    pub fn write(&self, path: &Path) -> Result<(), String> {
        let folder = path.parent().ok_or("rcode has no data folder.")?;
        fs::create_dir_all(folder).map_err(|error| error.to_string())?;
        // Temporary files start out readable only by their owner.
        let mut file =
            tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
        let json = serde_json::to_vec_pretty(self).map_err(|error| error.to_string())?;
        file.write_all(&json).map_err(|error| error.to_string())?;
        file.persist(path).map_err(|error| error.to_string())?;
        Ok(())
    }

    /// Adds a server, or changes the one there is. A sign-in belongs to an
    /// address and a client, so it goes when either changes.
    pub fn put(&mut self, name: &str, form: Form, is_new: bool) -> Result<(), String> {
        check_name(name)?;
        let before = self.servers.get(name);
        if is_new && before.is_some() {
            return Err(format!("rcode already has a server called {name}."));
        }
        if !is_new && before.is_none() {
            return Err(format!("{name} was removed."));
        }
        let transport = form.fill(before.map(|server| &server.transport))?;
        let is_same_place =
            before.is_some_and(|server| server.transport.place() == transport.place());
        let server = Server {
            is_enabled: before.is_none_or(|server| server.is_enabled),
            transport,
        };
        self.servers.insert(name.to_owned(), server);
        if !is_same_place {
            self.sign_ins.remove(name);
        }
        Ok(())
    }

    pub fn remove(&mut self, name: &str) {
        self.servers.remove(name);
        self.sign_ins.remove(name);
    }

    /// Leaves out a server the agents have on their own, or brings it back.
    pub fn leave_out(&mut self, name: String, is_off: bool) -> Result<(), String> {
        if !is_off {
            self.agent_servers_off.remove(&name);
            return Ok(());
        }
        if name.starts_with(RESERVED) {
            return Err(format!(
                "{name} can't be left out, because rcode's own tools have that name too."
            ));
        }
        self.agent_servers_off.insert(name);
        Ok(())
    }

    /// The agents' own servers to leave out. The CLIs go by name, so one that
    /// rcode gives them too, its own tools included, would be left out as well.
    pub fn left_out(&self) -> Vec<String> {
        self.agent_servers_off
            .iter()
            .filter(|name| !name.starts_with(RESERVED))
            .filter(|name| !self.servers.get(*name).is_some_and(|own| own.is_enabled))
            .cloned()
            .collect()
    }
}

/// The CLIs build tool names from it, so it only has what all of them take.
fn check_name(name: &str) -> Result<(), String> {
    let is_plain = name.starts_with(|ch: char| ch.is_ascii_lowercase())
        && name
            .chars()
            .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, '-' | '_'));
    if !is_plain || name.len() > LONGEST_NAME {
        return Err(
            "A server's name has lowercase letters, digits, - and _, and starts with a letter."
                .into(),
        );
    }
    if name.starts_with(RESERVED) {
        return Err("Names that start with rcode are for rcode's own tools.".into());
    }
    Ok(())
}

impl Transport {
    /// What a sign-in is for. `None` for a command, which has none.
    fn place(&self) -> Option<(&str, Option<&Client>)> {
        match self {
            Self::Stdio { .. } => None,
            Self::Http { url, oauth, .. } => Some((url, oauth.as_ref())),
        }
    }

    pub fn form(&self) -> Form {
        let fields = |variables: &[Variable]| variables.iter().map(Variable::field).collect();
        match self {
            Self::Stdio { command, args, env } => Form::Stdio {
                command: command.clone(),
                args: args.clone(),
                env: fields(env),
            },
            Self::Http {
                url,
                headers,
                oauth,
            } => Form::Http {
                url: url.clone(),
                headers: fields(headers),
                oauth: oauth.as_ref().map(|client| ClientForm {
                    id: client.id.clone(),
                    secret: None,
                    has_saved_secret: client.secret.is_some() || client.reference.is_some(),
                    reference: client.reference.clone(),
                    issuer: client.issuer.clone(),
                    token_endpoint: client.token_endpoint.clone(),
                    secret_ref: None,
                }),
            },
        }
    }

    /// What it reads from 1Password.
    pub fn vault_refs(&self) -> Vec<VaultRef> {
        let (variables, client) = match self {
            Self::Stdio { env, .. } => (env, None),
            Self::Http { headers, oauth, .. } => (headers, oauth.as_ref()),
        };
        let variables = variables.iter().filter_map(|one| one.reference.clone());
        variables
            .chain(client.and_then(|client| client.reference.clone()))
            .collect()
    }

    /// Puts what was read from 1Password in its place, or says which one is
    /// missing, since a server would start without its credential.
    pub fn with_vault(mut self, values: &HashMap<VaultRef, String>) -> Result<Self, VaultRef> {
        let find = |one: &VaultRef| values.get(one).cloned().ok_or_else(|| one.clone());
        let (variables, client) = match &mut self {
            Self::Stdio { env, .. } => (env, None),
            Self::Http { headers, oauth, .. } => (headers, oauth.as_mut()),
        };
        for variable in variables {
            if let Some(reference) = &variable.reference {
                variable.value = find(reference)?;
            }
        }
        if let Some(client) = client
            && let Some(reference) = &client.reference
        {
            client.secret = Some(find(reference)?);
        }
        Ok(self)
    }

    /// Puts the variables of the login shell where it names them. A server
    /// that names one that isn't set would start without its credential, so
    /// the names are returned instead.
    pub fn expand(&self, env: &Environment) -> Result<Self, Vec<String>> {
        let mut missing = BTreeSet::new();
        let mut expand = |text: &str| {
            let text = REFERENCE.replace_all(text, |found: &regex::Captures| {
                let value = env.var(&found[1]);
                match (value, found.get(2)) {
                    (Some(value), None) => value,
                    // As in a shell, a default also replaces an empty value.
                    (value, Some(default)) => value
                        .filter(|value| !value.is_empty())
                        .unwrap_or_else(|| default.as_str().to_owned()),
                    (None, None) => {
                        missing.insert(found[1].to_owned());
                        String::new()
                    }
                }
            });
            text.into_owned()
        };
        let expanded = match self {
            Self::Stdio {
                command,
                args,
                env: variables,
            } => Self::Stdio {
                command: expand(command),
                args: args.iter().map(|arg| expand(arg)).collect(),
                env: variables.iter().map(|one| one.map(&mut expand)).collect(),
            },
            Self::Http {
                url,
                headers,
                oauth,
            } => Self::Http {
                url: expand(url),
                headers: headers.iter().map(|one| one.map(&mut expand)).collect(),
                oauth: oauth.as_ref().map(|client| Client {
                    id: expand(&client.id),
                    secret: client.secret.as_deref().map(&mut expand),
                    ..client.clone()
                }),
            },
        };
        if missing.is_empty() {
            Ok(expanded)
        } else {
            Err(missing.into_iter().collect())
        }
    }
}

impl Variable {
    fn field(&self) -> Field {
        Field {
            name: self.name.clone(),
            value: if self.is_secret {
                String::new()
            } else {
                self.value.clone()
            },
            is_secret: self.is_secret,
            saved_as: self.is_secret.then(|| self.name.clone()),
            reference: self.reference.clone(),
            secret_ref: None,
        }
    }

    fn map(&self, change: &mut impl FnMut(&str) -> String) -> Self {
        Self {
            value: change(&self.value),
            ..self.clone()
        }
    }
}

impl Form {
    /// The one-use references it names, which have to be read first.
    pub fn refs(&self) -> Vec<String> {
        let (fields, client) = match self {
            Self::Stdio { env, .. } => (env, None),
            Self::Http { headers, oauth, .. } => (headers, oauth.as_ref()),
        };
        let fields = fields.iter().filter_map(|field| field.secret_ref.as_ref());
        let client = client.and_then(|client| client.secret_ref.as_ref());
        fields
            .chain(client)
            .map(|used| used.secret_ref.clone())
            .collect()
    }

    /// Whether it says itself where 1Password keeps something. Only the person
    /// may: an agent could have any of their passwords sent to a server.
    pub fn names_vault(&self) -> bool {
        match self {
            Self::Stdio { env, .. } => env.iter().any(|field| field.reference.is_some()),
            Self::Http { headers, oauth, .. } => {
                headers.iter().any(|field| field.reference.is_some())
                    || oauth.as_ref().is_some_and(|form| form.reference.is_some())
            }
        }
    }

    /// Whether it keeps a saved secret and gives it to another command or
    /// address than the one it was saved for. An agent never sees the secret,
    /// and this would hand it over.
    pub fn moves_secrets(&self, before: &Transport) -> bool {
        let keeps = |fields: &[Field]| {
            fields
                .iter()
                .any(|field| field.saved_as.is_some() && field.secret_ref.is_none())
        };
        match (self, before) {
            (
                Self::Stdio { command, args, env },
                Transport::Stdio {
                    command: old_command,
                    args: old_args,
                    env: old_env,
                },
            ) => {
                // A new variable, such as `NODE_OPTIONS` or a package
                // registry, can make the same command run something else.
                let is_env_changed = env.iter().any(|field| {
                    let is_kept = field.saved_as.is_some() && field.value.is_empty();
                    field.secret_ref.is_none()
                        && !is_kept
                        && !old_env.iter().any(|old| {
                            old.name == field.name.trim()
                                && old.value == field.value
                                && old.reference.is_none()
                        })
                });
                keeps(env)
                    && (command.trim() != old_command || args != old_args || is_env_changed)
            }
            (
                Self::Http {
                    url,
                    headers,
                    oauth,
                },
                Transport::Http {
                    url: old_url,
                    oauth: old_client,
                    ..
                },
            ) => {
                let is_moved = url.trim() != old_url;
                let client = oauth
                    .as_ref()
                    .filter(|form| form.has_saved_secret && form.secret_ref.is_none());
                let is_client_moved = client.is_some_and(|form| {
                    is_moved
                        || old_client.as_ref().is_none_or(|old| {
                            form.id.trim() != old.id
                                || form.issuer != old.issuer
                                || form.token_endpoint != old.token_endpoint
                        })
                });
                (is_moved && keeps(headers)) || is_client_moved
            }
            // Nothing is kept from a server of the other kind.
            _ => false,
        }
    }

    /// The form with the values of its references in their place.
    pub fn with_refs(mut self, values: &BTreeMap<String, String>) -> Result<Self, String> {
        let (fields, client) = match &mut self {
            Self::Stdio { env, .. } => (env, None),
            Self::Http { headers, oauth, .. } => (headers, oauth.as_mut()),
        };
        for field in fields.iter_mut() {
            if let Some(used) = field.secret_ref.take() {
                field.value = used.value(values)?;
                field.is_secret = true;
                field.saved_as = None;
            }
        }
        if let Some(client) = client
            && let Some(used) = client.secret_ref.take()
        {
            client.secret = Some(used.value(values)?);
        }
        Ok(self)
    }

    /// Turns what was typed into a server, with the secrets that were kept.
    fn fill(self, before: Option<&Transport>) -> Result<Transport, String> {
        match self {
            Self::Stdio { command, args, env } => {
                let command = command.trim().to_owned();
                if command.is_empty() {
                    return Err("Enter the command that starts the server.".into());
                }
                let saved = match before {
                    Some(Transport::Stdio { env, .. }) => env.as_slice(),
                    _ => &[],
                };
                Ok(Transport::Stdio {
                    command,
                    args,
                    env: fill_all(env, saved, false)?,
                })
            }
            Self::Http {
                url,
                headers,
                oauth,
            } => {
                let url = url.trim().to_owned();
                check_url(&url)?;
                let (saved, client) = match before {
                    Some(Transport::Http { headers, oauth, .. }) => {
                        (headers.as_slice(), oauth.as_ref())
                    }
                    _ => (&[][..], None),
                };
                Ok(Transport::Http {
                    url,
                    headers: fill_all(headers, saved, true)?,
                    oauth: oauth.map(|form| form.fill(client)).transpose()?,
                })
            }
        }
    }
}

fn fill_all(
    fields: Vec<Field>,
    saved: &[Variable],
    are_headers: bool,
) -> Result<Vec<Variable>, String> {
    let mut seen = HashSet::new();
    fields
        .into_iter()
        .map(|field| {
            let name = field.name.trim().to_owned();
            let is_name = !name.is_empty()
                && !name
                    .chars()
                    .any(|ch| ch.is_whitespace() || ch.is_control() || matches!(ch, '=' | ':'));
            if !is_name {
                return Err("Give every variable a name without spaces.".to_owned());
            }
            let key = if are_headers {
                name.to_lowercase()
            } else {
                name.clone()
            };
            if !seen.insert(key) {
                return Err(format!("{name} is there twice."));
            }
            if are_headers && field.value.contains(['\r', '\n']) {
                return Err(format!("{name} can't have more than one line."));
            }
            if let Some(reference) = field.reference {
                return Ok(Variable {
                    name,
                    value: String::new(),
                    is_secret: true,
                    reference: Some(reference.check()?),
                });
            }
            let kept = field
                .saved_as
                .filter(|_| field.value.is_empty() && field.is_secret)
                .and_then(|name| saved.iter().find(|old| old.name == name && old.is_secret));
            if let Some(old) = kept {
                return Ok(Variable {
                    name,
                    ..old.clone()
                });
            }
            let value = field.value;
            if value.is_empty() && field.is_secret {
                return Err(format!("Enter a value for {name}, or remove it."));
            }
            Ok(Variable {
                name,
                value,
                is_secret: field.is_secret,
                reference: None,
            })
        })
        .collect()
}

/// A leading reference can hold the whole address, so it's checked when used.
fn check_url(url: &str) -> Result<(), String> {
    if REFERENCE.find(url).is_some_and(|found| found.start() == 0) {
        return Ok(());
    }
    // A digit fits anywhere in an address, a port included.
    let filled = REFERENCE.replace_all(url, "1");
    let is_web = Url::parse(&filled)
        .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.has_host());
    if is_web {
        Ok(())
    } else {
        Err("Enter an address that starts with https:// or http://.".into())
    }
}

impl ClientForm {
    fn fill(self, before: Option<&Client>) -> Result<Client, String> {
        let text = |text: Option<String>| {
            text.map(|text| text.trim().to_owned())
                .filter(|text| !text.is_empty())
        };
        let id = self.id.trim().to_owned();
        if id.is_empty() {
            return Err("Enter the client ID you registered.".into());
        }
        let (issuer, token_endpoint) = (text(self.issuer), text(self.token_endpoint));
        for address in [&issuer, &token_endpoint].into_iter().flatten() {
            if safe_address(address).is_none() {
                return Err(format!("{address} isn't an https:// address."));
            }
        }
        let (secret, reference) = match (self.reference, text(self.secret)) {
            (Some(reference), _) => (None, Some(reference.check()?)),
            (None, Some(secret)) => (Some(secret), None),
            (None, None) => before
                .filter(|_| self.has_saved_secret)
                .map(|client| (client.secret.clone(), client.reference.clone()))
                .unwrap_or_default(),
        };
        Ok(Client {
            id,
            secret,
            reference,
            issuer,
            token_endpoint,
        })
    }
}

/// An address a credential may go to: https anywhere, and plain http only on
/// this computer. One with a user in it would carry another credential.
pub fn safe_address(text: &str) -> Option<Url> {
    let url = Url::parse(text).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let is_safe = url.scheme() == "https" || (url.scheme() == "http" && is_local(&url));
    is_safe.then_some(url)
}

fn is_local(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    host == "localhost"
        || host.ends_with(".localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok_and(|address| address.is_loopback())
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[test]
    fn never_leaves_out_its_own_tools() {
        let mut saved = Saved::default();
        assert!(saved.leave_out("rcode".into(), true).is_err());
        saved.leave_out("linear".into(), true).unwrap();
        // One that was left out before it was refused.
        saved.agent_servers_off.insert("rcode".into());
        assert_eq!(saved.left_out(), ["linear"]);
        saved.leave_out("linear".into(), false).unwrap();
        assert!(saved.left_out().is_empty());
    }

    pub fn http(url: &str) -> Form {
        Form::Http {
            url: url.into(),
            headers: Vec::new(),
            oauth: None,
        }
    }

    fn secret(name: &str, value: &str, saved_as: Option<&str>) -> Field {
        Field {
            name: name.into(),
            value: value.into(),
            is_secret: true,
            saved_as: saved_as.map(str::to_owned),
            secret_ref: None,
            reference: None,
        }
    }

    fn command(env: Vec<Field>) -> Form {
        Form::Stdio {
            command: "npx".into(),
            args: vec!["-y".into(), "tool".into()],
            env,
        }
    }

    fn env_of(saved: &Saved, name: &str) -> Vec<(String, String)> {
        let Transport::Stdio { env, .. } = &saved.servers[name].transport else {
            panic!("not a command");
        };
        env.iter()
            .map(|one| (one.name.clone(), one.value.clone()))
            .collect()
    }

    #[test]
    fn secrets_never_go_back_to_the_page() {
        let mut saved = Saved::default();
        saved
            .put("db", command(vec![secret("KEY", "hunter2", None)]), true)
            .unwrap();
        let form = Form::Http {
            url: "https://mcp.example.com".into(),
            headers: vec![secret("Authorization", "hunter2", None)],
            oauth: Some(ClientForm {
                id: "me".into(),
                secret: Some("hunter2".into()),
                has_saved_secret: false,
                reference: None,
                issuer: None,
                token_endpoint: None,
                secret_ref: None,
            }),
        };
        saved.put("web", form, true).unwrap();
        for server in saved.servers.values() {
            let form = serde_json::to_string(&server.transport.form()).unwrap();
            assert!(!form.contains("hunter2"), "{form}");
        }
    }

    #[test]
    fn a_saved_secret_is_kept_through_a_rename() {
        let mut saved = Saved::default();
        saved
            .put("db", command(vec![secret("KEY", "hunter2", None)]), true)
            .unwrap();
        let renamed = command(vec![secret("TOKEN", "", Some("KEY"))]);
        saved.put("db", renamed, false).unwrap();
        assert_eq!(env_of(&saved, "db"), [("TOKEN".into(), "hunter2".into())]);
        let unknown = command(vec![secret("TOKEN", "", Some("OTHER"))]);
        assert!(saved.put("db", unknown, false).is_err());
    }

    #[test]
    fn a_saved_secret_cant_be_turned_into_plain_text() {
        let mut saved = Saved::default();
        saved
            .put("db", command(vec![secret("KEY", "hunter2", None)]), true)
            .unwrap();
        let shown = Field {
            is_secret: false,
            ..secret("KEY", "", Some("KEY"))
        };
        saved.put("db", command(vec![shown]), false).unwrap();
        assert_eq!(env_of(&saved, "db"), [("KEY".into(), String::new())]);
    }

    #[test]
    fn names_fit_every_cli_and_never_pass_for_rcode() {
        let mut saved = Saved::default();
        for name in [
            "", "Linear", "1a", "a b", "a.b", "rcode", "rcode_", "rcode-x",
        ] {
            let form = http("https://a.example");
            assert!(saved.put(name, form, true).is_err(), "{name}");
        }
        assert!(
            saved
                .put("linear-2", http("https://a.example"), true)
                .is_ok()
        );
        assert!(
            saved
                .put("linear-2", http("https://b.example"), true)
                .is_err()
        );
        assert!(saved.put("gone", http("https://b.example"), false).is_err());
    }

    #[test]
    fn addresses_can_name_variables() {
        for url in [
            "https://a.example/${ID}",
            "http://localhost:${PORT}/mcp",
            "${URL}",
        ] {
            assert!(check_url(url).is_ok(), "{url}");
        }
        for url in ["", "a.example", "file:///etc/passwd", "ftp://a.example"] {
            assert!(check_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn a_new_address_ends_its_sign_in() {
        let mut saved = Saved::default();
        saved.put("web", http("https://a.example"), true).unwrap();
        saved.sign_ins.insert("web".into(), Grant::default());
        saved.put("web", http("https://a.example"), false).unwrap();
        assert!(saved.sign_ins.contains_key("web"));
        saved.put("web", http("https://b.example"), false).unwrap();
        assert!(saved.sign_ins.is_empty());
    }

    #[test]
    fn a_server_of_rcodes_is_never_left_out() {
        let mut saved = Saved {
            agent_servers_off: ["linear".into(), "db".into()].into(),
            ..Saved::default()
        };
        saved
            .put("linear", http("https://a.example"), true)
            .unwrap();
        assert_eq!(saved.left_out(), ["db"]);
        // While rcode's is off, the agent's own would start in its place.
        saved.servers.get_mut("linear").unwrap().is_enabled = false;
        assert_eq!(saved.left_out(), ["db", "linear"]);
    }

    #[test]
    fn credentials_only_go_where_they_are_safe() {
        for url in [
            "https://a.example",
            "http://127.0.0.1:1/x",
            "http://[::1]/x",
        ] {
            assert!(safe_address(url).is_some(), "{url}");
        }
        for url in [
            "http://a.example",
            "https://me:pw@a.example",
            "ftp://localhost",
        ] {
            assert!(safe_address(url).is_none(), "{url}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn references_are_filled_or_named_when_missing() {
        let env = Environment::fixture(Path::new("/tmp"));
        let server = |url: &str| Transport::Http {
            url: url.into(),
            headers: Vec::new(),
            oauth: None,
        };
        let Ok(Transport::Http { url, .. }) = server("${PATH}|${NOPE:-x}").expand(&env) else {
            panic!("not expanded");
        };
        assert_eq!(url, "/tmp:/bin:/usr/bin|x");
        let missing = server("${NOPE}/${env:NADA}").expand(&env).err();
        assert_eq!(missing, Some(vec!["NADA".into(), "NOPE".into()]));
    }

    #[cfg(unix)]
    #[test]
    fn only_this_user_can_read_the_file() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("mcp.json");
        let mut saved = Saved::default();
        saved
            .put("db", command(vec![secret("KEY", "hunter2", None)]), true)
            .unwrap();
        saved.write(&path).unwrap();
        let mode = fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o077, 0);
        let read = Saved::read(&path).unwrap();
        assert_eq!(env_of(&read, "db"), [("KEY".into(), "hunter2".into())]);
    }
}
