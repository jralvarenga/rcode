//! Other computers with rcode that this one paired with (FR-RM-3). Each is
//! reached over its remote access, with a token it gave this computer. The
//! token stays here, and the page only knows the computer's id.
pub mod capacity;
mod ssh;

pub use ssh::Ssh;

use crate::{
    app::AppHandle,
    private_file,
    remote::{COMPUTER_SCOPE, OPERATE, PAIRING_CODE, READ, TOKEN_EXCHANGE},
    workspace_changes::workspace_machine,
};
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

const FILE: &str = "computers.json";
const PATIENCE: Duration = Duration::from_secs(10);
/// How long another page can take to go on with the chats there.
const HANDOVER: Duration = Duration::from_secs(15);
/// The other one can take two minutes to make a worktree and copy files.
const ASK_PATIENCE: Duration = Duration::from_secs(150);

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Computer {
    /// The one it gives itself, whatever its address.
    id: String,
    name: String,
    /// `http://address:port` for a direct pairing. The SSH forward is ephemeral.
    address: String,
    token: String,
    added_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ssh_host: Option<String>,
}

/// What the page knows of one.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownComputer {
    id: String,
    name: String,
    address: String,
    added_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    ssh_host: Option<String>,
}

impl From<Computer> for KnownComputer {
    fn from(computer: Computer) -> Self {
        let Computer {
            id,
            name,
            address,
            added_at,
            ssh_host,
            ..
        } = computer;
        Self {
            id,
            name,
            address,
            added_at,
            ssh_host,
        }
    }
}

/// Reading and writing the file one at a time.
static CHANGING: Mutex<()> = Mutex::new(());

fn path(app: &AppHandle) -> PathBuf {
    app.path().data.join(FILE)
}

fn read(app: &AppHandle) -> Result<Vec<Computer>, String> {
    Ok(private_file::read(&path(app))?.unwrap_or_default())
}

fn change(app: &AppHandle, work: impl FnOnce(&mut Vec<Computer>)) -> Result<(), String> {
    let _turn = CHANGING.lock().unwrap_or_else(PoisonError::into_inner);
    let mut computers = read(app)?;
    work(&mut computers);
    private_file::write(&path(app), &computers)
}

fn find(app: &AppHandle, id: &str) -> Result<Computer, String> {
    read(app)?
        .into_iter()
        .find(|computer| computer.id == id)
        .ok_or_else(|| "That computer isn’t paired anymore.".into())
}

fn client_builder(patience: Duration) -> reqwest::ClientBuilder {
    Client::builder()
        .no_proxy()
        .connect_timeout(PATIENCE)
        .timeout(patience)
        .redirect(reqwest::redirect::Policy::none())
}

fn client(patience: Duration) -> Result<Client, String> {
    client_builder(patience)
        .build()
        .map_err(|error| error.to_string())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn list_computers(app: AppHandle) -> Result<Vec<KnownComputer>, String> {
    let ssh = app.state::<Ssh>();
    let _turn = ssh.registry();
    let computers = read(&app)?;
    for computer in &computers {
        restore_ssh(&app, computer);
    }
    Ok(computers.into_iter().map(KnownComputer::from).collect())
}

/// Splits a pairing link into the other computer's address and its code.
fn read_link(link: &str) -> Result<(String, String), String> {
    const WRONG: &str = "That isn’t a pairing link. Copy it whole from the other computer.";
    let url = Url::parse(link.trim()).map_err(|_| WRONG)?;
    let code = url
        .fragment()
        .and_then(|fragment| fragment.strip_prefix("token="))
        .filter(|code| !code.is_empty())
        .ok_or(WRONG)?;
    if url.scheme() != "http" || url.path() != "/pair" {
        return Err(WRONG.into());
    }
    let host = url.host_str().ok_or(WRONG)?;
    let port = url.port_or_known_default().ok_or(WRONG)?;
    Ok((format!("http://{host}:{port}"), code.to_owned()))
}

/// Pairs with another computer by the link it shows.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pair_computer(app: AppHandle, link: String) -> Result<KnownComputer, String> {
    let (address, code) = read_link(&link)?;
    let computer = pair(&app, address, code, None).await?;
    let ssh = app.state::<Ssh>();
    let _turn = ssh.registry();
    save(&app, &computer)?;
    Ok(computer.into())
}

async fn identity(client: &Client, address: &str) -> Result<(String, String), String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Descriptor {
        environment_id: String,
        label: String,
    }
    let there: Descriptor = client
        .get(format!("{address}/.well-known/t3/environment"))
        .send()
        .await
        .map_err(|_| "That computer doesn’t answer. Check its connection.")?
        .error_for_status()
        .map_err(|_| "That computer didn’t answer like rcode does.")?
        .json()
        .await
        .map_err(|_| "That computer didn’t answer like rcode does.")?;
    Ok((there.environment_id, there.label))
}

