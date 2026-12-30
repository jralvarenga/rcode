//! Accounts on code hosts, connected through each host's own CLI. rcode never
//! reads their tokens (FR-AG-3): it runs the CLI's sign-in, status, switch and
//! sign-out commands.
mod github;
mod status;
pub(crate) mod tasks;

use crate::cli::{
    environment::{self, Environment},
    process::{self, Capture},
};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::atomic::AtomicBool, time::Duration};
pub use tasks::TaskState;

const TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HostId {
    Github,
    Origin,
    Gitlab,
    Bitbucket,
    Forgejo,
    BitbucketDataCenter,
    Azure,
    /// Not a code host: where keys can be read from.
    Onepassword,
}

struct Host {
    id: HostId,
    binary: &'static str,
    install: &'static str,
    login: &'static [&'static str],
}

static HOSTS: [Host; 8] = [
    Host {
        id: HostId::Github,
        binary: "gh",
        install: "brew install gh",
        login: &["auth", "login", "--hostname", github::HOSTNAME, "--web"],
    },
    Host {
        id: HostId::Origin,
        binary: "origin",
        install: "curl -fsSL https://downloads.cursor.com/origin/install.sh | sh",
        login: &["auth", "login"],
    },
    Host {
        id: HostId::Gitlab,
        binary: "glab",
        install: "brew install glab",
        login: &["auth", "login", "--hostname", "gitlab.com", "--web"],
    },
    // Atlassian's own `acli` has no Bitbucket commands, so this one is a
    // community CLI.
    Host {
        id: HostId::Bitbucket,
        binary: "bkt",
        install: "brew install bitbucket-cli",
        login: &[
            "auth",
            "login",
            "https://bitbucket.org",
            "--kind",
            "cloud",
            "--web",
        ],
    },
    Host {
        id: HostId::Forgejo,
        binary: "gt",
        install: "brew install gitea-cli",
        login: &[],
    },
    Host {
        id: HostId::BitbucketDataCenter,
        binary: "bkt",
        install: "brew install bitbucket-cli",
        login: &[],
    },
    // `az` needs its azure-devops extension too, which the install adds. It
    // signs in to Azure as a whole, and DevOps people often have no Azure
    // subscription.
    Host {
        id: HostId::Azure,
        binary: crate::cli::azure::BINARY,
        install: "brew install azure-cli && az extension add --name azure-devops",
        login: &["login", "--allow-no-subscriptions"],
    },
    // Its accounts come from the 1Password app, which has no command to
    // connect it.
    Host {
        id: HostId::Onepassword,
        binary: "op",
        install: "brew install 1password-cli",
        login: &[],
    },
];

impl HostId {
    fn self_hosted(self) -> Option<crate::cli::self_hosted::Kind> {
        use crate::cli::self_hosted::Kind;
        match self {
            Self::Forgejo => Some(Kind::Forge),
            Self::BitbucketDataCenter => Some(Kind::DataCenter),
            _ => None,
        }
    }

    fn executable(self, env: &Environment) -> Option<std::path::PathBuf> {
        match self.self_hosted() {
            Some(kind) => crate::cli::self_hosted::executable(kind, env),
            None => env.resolve(self.definition().binary),
        }
    }

    fn definition(self) -> &'static Host {
        HOSTS.iter().find(|host| host.id == self).unwrap()
    }
}

