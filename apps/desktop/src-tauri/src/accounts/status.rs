//! Reads who is signed in to each host's CLI.
use super::{Account, Auth, HostId, HostStatus, github, run};
use crate::{
    cli::{environment::Environment, process::Capture},
    secrets::op::is_account,
};
use serde_json::Value;
use std::{path::Path, thread};

pub(super) fn read(id: HostId, env: &Environment) -> HostStatus {
    let host = id.definition();
    let mut status = HostStatus {
        id,
        installed: false,
        path: None,
        version: None,
        auth: Auth::Unknown,
        accounts: Vec::new(),
        install_command: host.install.to_owned(),
        sign_in_command: host.sign_in_command(),
        message: None,
    };
    let Some(path) = id.executable(env) else {
        if id == HostId::Forgejo {
            status.accounts = fj_accounts(env);
        }
        if env.shell_failed {
            status.message = Some(
                "rcode couldn't read your login shell, so it may have missed an installed CLI."
                    .into(),
            );
        }
        return status;
    };
    status.installed = true;
    status.path = Some(path.to_string_lossy().into_owned());
    // `az` alone can't read Azure DevOps: its extension is what the install
    // adds then.
    if id == HostId::Azure && !has_azure_extension(env, &path) {
        status.installed = false;
        status.install_command = AZURE_EXTENSION_INSTALL.into();
        status.message = Some(
            "The Azure CLI is installed, but not its azure-devops extension. Install adds it."
                .into(),
        );
        return status;
    }

    let (version, found) = thread::scope(|scope| {
        let version = scope.spawn(|| {
            run(env, &path, &["--version"]).and_then(|output| parse_version(&output.combined()))
        });
        let found = read_accounts(id, env, &path);
        (version.join().ok().flatten(), found)
    });
    status.version = version;
    match found {
        Some(accounts) => {
            status.auth = if accounts.is_empty() {
                Auth::SignedOut
            } else {
                Auth::SignedIn
            };
            status.accounts = accounts;
        }
        None => {
            status.message = Some(format!(
                "{} didn't say who is signed in. Refresh to check again.",
                host.binary
            ));
        }
    }
    status
}

/// Who is signed in to the CLI at `path`, or `None` when it didn't say.
fn read_accounts(id: HostId, env: &Environment, path: &Path) -> Option<Vec<Account>> {
    match id {
        HostId::Github => read_github(env, path),
        HostId::Origin => {
            run(env, path, &["auth", "status"]).and_then(|output| parse_origin(&output.combined()))
        }
        HostId::Gitlab => read_gitlab(env, path),
        HostId::Bitbucket => run(env, path, &["auth", "status", "--json"])
            .and_then(|output| parse_bitbucket(&output.text())),
        HostId::Forgejo | HostId::BitbucketDataCenter => {
            let inventory = crate::cli::self_hosted::inventory(id.self_hosted()?, env);
            let mut accounts = if id == HostId::Forgejo {
                fj_accounts(env)
            } else {
                Vec::new()
            };
            if inventory.is_none() && accounts.is_empty() {
                return None;
            }
            accounts.extend(inventory.into_iter().flatten().map(|server| Account {
                key: server.key,
                login: server.login,
                hostname: server.base,
                active: server.active,
                error: if !server.ready {
                    Some("Its credentials are unavailable. Sign in again.".into())
                } else if id == HostId::BitbucketDataCenter && server.context.is_none() {
                    Some("Create a Data Center context with bkt in your terminal.".into())
                } else {
                    None
                },
                context: server.context,
                ..Account::default()
            }));
            Some(accounts)
        }
        HostId::Azure => read_azure(env, path),
        HostId::Onepassword => read_onepassword(env, path),
    }
}

fn fj_accounts(env: &Environment) -> Vec<Account> {
    crate::cli::self_hosted::fj_hosts(env)
        .into_iter()
        .map(|(key, hostname)| Account {
            key,
            hostname,
            name: Some("fj account".into()),
            error: Some(
                "Sign in with the Gitea CLI (gt) to use this server’s pull requests in rcode."
                    .into(),
            ),
            ..Account::default()
        })
        .collect()
}

/// What adds Azure DevOps to an `az` that is already installed.
pub(super) const AZURE_EXTENSION_INSTALL: &str = "az extension add --name azure-devops";

/// Whether `az` has the azure-devops extension.
pub(super) fn has_azure_extension(env: &Environment, path: &Path) -> bool {
    run(
        env,
        path,
        &[
            "extension",
            "show",
            "--name",
            "azure-devops",
            "--output",
            "json",
        ],
    )
    .is_some_and(|output| output.success())
}