async fn pair(
    app: &AppHandle,
    address: String,
    code: String,
    ssh_host: Option<String>,
) -> Result<Computer, String> {
    let client = client(PATIENCE)?;
    let (id, name) = identity(&client, &address).await?;
    if id == crate::remote::environment_id(app).await? {
        return Err("That link is from this computer.".into());
    }
    let scope = [READ, OPERATE, COMPUTER_SCOPE].join(" ");
    let label = workspace_machine().await;
    let form = [
        ("grant_type", TOKEN_EXCHANGE),
        ("subject_token_type", PAIRING_CODE),
        ("subject_token", &code),
        ("scope", &scope),
        ("client_label", &label),
        ("client_device_type", "desktop"),
        ("client_os", std::env::consts::OS),
    ];
    let mut body = Url::parse("http://form").map_err(|error| error.to_string())?;
    body.query_pairs_mut().extend_pairs(form);
    let answer = client
        .post(format!("{address}/oauth/token"))
        .header("content-type", "application/x-www-form-urlencoded")
        .body(body.query().unwrap_or_default().to_owned())
        .send()
        .await
        .map_err(|_| "That computer stopped answering. Try again.")?;
    match answer.status() {
        StatusCode::OK => {}
        StatusCode::TOO_MANY_REQUESTS => {
            return Err("There were too many wrong codes. Wait a minute and try again.".into());
        }
        _ => return Err("That code doesn’t work anymore. Make a new one.".into()),
    }
    let paired: Value = answer.json().await.map_err(|error| error.to_string())?;
    let is_computer = paired["scope"]
        .as_str()
        .is_some_and(|scope| scope.split(' ').any(|one| one == COMPUTER_SCOPE));
    let token = paired["access_token"].as_str().unwrap_or_default();
    if !is_computer || token.is_empty() {
        return Err(
            "That code is for T3 Code’s apps. Make one for a computer, in rcode there.".into(),
        );
    }
    Ok(Computer {
        id,
        name,
        address: if ssh_host.is_some() {
            String::new()
        } else {
            address
        },
        token: token.to_owned(),
        added_at: crate::remote::now(),
        ssh_host,
    })
}

fn save(app: &AppHandle, computer: &Computer) -> Result<(), String> {
    let mut replaced = Vec::new();
    change(app, |computers| {
        computers.retain(|known| {
            let same = known.id == computer.id
                || computer
                    .ssh_host
                    .as_ref()
                    .is_some_and(|host| known.ssh_host.as_ref() == Some(host));
            if same && let Some(host) = &known.ssh_host {
                replaced.push(host.clone());
            }
            !same
        });
        computers.push(computer.clone());
    })?;
    for host in replaced {
        app.state::<Ssh>().remove(&host);
    }
    Ok(())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn ssh_aliases(app: AppHandle) -> Result<Vec<String>, String> {
    ssh::aliases(&app.path().home)
}

/// Connects, installs and pairs outside the registry's lock, so other
/// computers go on answering meanwhile. One host is added once at a time.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pair_ssh_computer(app: AppHandle, host: String) -> Result<KnownComputer, String> {
    let host = ssh::host(&host)?;
    let state = app.state::<Ssh>();
    let adding = state.begin(&host)?;
    let relay = ssh::Relay::bind().await?;
    let ssh = ssh::executable().await?;
    let (tunnel, code) =
        ssh::connect(ssh, host.clone(), true, None, relay, adding.cancelled()).await?;
    let code = code.ok_or("rcode didn’t offer an SSH pairing code. Update it and try again.")?;
    let computer = tokio::select! {
        paired = pair(&app, tunnel.address(), code, Some(host.clone())) => paired?,
        () = adding.until_cancelled() => return Err(CANCELLED.into()),
    };
    let _turn = state.registry();
    if adding.is_cancelled() {
        return Err(CANCELLED.into());
    }
    save(&app, &computer)?;
    state.adopt(&app, host, computer.id.clone(), tunnel);
    Ok(computer.into())
}

const CANCELLED: &str = "Adding the SSH computer was stopped.";

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn forget_computer(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<Ssh>();
    let _turn = state.registry();
    let mut removed = None;
    change(&app, |computers| {
        computers.retain(|known| {
            if known.id == id {
                removed = known.ssh_host.clone();
                false
            } else {
                true
            }
        });
    })?;
    if let Some(host) = removed {
        state.cancel_add(&host);
        state.remove(&host);
    }
    Ok(())
}

fn restore_ssh(app: &AppHandle, computer: &Computer) -> Option<std::sync::Arc<ssh::Entry>> {
    let host = ssh::host(computer.ssh_host.as_deref()?).ok()?;
    Some(app.state::<Ssh>().paired(app, &host, &computer.id))
}

