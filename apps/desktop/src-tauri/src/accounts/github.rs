//! Reads the github.com accounts of `gh`.
use super::Account;
use serde::Deserialize;
use serde_json::Value;

pub const HOSTNAME: &str = "github.com";

/// The active account's profile, from `gh api user`.
#[derive(Debug, Deserialize)]
pub struct Profile {
    login: String,
    name: Option<String>,
    avatar_url: Option<String>,
}

pub fn parse_profile(json: &str) -> Option<Profile> {
    serde_json::from_str::<Profile>(json)
        .ok()
        .filter(|profile| is_valid_login(&profile.login))
}

/// Parses `gh auth status --json hosts`. `None` means the output isn't that
/// JSON, which older versions of `gh` don't have.
pub fn parse_json(json: &str) -> Option<Vec<Account>> {
    let value: Value = serde_json::from_str(json).ok()?;
    let hosts = value["hosts"].as_object()?;
    let Some(accounts) = hosts.get(HOSTNAME) else {
        return Some(Vec::new());
    };
    Some(
        accounts
            .as_array()?
            .iter()
            .filter_map(|entry| {
                let login = entry["login"].as_str()?;
                let error = match entry["state"].as_str() {
                    Some("success") | None => None,
                    Some("timeout") => Some("GitHub didn't answer. Check your connection."),
                    Some(_) => Some("Its sign-in stopped working. Sign in again."),
                };
                is_valid_login(login)
                    .then(|| account(login, entry["active"].as_bool() == Some(true), error))
            })
            .collect(),
    )
}

/// Parses the text of `gh auth status`: `account <login>` (gh 2.40 and up) or
/// `as <login>` (older, with one account and no `Active account:` line).
/// `None` means it says neither who is signed in nor that nobody is.
pub fn parse_text(text: &str) -> Option<Vec<Account>> {
    let mut accounts: Vec<Account> = Vec::new();
    for line in text.lines() {
        let failed = line.contains("log in to github.com");
        if failed || line.contains("Logged in to github.com") {
            let login = line
                .split_once(" account ")
                .or_else(|| line.split_once(" as "))
                .and_then(|(_, rest)| rest.split_whitespace().next())
                .filter(|login| is_valid_login(login));
            if let Some(login) = login
                && !accounts.iter().any(|account| account.key == login)
            {
                let error = failed.then_some("Its sign-in stopped working. Sign in again.");
                accounts.push(account(login, false, error));
            }
        } else if line.contains("Active account: true")
            && let Some(last) = accounts.last_mut()
        {
            last.active = true;
        }
    }
    if accounts.len() == 1 && !text.contains("Active account:") {
        accounts[0].active = true;
    }
    (!accounts.is_empty() || text.contains("not logged in")).then_some(accounts)
}

/// Adds the name and avatar to the account they belong to.
pub fn add_profile(accounts: &mut [Account], profile: Profile) {
    if let Some(account) = accounts
        .iter_mut()
        .find(|account| account.active && account.key.eq_ignore_ascii_case(&profile.login))
    {
        account.name = profile.name.filter(|name| !name.trim().is_empty());
        if let Some(url) = profile.avatar_url.filter(|url| url.starts_with("https://")) {
            account.avatar_url = Some(url);
        }
    }
}

fn account(login: &str, active: bool, error: Option<&str>) -> Account {
    Account {
        key: login.to_owned(),
        login: Some(login.to_owned()),
        avatar_url: Some(format!("https://github.com/{login}.png?size=64")),
        hostname: HOSTNAME.to_owned(),
        active,
        error: error.map(str::to_owned),
        ..Account::default()
    }
}

/// GitHub logins are 1–39 letters, digits or hyphens and never start with a
/// hyphen, which also keeps them from being read as a `gh` flag. Managed
/// users add an underscore and their company's short code.
fn is_valid_login(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= 39
        && !login.starts_with('-')
        && login
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn summary(accounts: &[Account]) -> Vec<(&str, bool, bool)> {
        accounts
            .iter()
            .map(|account| {
                (
                    account.key.as_str(),
                    account.active,
                    account.error.is_some(),
                )
            })
            .collect()
    }

    #[test]
    fn json_lists_every_account_and_its_health() {
        let accounts = parse_json(
            r#"{"hosts":{"github.com":[
                {"state":"success","active":true,"host":"github.com","login":"personal"},
                {"state":"error","active":false,"host":"github.com","login":"work_acme"},
                {"state":"success","active":false,"host":"github.com","login":"--user"}
            ],"ghe.example":[{"state":"success","active":true,"login":"other"}]}}"#,
        )
        .unwrap();
        assert_eq!(
            summary(&accounts),
            [("personal", true, false), ("work_acme", false, true)]
        );
    }

    #[test]
    fn json_tells_signed_out_from_unsupported() {
        assert_eq!(parse_json(r#"{"hosts":{}}"#).unwrap(), []);
        assert!(parse_json("unknown flag: --json").is_none());
        assert!(parse_json("").is_none());
    }

    #[test]
    fn text_lists_every_account() {
        let text = "github.com\n  X Failed to log in to github.com account stale (keyring)\n  - Active account: true\n  - The token in keyring is invalid.\n\n  ✓ Logged in to github.com account other (keyring)\n  - Active account: false\n";
        assert_eq!(
            summary(&parse_text(text).unwrap()),
            [("stale", true, true), ("other", false, false)]
        );
    }

    #[test]
    fn text_of_old_versions_has_one_active_account() {
        let text = "github.com\n  ✓ Logged in to github.com as octocat (oauth_token)\n";
        assert_eq!(
            summary(&parse_text(text).unwrap()),
            [("octocat", true, false)]
        );
        let out = "You are not logged into any GitHub hosts.";
        assert_eq!(parse_text(out).unwrap(), []);
        assert!(parse_text("error connecting to api.github.com").is_none());
    }

    #[test]
    fn profile_only_lands_on_its_own_account() {
        let profile = |login: &str| {
            parse_profile(&format!(
                r#"{{"login":"{login}","name":"Octo","avatar_url":"https://a.test/1"}}"#
            ))
            .unwrap()
        };
        let mut accounts = vec![
            account("personal", true, None),
            account("work", false, None),
        ];
        add_profile(&mut accounts, profile("work"));
        assert!(accounts.iter().all(|account| account.name.is_none()));
        add_profile(&mut accounts, profile("Personal"));
        assert_eq!(accounts[0].name.as_deref(), Some("Octo"));
        assert_eq!(accounts[0].avatar_url.as_deref(), Some("https://a.test/1"));
        assert!(parse_profile(r#"{"message":"Bad credentials"}"#).is_none());
    }
}