/// `az` keeps one sign-in, to all of Azure.
fn read_azure(env: &Environment, path: &Path) -> Option<Vec<Account>> {
    let output = run(env, path, &["account", "show", "--output", "json"])?;
    parse_azure(&output.text(), &output.combined())
}

fn parse_azure(json: &str, text: &str) -> Option<Vec<Account>> {
    let lower = text.to_lowercase();
    if lower.contains("az login") || lower.contains("no subscription found") {
        return Some(Vec::new());
    }
    let value: Value = serde_json::from_str(json).ok()?;
    let login = crate::cli::azure::account_name(&value)?;
    Some(vec![Account {
        key: "azure".into(),
        login: Some(login),
        hostname: "dev.azure.com".into(),
        active: true,
        ..Account::default()
    }])
}

/// The accounts whose sign-in works, without the version and the rest of the
/// status: what rcode may send that CLI's requests to.
pub(super) fn signed_in(id: HostId, env: &Environment) -> Vec<Account> {
    let Some(path) = id.executable(env) else {
        return Vec::new();
    };
    read_accounts(id, env, &path)
        .unwrap_or_default()
        .into_iter()
        .filter(|account| account.error.is_none())
        .collect()
}

/// The first word that looks like a version, such as `2.103.2`.
fn parse_version(text: &str) -> Option<String> {
    text.split_whitespace()
        .map(|word| word.trim_start_matches('v').trim_end_matches(','))
        .find(|word| word.contains('.') && word.starts_with(|c: char| c.is_ascii_digit()))
        .map(str::to_owned)
}

fn read_github(env: &Environment, path: &Path) -> Option<Vec<Account>> {
    let hostname = ["auth", "status", "--hostname", github::HOSTNAME];
    let (output, profile) = thread::scope(|scope| {
        let profile = scope.spawn(|| {
            run(env, path, &["api", "user", "--hostname", github::HOSTNAME])
                .filter(Capture::success)
                .and_then(|output| github::parse_profile(&output.text()))
        });
        let output = run(env, path, &[&hostname[..], &["--json", "hosts"]].concat());
        (output, profile.join().ok().flatten())
    });
    let mut accounts = match github::parse_json(&output?.text()) {
        Some(accounts) => accounts,
        None => github::parse_text(&run(env, path, &hostname)?.combined())?,
    };
    if let Some(profile) = profile {
        github::add_profile(&mut accounts, profile);
    }
    Some(accounts)
}

fn read_gitlab(env: &Environment, path: &Path) -> Option<Vec<Account>> {
    let output = run(env, path, &["auth", "status", "--all", "--output", "json"])?;
    parse_gitlab(&output.text(), &output.combined()).or_else(|| {
        // Versions without JSON.
        let text = run(env, path, &["auth", "status", "--all"])?.combined();
        parse_gitlab("", &text)
    })
}

/// `glab` keeps one account per instance.
fn parse_gitlab(json: &str, text: &str) -> Option<Vec<Account>> {
    if text.contains("no GitLab instances have been authenticated")
        || text.contains("No GitLab instances have been authenticated")
    {
        return Some(Vec::new());
    }
    if let Ok(value) = serde_json::from_str::<Value>(json) {
        return Some(
            value["hosts"]
                .as_array()?
                .iter()
                // Instances from the default configuration, without a sign-in.
                .filter(|host| host["token_source"] != "none")
                .filter_map(|host| {
                    let hostname = host["host"].as_str()?;
                    let failed = host["state"].as_str() != Some("success");
                    Some(gitlab_account(hostname, host["user"].as_str(), failed))
                })
                .collect(),
        );
    }
    let accounts: Vec<Account> = text
        .lines()
        .filter_map(|line| {
            let (_, rest) = line.split_once("Logged in to ")?;
            let mut words = rest.split_whitespace();
            let hostname = words.next()?;
            (words.next()? == "as").then_some(())?;
            Some(gitlab_account(hostname, words.next(), false))
        })
        .collect();
    (!accounts.is_empty()).then_some(accounts)
}

fn gitlab_account(hostname: &str, user: Option<&str>, failed: bool) -> Account {
    Account {
        key: hostname.to_owned(),
        login: user.map(str::to_owned),
        hostname: hostname.to_owned(),
        active: true,
        error: failed.then(|| {
            format!(
                "It refused the sign-in or didn't answer. Run glab auth login --hostname {hostname} to sign in again."
            )
        }),
        ..Account::default()
    }
}