fn still_paired(app: &AppHandle, id: &str, host: &str) -> bool {
    // The native window and its local server can briefly share the registry.
    // A read error cannot undo a pairing.
    match read(app) {
        Ok(computers) => computers
            .iter()
            .any(|computer| computer.id == id && computer.ssh_host.as_deref() == Some(host)),
        Err(_) => true,
    }
}

async fn connection(app: &AppHandle, id: &str) -> Result<(Computer, String), String> {
    let (computer, entry) = {
        let ssh = app.state::<Ssh>();
        let _turn = ssh.registry();
        let computer = find(app, id)?;
        let entry = restore_ssh(app, &computer);
        (computer, entry)
    };
    let address = if let Some(entry) = entry {
        entry.address().await?
    } else if computer.ssh_host.is_some() {
        return Err("The saved SSH host is invalid.".into());
    } else {
        computer.address.clone()
    };
    Ok((computer, address))
}

/// Asks another computer's rcode something, which its page answers.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn ask_computer(
    app: AppHandle,
    id: String,
    method: String,
    payload: Value,
) -> Result<Value, String> {
    let (computer, address) = connection(&app, &id).await?;
    let Computer { name, token, .. } = computer;
    let quick = method == "projectCapacity";
    let client = client(if quick {
        Duration::from_secs(4)
    } else {
        ASK_PATIENCE
    })?;
    let question = json!({"method": method, "payload": payload});
    let started = Instant::now();
    let answer = loop {
        let answer = client
            .post(format!("{address}/rcode/ask"))
            .bearer_auth(&token)
            .json(&question)
            .send()
            .await
            .map_err(|_| {
                format!("{name} doesn’t answer. Check that it’s on and rcode runs there.")
            })?;
        // Nobody has its chats for a moment when a window opens or closes there.
        if quick
            || answer.status() != StatusCode::SERVICE_UNAVAILABLE
            || started.elapsed() > HANDOVER
        {
            break answer;
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    };
    match answer.status() {
        StatusCode::OK => {}
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
            return Err(format!(
                "{name} doesn’t know this computer anymore. Pair them again."
            ));
        }
        StatusCode::PAYLOAD_TOO_LARGE => return Err(format!("That’s too much to send to {name}.")),
        StatusCode::SERVICE_UNAVAILABLE => {
            return Err(format!("{name} isn’t ready yet. Try again in a moment."));
        }
        StatusCode::BAD_GATEWAY => {
            return Err(format!("{name} stopped answering in the middle of it."));
        }
        status => return Err(format!("{name} couldn’t answer ({status}).")),
    }
    let mut answer: Value = answer
        .json()
        .await
        .map_err(|_| format!("{name} stopped answering."))?;
    match answer["error"].as_str() {
        Some(error) => Err(error.to_owned()),
        None => Ok(answer["ok"].take()),
    }
}

/// The address of a computer's server, and a ticket that opens it once.
#[cfg(feature = "desktop")]
pub async fn open(app: &AppHandle, id: &str) -> Result<(String, String), String> {
    let (computer, address) = connection(app, id).await?;
    let Computer { name, token, .. } = computer;
    let away = format!("{name} doesn’t answer. Check that it’s on and rcode runs there.");
    let client = client(PATIENCE)?;
    let answer = client
        .post(format!("{address}/api/auth/websocket-ticket"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| away.clone())?;
    if answer.status() == StatusCode::UNAUTHORIZED {
        return Err(format!(
            "{name} doesn’t know this computer anymore. Pair them again."
        ));
    }
    // Only a server has a place for another window.
    let probe = client
        .get(format!("{address}/rcode/host"))
        .send()
        .await
        .map_err(|_| away.clone())?;
    if probe.status() == StatusCode::NOT_FOUND {
        return Err(format!(
            "rcode doesn’t run as a server on {name}. Turn that on in its Settings → Remote access."
        ));
    }
    let answer: Value = answer.json().await.map_err(|_| away)?;
    let ticket = answer["ticket"]
        .as_str()
        .ok_or_else(|| format!("{name} couldn’t let this computer in."))?;
    let host = address.trim_start_matches("http://").to_owned();
    Ok((host, ticket.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_whole_pairing_links() {
        assert_eq!(
            read_link(" http://192.168.1.8:3783/pair#token=ABC \n"),
            Ok(("http://192.168.1.8:3783".into(), "ABC".into()))
        );
        for wrong in [
            "ABC",
            "http://192.168.1.8:3783/pair",
            "http://192.168.1.8:3783/pair#token=",
            "http://192.168.1.8:3783/other#token=ABC",
            "https://192.168.1.8/pair#token=ABC",
        ] {
            assert!(read_link(wrong).is_err(), "{wrong}");
        }
    }
}