impl Host {
    fn sign_in_command(&self) -> String {
        [&[self.binary], self.login].concat().join(" ")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Auth {
    SignedIn,
    SignedOut,
    Unknown,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    /// What the CLI calls this account when signing out of it.
    key: String,
    login: Option<String>,
    name: Option<String>,
    avatar_url: Option<String>,
    /// The instance it belongs to, such as `gitlab.com`.
    hostname: String,
    /// The account the CLI uses.
    active: bool,
    /// Why the account can't be used right now.
    error: Option<String>,
    /// The bkt context that reaches a Bitbucket Data Center server.
    #[serde(skip_serializing_if = "Option::is_none")]
    context: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatus {
    id: HostId,
    installed: bool,
    path: Option<String>,
    version: Option<String>,
    auth: Auth,
    accounts: Vec<Account>,
    install_command: String,
    sign_in_command: String,
    message: Option<String>,
}

fn run(env: &Environment, path: &Path, args: &[&str]) -> Option<Capture> {
    let mut command = env.command(path);
    command
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1");
    process::run(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .filter(|output| output.status.is_some())
}

/// The instances (`gitlab.com`, …) and logins the host's CLI is signed in to
/// right now, leaving out sign-ins that failed.
pub(crate) fn signed_in(id: HostId) -> Vec<(String, Option<String>)> {
    status::signed_in(id, &environment::get(false))
        .into_iter()
        .map(|account| (account.hostname, account.login))
        .collect()
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn account_status(id: HostId, refresh_env: bool) -> Result<HostStatus, String> {
    blocking(move || Ok(status::read(id, &environment::get(refresh_env)))).await
}

/// Makes another signed-in account the one the CLI uses.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn switch_account(id: HostId, key: String) -> Result<HostStatus, String> {
    blocking(move || change(id, &key, Change::Switch, &environment::get(false))).await
}

/// Signs the CLI out of an account on this computer.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sign_out_account(id: HostId, key: String) -> Result<HostStatus, String> {
    blocking(move || change(id, &key, Change::SignOut, &environment::get(false))).await
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "Something went wrong. Try again.".to_owned())?
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Change {
    Switch,
    SignOut,
}

fn change_args(id: HostId, key: &str, change: Change) -> Option<Vec<&str>> {
    Some(match (id, change) {
        (HostId::Github, change) => {
            let verb = match change {
                Change::Switch => "switch",
                Change::SignOut => "logout",
            };
            vec!["auth", verb, "--hostname", github::HOSTNAME, "--user", key]
        }
        (HostId::Origin, Change::SignOut) => vec!["auth", "logout"],
        (HostId::Gitlab, Change::SignOut) => vec!["auth", "logout", "--hostname", key],
        (HostId::Bitbucket | HostId::BitbucketDataCenter, Change::SignOut) => {
            vec!["auth", "logout", "--host", key]
        }
        (HostId::Forgejo, Change::SignOut) => {
            let (base, login) = key.split_once('|')?;
            vec!["auth", "logout", "--host", base, login, "--yes"]
        }
        // `op` would forget the account in the person's terminal too, and
        // `az logout` signs out of all of Azure, as T3 Code leaves it.
        (HostId::Onepassword | HostId::Azure, _) | (_, Change::Switch) => return None,
    })
}

fn change(id: HostId, key: &str, change: Change, env: &Environment) -> Result<HostStatus, String> {
    let host = id.definition();
    // Only a name the CLI itself just listed is ever passed back to it.
    let current = status::read(id, env);
    let account = current
        .accounts
        .iter()
        .find(|account| account.key == key && !key.starts_with('-'))
        .ok_or("That account isn't signed in anymore. Refresh the list.")?;
    let fj = (id == HostId::Forgejo)
        .then(|| account.key.strip_prefix("fj|"))
        .flatten();
    let (path, args) = if let Some(hostname) = fj {
        if change != Change::SignOut {
            return Err("fj can't switch accounts here.".into());
        }
        (env.resolve("fj"), vec!["auth", "logout", hostname])
    } else {
        let args = change_args(id, &account.key, change)
            .ok_or_else(|| format!("{} can't switch accounts.", host.binary))?;
        (id.executable(env), args)
    };
    let path = path.ok_or("The CLI isn't installed anymore. Refresh the list.")?;
    let output = run(env, &path, &args)
        .ok_or_else(|| format!("{} didn't finish in time. Try again.", host.binary))?;
    if !output.success() {
        if id.self_hosted().is_some() {
            return Err(format!(
                "{} couldn't sign out. Check its account in your terminal.",
                host.binary
            ));
        }
        let error = String::from_utf8_lossy(&output.stderr);
        return Err(error
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .map_or_else(
                || format!("{} couldn't do that. Try again.", host.binary),
                str::to_owned,
            ));
    }
    Ok(status::read(id, env))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_github_switches_accounts() {
        assert_eq!(
            change_args(HostId::Github, "octocat", Change::Switch).unwrap(),
            [
                "auth",
                "switch",
                "--hostname",
                "github.com",
                "--user",
                "octocat"
            ]
        );
        for id in [HostId::Origin, HostId::Gitlab, HostId::Bitbucket] {
            assert!(change_args(id, "key", Change::Switch).is_none());
            assert!(change_args(id, "key", Change::SignOut).is_some());
        }
        // Signing out of `az` would sign out of all of Azure.
        assert!(change_args(HostId::Azure, "azure", Change::SignOut).is_none());
    }

    /// A fake `glab` that remembers being signed out.
    #[cfg(unix)]
    #[test]
    fn signs_out_only_of_accounts_the_cli_lists() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("rcode-accounts-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("glab");
        std::fs::write(
            &path,
            r#"#!/bin/sh
case "$*" in
  "auth status --all --output json")
    if [ -e "$(dirname "$0")/out" ]; then
      echo 'no GitLab instances have been authenticated with glab; run `glab auth login`' >&2; exit 1
    fi
    echo '{"hosts":[{"host":"gitlab.com","state":"success","user":"octo"}]}' ;;
  "auth logout --hostname gitlab.com") touch "$(dirname "$0")/out" ;;
  *) echo 'glab 1.80.0' ;;
esac
"#,
        )
        .unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        let env = Environment::fixture(&root);

        let sign_out = |key| change(HostId::Gitlab, key, Change::SignOut, &env);
        assert!(sign_out("evil.example").is_err());
        assert_eq!(status::read(HostId::Gitlab, &env).accounts.len(), 1);
        let after = sign_out("gitlab.com").unwrap();
        assert_eq!(after.auth, Auth::SignedOut);
        assert!(after.accounts.is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }
}
