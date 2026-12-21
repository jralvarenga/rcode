//! Reads and switches the GitHub accounts of the `gh` CLI. rcode never touches
//! `gh`'s tokens (FR-AG-3): it only runs `gh api user`, `gh auth status` and
//! `gh auth switch`, and opens `gh auth login` in the user's own terminal.

use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

const GH_TIMEOUT: Duration = Duration::from_secs(10);
const SHELL_TIMEOUT: Duration = Duration::from_secs(5);
const COMMON_BIN_DIRS: [&str; 3] = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
const HOSTNAME: &str = "github.com";

/// A GitHub account signed in to `gh` on github.com.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubAccount {
    pub login: String,
    pub active: bool,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

/// Everything the UI needs to show the `gh` accounts.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubState {
    pub gh_installed: bool,
    pub active_user: Option<GithubAccount>,
    pub accounts: Vec<GithubAccount>,
}

/// An account as listed by `gh auth status`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedAccount {
    pub login: String,
    pub active: bool,
}

/// The profile fields read from `gh api user`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiUser {
    pub login: String,
    pub name: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Deserialize)]
struct RawApiUser {
    login: String,
    name: Option<String>,
    avatar_url: Option<String>,
}

/// Lists the github.com accounts of `gh`, with the active one's name and
/// avatar from `gh api user`. Never fails: a missing `gh` or a logged-out
/// CLI shows up in the returned state.
pub fn current_state() -> GithubState {
    let Some(gh) = find_gh() else {
        return GithubState::default();
    };

    let accounts = run(&gh, &["auth", "status", "--hostname", HOSTNAME], GH_TIMEOUT)
        .map(|output| parse_auth_accounts(&combined_output(&output)))
        .unwrap_or_default();
    let api_user = run(&gh, &["api", "user", "--hostname", HOSTNAME], GH_TIMEOUT)
        .ok()
        .filter(|output| output.status.success())
        .and_then(|output| parse_api_user(&String::from_utf8_lossy(&output.stdout)));

    build_state(accounts, api_user)
}

/// Makes `login` the active github.com account of `gh` and returns the
/// refreshed state.
pub fn switch_account(login: &str) -> Result<GithubState, String> {
    if !is_valid_login(login) {
        return Err(format!("\"{login}\" isn't a valid GitHub login."));
    }

    let gh = find_gh().ok_or("GitHub CLI not found. Install gh and try again.")?;
    let output = run(
        &gh,
        &["auth", "switch", "--hostname", HOSTNAME, "--user", login],
        GH_TIMEOUT,
    )
    .map_err(|error| match error {
        RunError::Spawn(error) => format!("Couldn't start gh auth switch: {error}"),
        RunError::Timeout => "gh auth switch didn't finish in time.".into(),
        RunError::Io(error) => format!("Couldn't read the result of gh auth switch: {error}"),
    })?;

    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        return Err(if message.is_empty() {
            format!("Couldn't switch to @{login}.")
        } else {
            message
        });
    }

    Ok(current_state())
}

