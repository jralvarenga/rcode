//! The context `bkt` calls Bitbucket Cloud through. `bkt api` only works
//! through one, and signing in doesn't make it, so rcode adds its own when
//! there is none for Cloud. It never changes one the person made, nor which
//! one is active when there is one.
use super::{environment, process};
use serde_json::Value;
use std::{
    collections::HashSet,
    sync::{Mutex, atomic::AtomicBool},
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(30);
/// Names for rcode's own context, in case the person has one called the same.
const NAMES: [&str; 3] = ["rcode", "rcode-cloud", "rcode-bitbucket"];

/// The Cloud context to pass as `--context`, made when there is none.
pub(crate) fn context() -> Result<String, String> {
    if let Some(name) = pick_context(&status()?) {
        return Ok(name);
    }
    // Several reads start together, and only one should make it.
    static MAKING: Mutex<()> = Mutex::new(());
    let _making = MAKING.lock().unwrap_or_else(|error| error.into_inner());
    let status = status()?;
    if let Some(name) = pick_context(&status) {
        return Ok(name);
    }
    let host = cloud_key(&status).ok_or("Sign in to Bitbucket in Settings → Accounts.")?;
    let name = free_name(&status).ok_or("bkt needs a context for Bitbucket Cloud.")?;
    create(&host, name, name)?;
    // bkt wants a workspace before it can list them. rcode's calls name theirs
    // and never use this one, but the person's own `bkt` commands do.
    let workspaces = run(&[
        "api".into(),
        "/user/workspaces".into(),
        format!("--context={name}"),
    ])
    .ok()
    .and_then(|text| serde_json::from_str::<Value>(&text).ok())
    .unwrap_or_default();
    if let Some(workspace) = first_workspace(&workspaces) {
        // The one just made works as it is.
        let _ = create(&host, name, &workspace);
    }
    Ok(name.to_owned())
}

fn create(host: &str, name: &str, workspace: &str) -> Result<(), String> {
    run(&[
        "context".into(),
        "create".into(),
        name.into(),
        format!("--host={host}"),
        format!("--workspace={workspace}"),
    ])
    .map(|_| ())
    .map_err(|_| "bkt couldn't make a context for Bitbucket Cloud.".into())
}

fn status() -> Result<Value, String> {
    let text = run(&["auth".into(), "status".into(), "--json".into()])?;
    serde_json::from_str(&text).map_err(|_| "Bitbucket's CLI couldn't be read.".into())
}

fn run(args: &[String]) -> Result<String, String> {
    let env = environment::get(false);
    let path = env
        .resolve("bkt")
        .ok_or("Bitbucket's CLI (bkt) isn't installed.")?;
    let mut command = env.command(&path);
    command
        .env("NO_PROMPT", "1")
        .env("NO_COLOR", "1")
        .args(args);
    if let Some(home) = std::env::var_os("HOME") {
        command.current_dir(home);
    }
    let result = process::run(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or("Bitbucket's CLI couldn't start.")?;
    if result.success() {
        Ok(result.text())
    } else if result.status.is_none() {
        Err("Bitbucket took too long to answer.".into())
    } else {
        Err("Sign in to Bitbucket in Settings → Accounts.".into())
    }
}

/// The active context when it's for Cloud, else the first that is.
fn pick_context(status: &Value) -> Option<String> {
    let cloud: HashSet<&str> = status["hosts"]
        .as_array()?
        .iter()
        .filter(|host| is_cloud(host))
        .filter_map(|host| host["key"].as_str())
        .collect();
    let mut contexts: Vec<&Value> = status["contexts"]
        .as_array()?
        .iter()
        .filter(|context| {
            context["host"]
                .as_str()
                .is_some_and(|host| cloud.contains(host))
        })
        .filter(|context| context["name"].as_str().is_some_and(is_word))
        .collect();
    contexts.sort_by_key(|context| context["active"] != true);
    contexts.first()?["name"].as_str().map(str::to_owned)
}

/// The Cloud host bkt is signed in to, as its contexts name it.
fn cloud_key(status: &Value) -> Option<String> {
    status["hosts"]
        .as_array()?
        .iter()
        .filter(|host| is_cloud(host))
        .find_map(|host| host["key"].as_str().filter(|key| is_word(key)))
        .map(str::to_owned)
}

fn free_name(status: &Value) -> Option<&'static str> {
    let taken: HashSet<&str> = status["contexts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|context| context["name"].as_str())
        .collect();
    NAMES.into_iter().find(|name| !taken.contains(name))
}

fn first_workspace(answer: &Value) -> Option<String> {
    answer["values"]
        .as_array()?
        .iter()
        .find_map(|access| access["workspace"]["slug"].as_str())
        .filter(|slug| is_word(slug))
        .map(str::to_owned)
}

fn is_cloud(host: &Value) -> bool {
    host["kind"] == "cloud"
        || host["base_url"]
            .as_str()
            .is_some_and(|url| url.starts_with("https://api.bitbucket.org/"))
}

/// A name that can't be read as a flag.
fn is_word(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && !name.starts_with('-')
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn picks_a_cloud_context_and_never_a_data_center_one() {
        let status = json!({
            "hosts": [
                { "key": "bitbucket.corp.dev", "kind": "dc" },
                { "key": "api.bitbucket.org", "kind": "cloud" },
            ],
            "contexts": [
                { "name": "work", "host": "bitbucket.corp.dev", "active": true },
                { "name": "-x", "host": "api.bitbucket.org" },
                { "name": "cloud", "host": "api.bitbucket.org", "active": false },
            ],
        });
        assert_eq!(pick_context(&status).as_deref(), Some("cloud"));
        assert_eq!(pick_context(&json!({ "hosts": [], "contexts": [] })), None);
    }

    #[test]
    fn makes_its_own_without_taking_a_name_in_use() {
        let status = json!({
            "hosts": [
                { "key": "bitbucket.corp.dev", "kind": "dc" },
                { "key": "api.bitbucket.org", "kind": "cloud" },
            ],
            "contexts": [{ "name": "rcode", "host": "bitbucket.corp.dev" }],
        });
        assert_eq!(pick_context(&status), None);
        assert_eq!(cloud_key(&status).as_deref(), Some("api.bitbucket.org"));
        assert_eq!(free_name(&status), Some("rcode-cloud"));
        assert_eq!(cloud_key(&json!({ "hosts": [] })), None);
    }

    #[test]
    fn reads_the_first_workspace() {
        let answer = json!({ "values": [{ "workspace": { "slug": "team" } }] });
        assert_eq!(first_workspace(&answer).as_deref(), Some("team"));
        assert_eq!(first_workspace(&Value::Null), None);
    }
}
