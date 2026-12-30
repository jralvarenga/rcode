//! Publishes a checkout that has no remote: makes its repository on a host
//! through that host's own CLI, adds it as a remote and pushes to it.
use super::hosts::{Call, Place, api, encode, is_name, link, require_account, run_call};
use super::push::{self, Refused};
use super::status::{Operation, push_remote, read_status};
use super::{read, try_read};
use crate::accounts;
use crate::watches::remote::Host;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const REMOTE: &str = "origin";

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Visibility {
    Private,
    Public,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Published {
    /// `owner/name`, as the host spells it.
    pub repository: String,
    /// Its page on the host.
    pub url: String,
    /// The branch that was pushed, or `None` before the first commit.
    pub branch: Option<String>,
    /// Why the push failed. The repository and the remote are there already,
    /// so it only has to be pushed again.
    pub push_error: Option<String>,
}

/// What a host says about the repository it made.
#[derive(Debug, PartialEq)]
pub struct Made {
    pub repository: String,
    pub url: String,
    pub https: String,
    pub ssh: Option<String>,
}

pub fn publish(
    folder: &str,
    host: Host,
    hostname: &str,
    repository: &str,
    visibility: Visibility,
) -> Result<Published, String> {
    let place = check_place(host, hostname, repository)?;
    if host == Host::Origin && visibility == Visibility::Public {
        return Err("Origin's repositories are always private.".into());
    }
    let status = read_status(folder)?.ok_or("This folder isn't in a Git repository.")?;
    let root = status.root.as_str();
    // Everything that can be wrong here is found before anything is made there.
    if status.has_remote || push_remote(root, None).is_some() {
        return Err("This repository has a remote already. Push to it instead.".into());
    }
    if try_read(root, &["remote", "get-url", REMOTE]).is_some() {
        return Err(format!("This repository has a remote called {REMOTE}."));
    }
    if status.operation == Some(Operation::Rebase) {
        return Err("A rebase is in progress. Finish or abort it before publishing.".into());
    }
    let branch = status
        .branch
        .clone()
        .ok_or("This checkout isn't on a branch. Switch to one first.")?;
    if host == Host::Gitlab {
        require_account(hostname, &accounts::signed_in(accounts::HostId::Gitlab))?;
    }
    let made = make(&place, visibility, |call| run_call(root, call))?;
    let first = made.ssh.as_deref().unwrap_or(&made.https);
    read(root, &["remote", "add", REMOTE, first]).map_err(|error| {
        format!(
            "{} was created, but it couldn't be added as a remote: {error}",
            made.repository
        )
    })?;
    let mut published = Published {
        repository: made.repository.clone(),
        url: made.url.clone(),
        branch: None,
        push_error: None,
    };
    if status.head.is_some() {
        match push_all(root, &branch, status.default_branch.as_deref(), &made) {
            Ok(()) => published.branch = Some(branch),
            Err(error) => published.push_error = Some(error),
        }
    }
    Ok(published)
}

/// Pushes the branch, after the default one when that's another, since a host
/// makes the first branch it gets its default. It goes over SSH, and the remote
/// changes to HTTPS when this computer's SSH isn't set up for the host, since
/// every later push would fail too.
pub fn push_all(
    root: &str,
    branch: &str,
    default: Option<&str>,
    made: &Made,
) -> Result<(), String> {
    let push = |branch: &str| push::send(root, REMOTE, branch, true);
    let default = default.filter(|name| *name != branch);
    for branch in default.into_iter().chain([branch]) {
        let refused = match push(branch) {
            Ok(()) => continue,
            Err(refused) => refused,
        };
        if !refused.is_ssh || made.ssh.is_none() {
            return Err(refused.reason);
        }
        read(root, &["remote", "set-url", REMOTE, &made.https])?;
        push(branch).map_err(|Refused { reason, .. }| reason)?;
    }
    Ok(())
}

/// The repository to make, when its name can be one.
pub fn check_place(host: Host, hostname: &str, repository: &str) -> Result<Place, String> {
    if host == Host::Azure {
        return Err("rcode doesn't create Azure DevOps repositories yet. Create it in its project on dev.azure.com, then add it as a remote.".into());
    }
    let path = repository.trim();
    let parts: Vec<&str> = path.split('/').collect();
    let has_shape = match host {
        Host::Gitlab => parts.len() >= 2,
        _ => parts.len() == 2,
    };
    if !has_shape {
        return Err("Write the repository as owner/name.".into());
    }
    if !parts
        .iter()
        .all(|part| is_name(part) && !part.starts_with('-'))
    {
        return Err("Use letters, digits, dots, dashes and underscores in the name.".into());
    }
    Ok(Place {
        host,
        hostname: hostname.to_owned(),
        path: path.to_owned(),
    })
}

/// Makes the repository on its host.
pub fn make(
    place: &Place,
    visibility: Visibility,
    run: impl Fn(&Call) -> Result<Value, String>,
) -> Result<Made, String> {
    let (owner, name) = place.path.rsplit_once('/').unwrap_or_default();
    let is_private = visibility == Visibility::Private;
    match place.host {
        Host::Github => {
            let github = ["api", "--hostname", "github.com"];
            let viewer = run(&api("gh", &[&github[..], &["user"]].concat(), None))?;
            let is_own = viewer["login"]
                .as_str()
                .is_some_and(|login| login.eq_ignore_ascii_case(owner));
            let endpoint = if is_own {
                "user/repos".to_owned()
            } else {
                format!("orgs/{owner}/repos")
            };
            let args = [
                &github[..],
                &["--method", "POST", &endpoint, "--input", "-"],
            ]
            .concat();
            let body = json!({ "name": name, "private": is_private });
            let answer = run(&api("gh", &args, Some(body)))?;
            read_made(
                &answer["full_name"],
                &answer["html_url"],
                &answer["clone_url"],
                &answer["ssh_url"],
            )
        }
        Host::Gitlab => {
            let gitlab = ["api", "--hostname", &place.hostname];
            let endpoint = format!("namespaces/{}", encode(owner));
            let namespace = run(&api("glab", &[&gitlab[..], &[&endpoint]].concat(), None))?;
            let id = namespace["id"]
                .as_u64()
                .ok_or_else(|| format!("GitLab has no group or user called {owner}."))?;
            let args = [
                &gitlab[..],
                &[
                    "--method",
                    "POST",
                    "projects",
                    "--input",
                    "-",
                    // GitLab only reads a body it's told is JSON.
                    "--header",
                    "Content-Type: application/json",
                ],
            ]
            .concat();
            let body = json!({
                "path": name,
                "name": name,
                "namespace_id": id,
                "visibility": if is_private { "private" } else { "public" },
            });
            let answer = run(&api("glab", &args, Some(body)))?;
            read_made(
                &answer["path_with_namespace"],
                &answer["web_url"],
                &answer["http_url_to_repo"],
                &answer["ssh_url_to_repo"],
            )
        }
        Host::Bitbucket => {
            // Bitbucket's names are lowercase.
            let endpoint = format!("/repositories/{owner}/{}", name.to_lowercase());
            let body = json!({ "scm": "git", "is_private": is_private }).to_string();
            let args = ["api", &endpoint, "--method", "POST", "--input", &body];
            let answer = run(&api("bkt", &args, None))?;
            let links = &answer["links"];
            let clone = |kind: &str| {
                links["clone"]
                    .as_array()
                    .and_then(|list| list.iter().find(|link| link["name"] == kind))
                    .map(|link| link["href"].clone())
                    .unwrap_or_default()
            };
            read_made(
                &answer["full_name"],
                &links["html"]["href"],
                &clone("https"),
                &clone("ssh"),
            )
        }
        Host::Forgejo | Host::BitbucketDataCenter => {
            use crate::cli::self_hosted::Kind;
            let kind = if place.host == Host::Forgejo {
                Kind::Forge
            } else {
                Kind::DataCenter
            };
            crate::pull_request_view::self_hosted::publish(
                kind,
                &place.hostname,
                owner,
                name,
                is_private,
            )
        }
        Host::Origin => {
            let send = |method: &str, endpoint: &str, body: Value| {
                let args = ["api", "--method", method, endpoint, "--input", "-"];
                run(&api("origin", &args, Some(body)))
            };
            send("POST", &format!("/repos/{owner}"), json!({ "name": name }))?;
            // A new one can be seen by the whole team, and Origin only takes
            // a visibility for one that is there.
            let path = format!("/repos/{owner}/{name}");
            let private = json!({ "visibility": "private" });
            let answer = send("PATCH", &path, private).map_err(|error| {
                format!(
                    "{owner}/{name} was created, but it couldn't be made private, so your team can see it. Change it on cursor.com. {error}"
                )
            })?;
            // It has no SSH, and signing in sets git up for HTTPS.
            Ok(Made {
                repository: place.path.clone(),
                url: format!("https://cursor.com/codebase/{}", place.path),
                https: link(&answer["cloneUrl"])
                    .unwrap_or_else(|| format!("https://origin.cursor.com/{}.git", place.path)),
                ssh: None,
            })
        }
        Host::Azure => Err("rcode doesn't create Azure DevOps repositories yet.".into()),
    }
}

fn read_made(name: &Value, page: &Value, https: &Value, ssh: &Value) -> Result<Made, String> {
    let made = || {
        Some(Made {
            repository: name.as_str()?.to_owned(),
            url: link(page)?,
            https: link(https)?,
            ssh: ssh
                .as_str()
                .filter(|address| address.starts_with("git@") || address.starts_with("ssh://"))
                .map(str::to_owned),
        })
    };
    made().ok_or_else(|| {
        "The repository was created, but its host didn't say where it is. Look for it there, and add it as a remote.".into()
    })
}