/// Opens `gh auth login --hostname github.com --web` in Terminal, so the
/// user signs in with `gh`'s own flow and rcode never sees the token.
#[cfg(target_os = "macos")]
pub fn launch_sign_in() -> Result<(), String> {
    use std::fmt::Write as _;
    use std::fs::OpenOptions;
    use std::io::Write as _;
    use std::os::unix::fs::OpenOptionsExt;

    let gh = find_gh().ok_or("GitHub CLI not found. Install gh and try again.")?;
    let mut random = [0; 16];
    getrandom::fill(&mut random)
        .map_err(|error| format!("Couldn't prepare the sign-in script: {error}"))?;
    let mut name = String::from("rcode-gh-login-");
    for byte in random {
        write!(&mut name, "{byte:02x}").expect("writing to a String cannot fail");
    }
    let script = std::env::temp_dir().join(format!("{name}.command"));

    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o700)
        .open(&script)
        .map_err(|error| format!("Couldn't prepare the sign-in script: {error}"))?;
    let written = file.write_all(sign_in_script(&gh).as_bytes());
    drop(file);
    if let Err(error) = written {
        let _ = std::fs::remove_file(&script);
        return Err(format!("Couldn't prepare the sign-in script: {error}"));
    }

    let status = Command::new("/usr/bin/open")
        .args(["-a", "Terminal"])
        .arg(&script)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    match status {
        Ok(status) if status.success() => Ok(()),
        status => {
            let _ = std::fs::remove_file(&script);
            Err(match status {
                Err(error) => format!("Couldn't open Terminal: {error}"),
                Ok(_) => "Couldn't open Terminal. Run gh auth login --web yourself.".into(),
            })
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn launch_sign_in() -> Result<(), String> {
    Err("Run gh auth login --hostname github.com --web in a terminal, then refresh.".into())
}

/// Parses every github.com account out of `gh auth status`, with its active
/// flag. Handles `account <login>` (gh ≥ 2.40) and `as <login>` (older gh,
/// which has one account and no `Active account:` line, so it's active).
pub fn parse_auth_accounts(text: &str) -> Vec<ParsedAccount> {
    let mut accounts: Vec<ParsedAccount> = Vec::new();

    for line in text.lines() {
        if line.contains("Logged in to github.com") || line.contains("log in to github.com") {
            let login = line
                .split_once(" account ")
                .or_else(|| line.split_once(" as "))
                .and_then(|(_, rest)| rest.split_whitespace().next())
                .filter(|login| is_valid_login(login));
            if let Some(login) = login
                && !accounts.iter().any(|account| account.login == login)
            {
                accounts.push(ParsedAccount {
                    login: login.to_owned(),
                    active: false,
                });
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

    accounts
}

/// Parses the JSON printed by `gh api user`.
pub fn parse_api_user(json: &str) -> Option<ApiUser> {
    let user: RawApiUser = serde_json::from_str(json).ok()?;
    if !is_valid_login(&user.login) {
        return None;
    }

    Some(ApiUser {
        login: user.login,
        name: user.name.filter(|name| !name.trim().is_empty()),
        avatar_url: user.avatar_url.filter(|url| url.starts_with("https://")),
    })
}

/// Merges the accounts from `gh auth status` with the active user's profile.
/// Accounts without a profile get their public `github.com/<login>.png`
/// avatar, and the API user alone counts as the account when `gh auth status`
/// listed nothing (for example offline).
fn build_state(accounts: Vec<ParsedAccount>, api_user: Option<ApiUser>) -> GithubState {
    let accounts = if accounts.is_empty() {
        api_user
            .iter()
            .map(|user| ParsedAccount {
                login: user.login.clone(),
                active: true,
            })
            .collect()
    } else {
        accounts
    };

    let accounts: Vec<GithubAccount> = accounts
        .into_iter()
        .map(|account| {
            let profile = api_user
                .as_ref()
                .filter(|user| account.active && user.login.eq_ignore_ascii_case(&account.login));
            GithubAccount {
                name: profile.and_then(|user| user.name.clone()),
                avatar_url: profile
                    .and_then(|user| user.avatar_url.clone())
                    .or_else(|| Some(fallback_avatar_url(&account.login))),
                login: account.login,
                active: account.active,
            }
        })
        .collect();

    GithubState {
        gh_installed: true,
        active_user: accounts.iter().find(|account| account.active).cloned(),
        accounts,
    }
}

fn fallback_avatar_url(login: &str) -> String {
    format!("https://github.com/{login}.png?size=64")
}

/// Accepts GitHub logins, including the underscore in managed user logins.
/// A leading hyphen could be read as a `gh` flag.
fn is_valid_login(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= 39
        && !login.starts_with('-')
        && login
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_'))
}

#[cfg(any(target_os = "macos", test))]
fn sign_in_script(gh: &Path) -> String {
    format!(
        "#!/bin/sh\nrm -f \"$0\"\nclear\n{} auth login --hostname {HOSTNAME} --web\necho\necho \"You can close this window and return to rcode.\"\n",
        shell_quote(&gh.to_string_lossy())
    )
}

/// Quotes a value for `sh` with single quotes.
#[cfg(any(target_os = "macos", test))]
fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

fn combined_output(output: &Output) -> String {
    format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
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
        .find(|candidate| is_executable(candidate))
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    metadata.is_file()
}

fn find_gh_in_login_shell() -> Option<PathBuf> {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let output = run(
        Path::new(&shell),
        &["-l", "-c", "command -v gh"],
        SHELL_TIMEOUT,
    )
    .ok()?;
    if !output.status.success() {
        return None;
    }

    executable_from_shell_output(&String::from_utf8_lossy(&output.stdout))
}

fn executable_from_shell_output(text: &str) -> Option<PathBuf> {
    let path = PathBuf::from(
        text.lines()
            .rev()
            .map(str::trim)
            .find(|line| !line.is_empty())?,
    );
    (path.is_absolute() && is_executable(&path)).then_some(path)
}

#[derive(Debug)]
enum RunError {
    Spawn(io::Error),
    Timeout,
    Io(io::Error),
}

/// Drains one child pipe without blocking the command timeout.
fn drain(mut pipe: impl Read + Send + 'static) -> mpsc::Receiver<io::Result<Vec<u8>>> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = pipe.read_to_end(&mut bytes).map(|_| bytes);
        let _ = sender.send(result);
    });
    receiver
}

/// Runs a command without a TTY and kills it once `timeout` passes.
fn run(program: &Path, args: &[&str], timeout: Duration) -> Result<Output, RunError> {
    let mut child = Command::new(program)
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(RunError::Spawn)?;

    let started = Instant::now();
    let stdout = drain(child.stdout.take().expect("piped stdout"));
    let stderr = drain(child.stderr.take().expect("piped stderr"));
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < timeout => {
                thread::sleep(
                    Duration::from_millis(50).min(timeout.saturating_sub(started.elapsed())),
                );
            }
            result => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(match result {
                    Err(error) => RunError::Io(error),
                    Ok(_) => RunError::Timeout,
                });
            }
        }
    };

    let receive = |pipe: mpsc::Receiver<io::Result<Vec<u8>>>| {
        pipe.recv_timeout(timeout.saturating_sub(started.elapsed()))
            .map_err(|error| match error {
                RecvTimeoutError::Timeout => RunError::Timeout,
                RecvTimeoutError::Disconnected => {
                    RunError::Io(io::Error::other("output reader stopped"))
                }
            })?
            .map_err(RunError::Io)
    };
    Ok(Output {
        status,
        stdout: receive(stdout)?,
        stderr: receive(stderr)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(login: &str, active: bool) -> ParsedAccount {
        ParsedAccount {
            login: login.into(),
            active,
        }
    }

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
            Some(ApiUser {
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
            Some(ApiUser {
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
    fn parses_every_account_with_its_active_flag() {
        let text = "github.com\n  ✓ Logged in to github.com account work-account (keyring)\n  - Active account: false\n  - Git operations protocol: https\n  - Token: gho_************************************\n\n  ✓ Logged in to github.com account personal (keyring)\n  - Active account: true\n  - Git operations protocol: https\n";

        assert_eq!(
            parse_auth_accounts(text),
            vec![parsed("work-account", false), parsed("personal", true)]
        );
    }

    #[test]
    fn keeps_enterprise_managed_user_logins_from_status_and_api() {
        let text = "✓ Logged in to github.com account handle_shortcode (keyring)\n- Active account: true\n";
        assert_eq!(
            parse_auth_accounts(text),
            vec![parsed("handle_shortcode", true)]
        );
        let profile = parse_api_user(r#"{ "login": "handle_shortcode", "name": "Managed User" }"#);
        assert_eq!(profile.unwrap().login, "handle_shortcode");
    }

    #[test]
    fn keeps_accounts_whose_token_failed() {
        let text = "github.com\n  X Failed to log in to github.com account stale (keyring)\n  - Active account: true\n  - The token in keyring is invalid.\n\n  ✓ Logged in to github.com account other (keyring)\n  - Active account: false\n";

        assert_eq!(
            parse_auth_accounts(text),
            vec![parsed("stale", true), parsed("other", false)]
        );
    }

    #[test]
    fn single_legacy_account_is_active() {
        let text = "github.com\n  ✓ Logged in to github.com as octocat (oauth_token)\n  ✓ Git operations for github.com configured to use https protocol.\n";

        assert_eq!(parse_auth_accounts(text), vec![parsed("octocat", true)]);
    }

    #[test]
    fn single_inactive_account_stays_inactive() {
        let text =
            "  ✓ Logged in to github.com account solo (keyring)\n  - Active account: false\n";

        assert_eq!(parse_auth_accounts(text), vec![parsed("solo", false)]);
    }

    #[test]
    fn returns_no_accounts_when_logged_out() {
        let text = "You are not logged into any GitHub hosts. To log in, run: gh auth login\n";

        assert!(parse_auth_accounts(text).is_empty());
        assert!(parse_auth_accounts("").is_empty());
    }

    #[test]
    fn active_user_gets_the_api_profile_and_others_a_fallback_avatar() {
        let state = build_state(
            vec![parsed("work-account", false), parsed("personal", true)],
            Some(ApiUser {
                login: "personal".into(),
                name: Some("Rigo".into()),
                avatar_url: Some("https://avatars.githubusercontent.com/u/1?v=4".into()),
            }),
        );

        let personal = GithubAccount {
            login: "personal".into(),
            active: true,
            name: Some("Rigo".into()),
            avatar_url: Some("https://avatars.githubusercontent.com/u/1?v=4".into()),
        };
        assert_eq!(
            state,
            GithubState {
                gh_installed: true,
                active_user: Some(personal.clone()),
                accounts: vec![
                    GithubAccount {
                        login: "work-account".into(),
                        active: false,
                        name: None,
                        avatar_url: Some("https://github.com/work-account.png?size=64".into()),
                    },
                    personal,
                ],
            }
        );
    }

    #[test]
    fn api_profile_of_another_login_is_ignored() {
        let state = build_state(
            vec![parsed("personal", true)],
            Some(ApiUser {
                login: "someone-else".into(),
                name: Some("Someone".into()),
                avatar_url: None,
            }),
        );

        let active = state.active_user.expect("an active account");
        assert_eq!(active.login, "personal");
        assert_eq!(active.name, None);
        assert_eq!(
            active.avatar_url.as_deref(),
            Some("https://github.com/personal.png?size=64")
        );
    }

    #[test]
    fn api_user_alone_becomes_the_active_account() {
        let state = build_state(
            Vec::new(),
            Some(ApiUser {
                login: "offline".into(),
                name: None,
                avatar_url: None,
            }),
        );

        assert_eq!(state.accounts.len(), 1);
        assert_eq!(
            state.active_user.map(|user| user.login),
            Some("offline".into())
        );
    }

    #[test]
    fn logged_out_state_has_no_active_user() {
        let state = build_state(Vec::new(), None);

        assert!(state.gh_installed);
        assert_eq!(state.active_user, None);
        assert!(state.accounts.is_empty());
    }

    #[test]
    fn switch_rejects_invalid_logins_before_running_gh() {
        for login in [
            "",
            "bad login",
            "-h",
            "--hostname",
            "a;rm -rf ~",
            &"a".repeat(40),
        ] {
            assert!(switch_account(login).is_err(), "accepted {login:?}");
        }
    }

    #[test]
    fn sign_in_script_quotes_the_gh_path() {
        let script = sign_in_script(Path::new("/Users/o'neil/bin/gh"));

        assert!(script.starts_with("#!/bin/sh\n"));
        assert!(
            script.contains("'/Users/o'\\''neil/bin/gh' auth login --hostname github.com --web")
        );
    }

    #[cfg(unix)]
    #[test]
    fn finds_binary_in_first_matching_dir() {
        use std::os::unix::fs::PermissionsExt;

        let root = std::env::temp_dir().join(format!("rcode-gh-test-{}", std::process::id()));
        let empty = root.join("empty");
        let bin = root.join("bin");
        std::fs::create_dir(&root).unwrap();
        std::fs::create_dir(&empty).unwrap();
        std::fs::create_dir(&bin).unwrap();
        let fake = empty.join("gh");
        let executable = bin.join("gh");
        std::fs::write(&fake, "").unwrap();
        std::fs::set_permissions(fake, std::fs::Permissions::from_mode(0o600)).unwrap();
        std::fs::write(&executable, "").unwrap();
        std::fs::set_permissions(&executable, std::fs::Permissions::from_mode(0o700)).unwrap();

        let found = find_in_dirs(&[empty.clone(), bin.clone()], "gh");
        let missing = find_in_dirs(&[empty], "gh");
        let from_shell =
            executable_from_shell_output(&format!("Login banner\n{}\n\n", executable.display()));
        std::fs::remove_dir_all(&root).unwrap();

        assert_eq!(found, Some(executable.clone()));
        assert_eq!(from_shell, Some(executable));
        assert_eq!(missing, None);
    }

    #[cfg(unix)]
    #[test]
    fn captures_more_than_a_pipe_buffer_from_both_streams() {
        let output = run(
            Path::new("/bin/sh"),
            &["-c", "/bin/dd if=/dev/zero bs=1024 count=256 2>/dev/null; /bin/dd if=/dev/zero bs=1024 count=256 1>&2 2>/dev/null"],
            Duration::from_secs(5),
        ).unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout.len(), 256 * 1024);
        assert_eq!(output.stderr.len(), 256 * 1024);
    }

    #[test]
    fn reports_a_missing_program_as_a_spawn_failure() {
        assert!(matches!(
            run(Path::new(""), &[], GH_TIMEOUT),
            Err(RunError::Spawn(_))
        ));
    }

    #[cfg(unix)]
    #[test]
    fn reports_a_child_that_exceeds_the_deadline_as_a_timeout() {
        assert!(matches!(
            run(Path::new("/bin/sleep"), &["5"], Duration::from_millis(50)),
            Err(RunError::Timeout)
        ));
    }
}
