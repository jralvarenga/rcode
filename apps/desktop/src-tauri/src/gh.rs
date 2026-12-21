//! Reads the signed-in GitHub user through the `gh` CLI. rcode never touches
//! `gh`'s token (FR-AG-3): it only runs `gh api user` and `gh auth status`.

use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

const GH_TIMEOUT: Duration = Duration::from_secs(10);
const SHELL_TIMEOUT: Duration = Duration::from_secs(5);
const COMMON_BIN_DIRS: [&str; 3] = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];

/// The GitHub account `gh` is signed in to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubUser {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Deserialize)]
struct ApiUser {
    login: String,
    name: Option<String>,
    avatar_url: Option<String>,
}

/// Returns the signed-in user, or `None` when `gh` is missing or logged out.
/// Falls back to the login from `gh auth status` when the API is unreachable.
pub fn current_user() -> Option<GithubUser> {
    let gh = find_gh()?;

    if let Some(output) = run(&gh, &["api", "user"], GH_TIMEOUT)
        && output.status.success()
        && let Some(user) = parse_api_user(&String::from_utf8_lossy(&output.stdout))
    {
        return Some(user);
    }

    let output = run(
        &gh,
        &["auth", "status", "--hostname", "github.com"],
        GH_TIMEOUT,
    )?;
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let login = parse_auth_status(&text)?;

    Some(GithubUser {
        login,
        name: None,
        avatar_url: None,
    })
}

/// Parses the JSON printed by `gh api user`.
pub fn parse_api_user(json: &str) -> Option<GithubUser> {
    let user: ApiUser = serde_json::from_str(json).ok()?;
    if !is_valid_login(&user.login) {
        return None;
    }

    Some(GithubUser {
        login: user.login,
        name: user.name.filter(|name| !name.trim().is_empty()),
        avatar_url: user.avatar_url.filter(|url| url.starts_with("https://")),
    })
}

/// Parses the login out of `gh auth status`, preferring the active account.
/// Handles both `account <login>` (gh ≥ 2.40) and `as <login>` (older gh).
pub fn parse_auth_status(text: &str) -> Option<String> {
    let mut first = None;
    let mut last = None;

    for line in text.lines() {
        if line.contains("Logged in to github.com") {
            let login = line
                .split_once(" account ")
                .or_else(|| line.split_once(" as "))
                .and_then(|(_, rest)| rest.split_whitespace().next())
                .filter(|login| is_valid_login(login))
                .map(str::to_owned);
            if first.is_none() {
                first.clone_from(&login);
            }
            last = login;
        } else if line.contains("Active account: true") && last.is_some() {
            return last;
        }
    }

    first
}

fn is_valid_login(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= 39
        && login
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || char == '-')
}

/// Finds `gh` on `PATH`, in the usual install dirs, then through the login
/// shell, since apps launched from the Dock don't inherit the shell `PATH`.
fn find_gh() -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    dirs.extend(COMMON_BIN_DIRS.iter().map(PathBuf::from));

    find_in_dirs(&dirs, "gh").or_else(find_gh_in_login_shell)
}

fn find_in_dirs(dirs: &[PathBuf], name: &str) -> Option<PathBuf> {
    dirs.iter()
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.is_file())
}

fn find_gh_in_login_shell() -> Option<PathBuf> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let output = run(
        Path::new(&shell),
        &["-l", "-c", "command -v gh"],
        SHELL_TIMEOUT,
    )?;
    if !output.status.success() {
        return None;
    }

    let path = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    path.is_file().then_some(path)
}

/// Runs a command without a TTY and kills it once `timeout` passes.
fn run(program: &Path, args: &[&str], timeout: Duration) -> Option<Output> {
    let mut child = Command::new(program)
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;

    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return child.wait_with_output().ok(),
            Ok(None) if started.elapsed() < timeout => thread::sleep(Duration::from_millis(50)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_api_user() {
        let json = r#"{
            "login": "jralvarenga",
            "id": 1,
            "name": "Rigo Alvarenga",
            "avatar_url": "https://avatars.githubusercontent.com/u/1?v=4"
        }"#;

        assert_eq!(
            parse_api_user(json),
            Some(GithubUser {
                login: "jralvarenga".into(),
                name: Some("Rigo Alvarenga".into()),
                avatar_url: Some("https://avatars.githubusercontent.com/u/1?v=4".into()),
            })
        );
    }

    #[test]
    fn api_user_without_name_or_avatar_keeps_login() {
        let json = r#"{ "login": "octo-cat", "name": null, "avatar_url": "" }"#;

        assert_eq!(
            parse_api_user(json),
            Some(GithubUser {
                login: "octo-cat".into(),
                name: None,
                avatar_url: None,
            })
        );
    }

    #[test]
    fn rejects_invalid_api_output() {
        assert_eq!(parse_api_user(""), None);
        assert_eq!(parse_api_user("not json"), None);
        assert_eq!(parse_api_user(r#"{ "message": "Bad credentials" }"#), None);
        assert_eq!(parse_api_user(r#"{ "login": "bad login" }"#), None);
    }

    #[test]
    fn parses_auth_status_account_format() {
        let text = "github.com\n  ✓ Logged in to github.com account jralvarenga (keyring)\n  - Active account: true\n  - Git operations protocol: https\n  - Token: gho_************************************\n";

        assert_eq!(parse_auth_status(text), Some("jralvarenga".into()));
    }

    #[test]
    fn parses_auth_status_legacy_format() {
        let text = "github.com\n  ✓ Logged in to github.com as octocat (oauth_token)\n  ✓ Git operations for github.com configured to use https protocol.\n";

        assert_eq!(parse_auth_status(text), Some("octocat".into()));
    }

    #[test]
    fn prefers_active_account_in_auth_status() {
        let text = "github.com\n  ✓ Logged in to github.com account work-account (keyring)\n  - Active account: false\n\n  ✓ Logged in to github.com account personal (keyring)\n  - Active account: true\n";

        assert_eq!(parse_auth_status(text), Some("personal".into()));
    }

    #[test]
    fn returns_none_when_logged_out() {
        let text = "You are not logged into any GitHub hosts. To log in, run: gh auth login\n";

        assert_eq!(parse_auth_status(text), None);
        assert_eq!(parse_auth_status(""), None);
    }

    #[test]
    fn finds_binary_in_first_matching_dir() {
        let root = std::env::temp_dir().join(format!("rcode-gh-test-{}", std::process::id()));
        let empty = root.join("empty");
        let bin = root.join("bin");
        std::fs::create_dir_all(&empty).unwrap();
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("gh"), "").unwrap();

        let found = find_in_dirs(&[empty.clone(), bin.clone()], "gh");
        let missing = find_in_dirs(&[empty], "gh");
        std::fs::remove_dir_all(&root).unwrap();

        assert_eq!(found, Some(bin.join("gh")));
        assert_eq!(missing, None);
    }
}