/// `origin` has one account, printed as `Label: value` lines.
fn parse_origin(text: &str) -> Option<Vec<Account>> {
    if text.contains("Not logged in") {
        return Some(Vec::new());
    }
    let field = |label: &str| {
        text.lines()
            .find_map(|line| line.trim().strip_prefix(label)?.strip_prefix(':'))
            .map(str::trim)
            .filter(|value| !value.is_empty())
    };
    field("Auth method").or_else(|| field("Account"))?;
    Some(vec![Account {
        key: "origin".into(),
        login: field("Account").map(str::to_owned),
        hostname: "origin.cursor.com".into(),
        active: true,
        error: (field("Token") == Some("expired"))
            .then(|| "Its sign-in expired. Sign in again.".to_owned()),
        ..Account::default()
    }])
}

/// `bkt` keeps one account per host, or more under aliases.
fn parse_bitbucket(json: &str) -> Option<Vec<Account>> {
    let value: Value = serde_json::from_str(json).ok()?;
    value["hosts"]
        .as_array()?
        .iter()
        .filter(|host| host["kind"] != "dc")
        .map(|host| {
            let key = host["key"].as_str()?;
            let url = host["base_url"].as_str().unwrap_or_default();
            let hostname = reqwest::Url::parse(url)
                .ok()
                .and_then(|url| url.host_str().map(str::to_owned))
                .unwrap_or_else(|| key.to_owned());
            // `refresh` only shows up on an expired sign-in, and says whether
            // bkt can renew it.
            let expired = host["refresh"]
                .as_str()
                .is_some_and(|refresh| refresh != "available");
            Some(Account {
                key: key.to_owned(),
                login: host["username"]
                    .as_str()
                    .filter(|name| !name.is_empty())
                    .map(str::to_owned),
                hostname: hostname
                    .strip_prefix("api.")
                    .unwrap_or(&hostname)
                    .to_owned(),
                active: true,
                error: expired.then(|| "Its sign-in expired. Sign in again.".to_owned()),
                ..Account::default()
            })
        })
        .collect()
}

/// The accounts of the 1Password app or of `op` itself. Listing them unlocks
/// nothing. A token in the login shell comes before all of them.
fn read_onepassword(env: &Environment, path: &Path) -> Option<Vec<Account>> {
    let has = |name: &str| env.var(name).is_some_and(|value| !value.is_empty());
    let name = if has("OP_CONNECT_HOST") && has("OP_CONNECT_TOKEN") {
        Some("Connect server")
    } else if has("OP_SERVICE_ACCOUNT_TOKEN") {
        Some("Service account")
    } else {
        None
    };
    if let Some(name) = name {
        return Some(vec![Account {
            // `op` wants an account and doesn't look at it then.
            key: "my.1password.com".into(),
            name: Some(name.into()),
            hostname: "Set in your login shell".into(),
            active: true,
            ..Account::default()
        }]);
    }
    run(env, path, &["account", "list", "--format=json"])
        .filter(Capture::success)
        .and_then(|output| parse_onepassword(&output.text()))
}

