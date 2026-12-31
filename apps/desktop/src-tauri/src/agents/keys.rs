//! API keys the person gives rcode for its agents (FR-AG-3).
//!
//! They're in a file only this user can read, like the MCP servers' secrets,
//! and reach a CLI through its environment or its protocol, never its
//! arguments. The page only learns which ones are saved.
use super::ProviderId;
use crate::{
    app::AppHandle,
    cli::environment::{self, Environment},
};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};

const FILE: &str = "agent-keys.json";
/// Where the CLIs that would otherwise change the person's own sign-in work
/// while they use a key.
const HOMES: &str = "agent-homes";
const LONGEST: usize = 4096;
/// Codex takes its key over its protocol, not from its environment.
pub(super) const CODEX_KEY: &str = "OPENAI_API_KEY";

static FOLDER: OnceLock<PathBuf> = OnceLock::new();
static CHANGING: Mutex<()> = Mutex::new(());

pub(super) struct Key {
    /// The environment variable the CLI documents for it.
    variable: &'static str,
    label: &'static str,
}

impl Key {
    pub(super) const fn new(variable: &'static str, label: &'static str) -> Self {
        Self { variable, label }
    }
}

/// A key as the page shows it, without its value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyStatus {
    variable: &'static str,
    label: &'static str,
    is_saved: bool,
}

type Saved = BTreeMap<ProviderId, BTreeMap<String, String>>;

/// Says where the keys are, before anything starts a CLI.
pub fn set_up(app: &AppHandle) {
    if let Ok(folder) = app.path().app_data_dir() {
        let _ = FOLDER.set(folder);
    }
}

fn read(folder: &Path) -> Result<Saved, String> {
    match fs::read(folder.join(FILE)) {
        // Without the reason, since it can quote what is in the file.
        Ok(bytes) => {
            serde_json::from_slice(&bytes).map_err(|_| "The saved keys can't be read.".into())
        }
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Saved::new()),
        Err(error) => Err(error.to_string()),
    }
}

/// Replaces the file at once, readable only by this user.
fn write(folder: &Path, saved: &Saved) -> Result<(), String> {
    fs::create_dir_all(folder).map_err(|error| error.to_string())?;
    // Temporary files start out readable only by their owner.
    let mut file = tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
    let json = serde_json::to_vec_pretty(saved).map_err(|error| error.to_string())?;
    file.write_all(&json).map_err(|error| error.to_string())?;
    file.persist(folder.join(FILE))
        .map_err(|error| error.to_string())?;
    Ok(())
}

/// The environment a provider's CLI runs in, with the keys saved for it.
pub(super) fn environment(id: ProviderId, refresh: bool) -> Environment {
    let mut env = environment::get(refresh);
    if let Some(folder) = FOLDER.get() {
        // A file that can't be read is reported where the keys are edited.
        let saved = read(folder).unwrap_or_default().remove(&id);
        apply(id, saved.unwrap_or_default(), &mut env, folder);
    }
    if id == ProviderId::Copilot {
        // It would run everything without asking (FR-AG-4).
        env.unset("COPILOT_ALLOW_ALL");
    }
    env
}

fn apply(
    id: ProviderId,
    mut saved: BTreeMap<String, String>,
    env: &mut Environment,
    folder: &Path,
) {
    for key in id.definition().keys {
        let Some(value) = saved.remove(key.variable) else {
            continue;
        };
        if id != ProviderId::Openai {
            env.set(key.variable, &value);
        }
        env.add_key(key.variable, value);
    }
    // Both remember how they signed in last, and would go on with a key after
    // it's removed here, or ignore it for the account they have.
    let home = match id {
        ProviderId::Gemini => "GEMINI_CLI_HOME",
        ProviderId::Antigravity => "GEMINI_HOME",
        _ => return,
    };
    if env.has_keys() {
        let folder = folder.join(HOMES).join(id.definition().binary);
        if fs::create_dir_all(&folder).is_ok() {
            if id == ProviderId::Gemini {
                link_skills(env.home(), &folder);
            }
            env.set(home, folder);
        }
    }
}

/// Gemini looks for the person's skills in the home it's given.
fn link_skills(from: &Path, home: &Path) {
    #[cfg(unix)]
    for place in [".agents/skills", ".gemini/skills"] {
        let link = home.join(place);
        // Without them it still works, and it may have made its own.
        if let Some(parent) = link.parent().filter(|_| link.symlink_metadata().is_err())
            && fs::create_dir_all(parent).is_ok()
        {
            let _ = std::os::unix::fs::symlink(from.join(place), link);
        }
    }
    #[cfg(not(unix))]
    let _ = (from, home);
}

fn list(id: ProviderId, saved: &Saved) -> Vec<KeyStatus> {
    let saved = saved.get(&id);
    id.definition()
        .keys
        .iter()
        .map(|key| KeyStatus {
            variable: key.variable,
            label: key.label,
            is_saved: saved.is_some_and(|keys| keys.contains_key(key.variable)),
        })
        .collect()
}

fn check(id: ProviderId, variable: &str, value: &str) -> Result<(), String> {
    if !id
        .definition()
        .keys
        .iter()
        .any(|key| key.variable == variable)
    {
        return Err("This agent doesn't take that key.".into());
    }
    if value.is_empty() {
        return Err("Paste the key first.".into());
    }
    if value.len() > LONGEST || !value.bytes().all(|byte| byte.is_ascii_graphic()) {
        return Err("That doesn't look like a key. Copy it again without spaces.".into());
    }
    if id == ProviderId::Copilot && value.starts_with("ghp_") {
        return Err("Copilot doesn't take classic tokens (ghp_). Make a fine-grained one with the Copilot Requests permission.".into());
    }
    Ok(())
}

fn change(
    id: ProviderId,
    edit: impl FnOnce(&mut BTreeMap<String, String>),
) -> Result<Vec<KeyStatus>, String> {
    let folder = FOLDER.get().ok_or("rcode has no data folder.")?;
    let _changing = CHANGING.lock().unwrap();
    let mut saved = read(folder)?;
    let keys = saved.entry(id).or_default();
    edit(keys);
    if keys.is_empty() {
        saved.remove(&id);
    }
    write(folder, &saved)?;
    Ok(list(id, &saved))
}

/// The keys an agent takes, and whether each is saved.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn agent_keys(id: ProviderId) -> Result<Vec<KeyStatus>, String> {
    let folder = FOLDER.get().ok_or("rcode has no data folder.")?;
    Ok(list(id, &read(folder)?))
}

/// Saves a key, replacing the one there was.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_agent_key(
    id: ProviderId,
    variable: String,
    value: String,
) -> Result<Vec<KeyStatus>, String> {
    let value = value.trim().to_owned();
    check(id, &variable, &value)?;
    change(id, |keys| {
        keys.insert(variable, value);
    })
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remove_agent_key(id: ProviderId, variable: String) -> Result<Vec<KeyStatus>, String> {
    change(id, |keys| {
        keys.remove(&variable);
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn saved(id: ProviderId, variable: &str) -> Saved {
        let keys = BTreeMap::from([(variable.to_owned(), "secret".to_owned())]);
        Saved::from([(id, keys)])
    }

    #[test]
    fn keeps_keys_private_and_out_of_the_page() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        assert!(read(folder.path()).unwrap().is_empty());
        let keys = saved(ProviderId::Claude, "ANTHROPIC_API_KEY");
        write(folder.path(), &keys).unwrap();
        let mode = folder.path().join(FILE).metadata().unwrap().permissions();
        assert_eq!(mode.mode() & 0o077, 0);
        let read = read(folder.path()).unwrap();
        assert_eq!(read, keys);
        let shown = serde_json::to_string(&list(ProviderId::Claude, &read)).unwrap();
        assert!(shown.contains(r#""isSaved":true"#) && !shown.contains("secret"));
        assert!(!list(ProviderId::Pi, &read).iter().any(|key| key.is_saved));

        fs::write(folder.path().join(FILE), "secret").unwrap();
        assert!(!super::read(folder.path()).unwrap_err().contains("secret"));
    }

    #[test]
    fn gives_each_cli_its_key_the_way_it_takes_it() {
        let folder = tempfile::tempdir().unwrap();
        let env = |id, variable: &str| {
            let mut env = Environment::fixture(folder.path());
            let keys = saved(id, variable).remove(&id).unwrap();
            apply(id, keys, &mut env, folder.path());
            env
        };
        let claude = env(ProviderId::Claude, "ANTHROPIC_API_KEY");
        assert_eq!(claude.var("ANTHROPIC_API_KEY").as_deref(), Some("secret"));
        // Codex gets it over its protocol.
        let codex = env(ProviderId::Openai, CODEX_KEY);
        assert_eq!(codex.var(CODEX_KEY), None);
        assert_eq!(codex.key(CODEX_KEY), Some("secret"));
        // These two leave the person's own sign-in alone.
        let gemini = env(ProviderId::Gemini, "GEMINI_API_KEY");
        let home = gemini.var("GEMINI_CLI_HOME").unwrap();
        assert!(home.ends_with("gemini"));
        // And still find the person's skills.
        assert_eq!(
            fs::read_link(Path::new(&home).join(".agents/skills")).unwrap(),
            folder.path().join(".agents/skills")
        );
        let agy = env(ProviderId::Antigravity, "GEMINI_API_KEY");
        assert!(agy.var("GEMINI_HOME").unwrap().ends_with("agy"));
        // One the CLI doesn't take isn't passed on.
        let other = env(ProviderId::Kiro, "OPENAI_API_KEY");
        assert!(!other.has_keys() && other.var("OPENAI_API_KEY").is_none());
    }

    #[test]
    fn refuses_what_isnt_a_key() {
        let kiro = |value| check(ProviderId::Kiro, "KIRO_API_KEY", value);
        assert!(kiro("ksk_123").is_ok());
        for value in ["", "two words", "line\nbreak"] {
            assert!(kiro(value).is_err());
        }
        assert!(check(ProviderId::Kiro, "PATH", "x").is_err());
        assert!(check(ProviderId::Copilot, "COPILOT_GITHUB_TOKEN", "ghp_x").is_err());
    }

    #[test]
    fn every_provider_takes_a_key() {
        for provider in &super::super::PROVIDERS {
            assert!(!provider.keys.is_empty(), "{:?}", provider.id);
        }
    }
}