fn parse_onepassword(json: &str) -> Option<Vec<Account>> {
    if json.trim().is_empty() {
        return Some(Vec::new());
    }
    let value: Value = serde_json::from_str(json).ok()?;
    let accounts = value.as_array()?.iter().filter_map(|account| {
        let text = |name: &str| account[name].as_str().filter(|text| !text.is_empty());
        let url = text("url")?;
        // One account can have several people, and their id tells them apart.
        let key = text("user_uuid").unwrap_or(url);
        is_account(key).then(|| Account {
            key: key.to_owned(),
            login: text("email").map(str::to_owned),
            hostname: url.to_owned(),
            active: true,
            ..Account::default()
        })
    });
    Some(accounts.collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions() {
        for (text, expected) in [
            (
                "gh version 2.103.2 (2026-10-23)\nhttps://github.com/cli/cli",
                "2.103.2",
            ),
            ("2026.08.24-21-50-47-ef4ede3", "2026.08.24-21-50-47-ef4ede3"),
            ("glab 1.80.0 (abc)", "1.80.0"),
            ("bkt version v0.43.1", "0.43.1"),
        ] {
            assert_eq!(parse_version(text).as_deref(), Some(expected));
        }
        assert_eq!(parse_version("no version"), None);
    }

    #[test]
    fn origin_signed_in_expired_and_out() {
        let text = "Account:     me@example.com\nAuth method: login\nEndpoint:    https://origin.cursor.com\nToken:       valid\n";
        let accounts = parse_origin(text).unwrap();
        assert_eq!(accounts[0].login.as_deref(), Some("me@example.com"));
        assert_eq!(accounts[0].error, None);

        let accounts = parse_origin("Auth method: login\nToken:       expired\n").unwrap();
        assert_eq!(accounts[0].login, None);
        assert!(accounts[0].error.is_some());

        let out = "Not logged in. Run `origin auth login` to sign in.\n";
        assert_eq!(parse_origin(out).unwrap(), []);
        assert!(parse_origin("fetch failed").is_none());
    }

    #[test]
    fn gitlab_json_text_and_signed_out() {
        let json = r#"{"hosts":[
            {"host":"gitlab.com","state":"success","user":"octo","token_source":"keyring"},
            {"host":"git.example.com","state":"error","error":"401","token_source":"keyring"},
            {"host":"unused.example","state":"error","token_source":"none"}
        ]}"#;
        let accounts = parse_gitlab(json, json).unwrap();
        assert_eq!(accounts.len(), 2);
        assert_eq!(accounts[0].login.as_deref(), Some("octo"));
        assert_eq!(accounts[1].key, "git.example.com");
        assert!(accounts[1].error.is_some());

        let text = "gitlab.com\n  ✓ Logged in to gitlab.com as octo (keyring)\n";
        assert_eq!(parse_gitlab("", text).unwrap()[0].hostname, "gitlab.com");
        let out = "no GitLab instances have been authenticated with glab; run `glab auth login`";
        assert_eq!(parse_gitlab("", out).unwrap(), []);
        assert!(parse_gitlab("", "unknown flag: --output").is_none());
    }

    #[test]
    fn bitbucket_accounts_and_signed_out() {
        let json = r#"{"hosts":[
            {"key":"api.bitbucket.org","kind":"cloud","base_url":"https://api.bitbucket.org/2.0","username":"octo","auth_method":"oauth","token_source":"keyring","expires":"expired","refresh":"available"},
            {"key":"team-b","kind":"cloud","base_url":"https://api.bitbucket.org/2.0","auth_method":"oauth","token_source":"keyring","expires":"expired","refresh":"unavailable; no client"}
        ],"contexts":[]}"#;
        let accounts = parse_bitbucket(json).unwrap();
        assert_eq!(accounts[0].hostname, "bitbucket.org");
        assert_eq!(accounts[0].error, None);
        assert_eq!(accounts[1].key, "team-b");
        assert_eq!(accounts[1].login, None);
        assert!(accounts[1].error.is_some());
        assert_eq!(
            parse_bitbucket(r#"{"hosts":[],"contexts":[]}"#).unwrap(),
            []
        );
        assert!(parse_bitbucket("error").is_none());
    }

    #[test]
    fn azure_signed_in_and_out() {
        let json = r#"{"environmentName":"AzureCloud","id":"x","name":"N/A(tenant level account)","user":{"name":"me@acme.com","type":"user"}}"#;
        let accounts = parse_azure(json, json).unwrap();
        assert_eq!(accounts[0].login.as_deref(), Some("me@acme.com"));
        assert_eq!(accounts[0].hostname, "dev.azure.com");
        let out = "ERROR: Please run 'az login' to setup account.";
        assert_eq!(parse_azure("", out).unwrap(), []);
        assert!(parse_azure("", "ERROR: something else").is_none());
        assert!(parse_azure(r#"{"user":null}"#, "").is_none());
    }

    #[test]
    fn onepassword_accounts_by_person() {
        let json = r#"[
            {"url":"my.1password.com","email":"me@example.com","user_uuid":"ABC123","account_uuid":"DEF"},
            {"url":"acme.1password.com","email":"me@acme.com","user_uuid":"--help"}
        ]"#;
        let accounts = parse_onepassword(json).unwrap();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].key, "ABC123");
        assert_eq!(accounts[0].login.as_deref(), Some("me@example.com"));
        assert_eq!(accounts[0].hostname, "my.1password.com");
        assert_eq!(parse_onepassword("\n").unwrap(), []);
        assert!(parse_onepassword("[ERROR] not connected").is_none());
    }

    #[test]
    #[ignore = "reads the CLIs installed on this computer"]
    fn live_status() {
        let env = crate::cli::environment::get(false);
        for host in &super::super::HOSTS {
            let status = read(host.id, &env);
            println!(
                "{:?}: installed={} version={:?} auth={:?} accounts={} errors={} message={:?}",
                host.id,
                status.installed,
                status.version,
                status.auth,
                status.accounts.len(),
                status.accounts.iter().filter(|a| a.error.is_some()).count(),
                status.message
            );
        }
    }
}
