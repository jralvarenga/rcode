//! Commands passed to OpenSSH, and the published server archives it can use.
use super::{Executable, Remote};
use crate::cli::process::{self, Live};
use serde::Deserialize;
use std::{
    collections::BTreeSet,
    io::Read,
    net::Ipv6Addr,
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex, atomic::AtomicBool},
    time::Duration,
};

const NO_SERVER: &str = "Install rcode from https://github.com/jralvarenga/rcode/releases or follow the build commands at https://github.com/jralvarenga/rcode#adding-computers-over-ssh. Put rcode on the SSH login shell’s PATH, then run `rcode serve` there.";
const OLD_SERVER: &str = "rcode is too old for SSH setup. Update the rcode on the SSH login shell’s PATH, then run `rcode serve` again.";
const RELEASE: &str = "https://api.github.com/repos/jralvarenga/rcode/releases/latest";

/// Accepts a host alias, DNS name, IP address or user@host. OpenSSH resolves aliases.
pub(in crate::computers) fn host(input: &str) -> Result<String, String> {
    let target = input.trim();
    let atom = |part: &str| {
        !part.is_empty()
            && !part.starts_with('-')
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
    };
    let (user, hostname) = match target.split_once('@') {
        Some((user, name)) if atom(user) => (format!("{user}@"), name),
        Some(_) => return Err("Enter an SSH host or alias, such as user@example.com.".into()),
        None => (String::new(), target),
    };
    let ipv6 = hostname
        .strip_prefix('[')
        .and_then(|name| name.strip_suffix(']'))
        .unwrap_or(hostname);
    if target.len() <= 255 && (atom(hostname) || ipv6.parse::<Ipv6Addr>().is_ok()) {
        return Ok(format!("{user}{ipv6}"));
    }
    Err("Enter an SSH host or alias, such as user@example.com.".into())
}

/// Suggests literal aliases from Host lines, including OpenSSH's Include files.
pub(in crate::computers) fn aliases(home: &Path) -> Result<Vec<String>, String> {
    let config = home.join(".ssh/config");
    let mut hosts = BTreeSet::new();
    discover(home, &config, 0, &mut BTreeSet::new(), &mut hosts)
        .map_err(|_| "Couldn’t read ~/.ssh/config.".to_owned())?;
    Ok(hosts.into_iter().collect())
}

fn discover(
    home: &Path,
    path: &Path,
    depth: u8,
    seen: &mut BTreeSet<PathBuf>,
    hosts: &mut BTreeSet<String>,
) -> std::io::Result<()> {
    if depth > 8 || seen.len() >= 128 || !path.is_file() || !seen.insert(path.canonicalize()?) {
        return Ok(());
    }
    let config = std::fs::read_to_string(path)?;
    for (kind, args) in config.lines().filter_map(config_line) {
        if kind.eq_ignore_ascii_case("host") {
            hosts.extend(args.iter().filter_map(|arg| host(arg).ok()));
        } else if kind.eq_ignore_ascii_case("include") {
            for pattern in args {
                let resolved = if let Some(suffix) = pattern.strip_prefix("~/") {
                    home.join(suffix)
                } else {
                    home.join(".ssh").join(pattern)
                };
                if let Some(files) = resolved.to_str().and_then(|path| glob::glob(path).ok()) {
                    for file in files.flatten().take(128) {
                        let _ = discover(home, &file, depth + 1, seen, hosts);
                    }
                }
            }
        }
    }
    Ok(())
}

fn config_line(line: &str) -> Option<(&str, Vec<String>)> {
    let line = line.trim();
    let end = line.find(|c: char| c.is_whitespace() || c == '=')?;
    let values = line[end..].trim_start_matches(|c: char| c.is_whitespace() || c == '=');
    Some((&line[..end], shlex::split(values)?))
}

pub(super) struct Ssh {
    executable: Executable,
    host: String,
}

impl Ssh {
    pub fn new(executable: Executable, host: String) -> Self {
        Self { executable, host }
    }

    fn command(&self) -> Command {
        let (program, agent) = &self.executable;
        let mut call = Command::new(program);
        if let Some(agent) = agent {
            call.env("SSH_AUTH_SOCK", agent);
        }
        call.env("LC_ALL", "C")
            .env("SSH_ASKPASS_REQUIRE", "never")
            .args([
                "-T",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=yes",
                "-o",
                "UpdateHostKeys=no",
                "-o",
                "ConnectTimeout=8",
                "-o",
                "ConnectionAttempts=1",
                "-o",
                "ServerAliveInterval=10",
                "-o",
                "ServerAliveCountMax=2",
                "-o",
                "ControlMaster=no",
                "-o",
                "ControlPath=none",
                "-o",
                "ForkAfterAuthentication=no",
                "-o",
                "PermitLocalCommand=no",
                "-o",
                "RemoteCommand=none",
                "-o",
                "ForwardAgent=no",
                "-o",
                "ForwardX11=no",
                "-o",
                "LogLevel=ERROR",
            ]);
        call
    }

    fn run(
        &self,
        script: &str,
        patience: Duration,
        stop: &AtomicBool,
        failure: &str,
    ) -> Result<String, String> {
        let mut call = self.command();
        call.args([
            "-o",
            "ClearAllForwardings=yes",
            "--",
            &self.host,
            &login_script(script),
        ]);
        let capture =
            process::run_with_stdout_limit(call, patience, stop, None, 32 * 1024, |_, _, _| false)
                .ok_or("Couldn’t start OpenSSH.")?;
        if !capture.success() {
            let stderr = String::from_utf8_lossy(&capture.stderr);
            if capture.status.and_then(|status| status.code()) == Some(255)
                || capture.status.is_none()
            {
                return Err(problem(&stderr));
            }
            if stderr.contains("sh: command not found")
                || stderr.contains("not recognized as an internal")
            {
                return Err("This SSH host has no POSIX shell. Use a macOS or Linux host.".into());
            }
            return Err(failure.into());
        }
        Ok(capture.text())
    }

    pub fn forward(&self, port: u16, remote: u16) -> Result<Forward, String> {
        let mut call = self.command();
        let mapping = format!("127.0.0.1:{port}:127.0.0.1:{remote}");
        call.args([
            "-N",
            "-o",
            "ExitOnForwardFailure=yes",
            "-L",
            &mapping,
            "--",
            &self.host,
        ]);
        let mut live =
            process::spawn(call).map_err(|_| "Couldn’t start the OpenSSH port forward.")?;
        drop(live.stdin.take());
        drop(live.stdout.take());
        let output = Arc::new(Mutex::new(String::new()));
        let read = output.clone();
        let stderr = live.stderr.take().expect("process runner pipes stderr");
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = stderr.take(16 * 1024).read_to_end(&mut bytes);
            *read.lock().unwrap() = String::from_utf8_lossy(&bytes).into_owned();
        });
        Ok(Forward { live, output })
    }

    pub fn server(&self, pair: bool, stop: &AtomicBool) -> Result<Remote, String> {
        let script = if pair {
            format!("set -- --computer\n{BOOT}")
        } else {
            format!("set --\n{BOOT}")
        };
        let boot = || {
            self.run(
                &script,
                Duration::from_secs(37),
                stop,
                "Couldn’t start rcode there. Run `rcode serve` in a terminal to see why.",
            )
        };
        let first = boot()?;
        let status = marked(&first, "RCODE_SSH_STATUS");
        if status.is_some_and(|status| status.starts_with("missing ") || status.starts_with("old "))
            && pair
        {
            let status = status.expect("status was present");
            let (state, platform) = status.split_once(' ').expect("status includes a platform");
            if let Some(asset) = release(platform)? {
                let install = install_script(&asset, platform);
                let failure = "Couldn’t verify or install the published rcode server. Check disk space and that curl, tar and a SHA-256 checksum tool are installed.";
                let installed = self.run(&install, Duration::from_secs(200), stop, failure)?;
                match marked(&installed, "RCODE_SSH_INSTALLED") {
                    Some("yes") => {}
                    Some("old") => return Err(OLD_SERVER.into()),
                    _ => return Err(failure.into()),
                }
                return read_server(&boot()?);
            }
            return Err(if state == "old" {
                OLD_SERVER
            } else {
                NO_SERVER
            }
            .into());
        }
        read_server(&first)
    }
}

pub(super) struct Forward {
    pub live: Live,
    output: Arc<Mutex<String>>,
}

impl Forward {
    pub async fn problem(&self) -> String {
        // The stderr reader finishes once SSH exits.
        tokio::time::sleep(Duration::from_millis(50)).await;
        problem(&self.output.lock().unwrap())
    }
}

fn problem(stderr: &str) -> String {
    let stderr = stderr.to_ascii_lowercase();
    let message = if stderr.contains("remote host identification has changed") {
        "The SSH host key changed. Verify the new key with the host’s administrator and update known_hosts."
    } else if stderr.contains("host key verification failed")
        || stderr.contains("no host key is known")
    {
        "The SSH host key isn’t trusted. Verify it and connect from a terminal once to add it to known_hosts."
    } else if stderr.contains("permission denied") || stderr.contains("authentication failed") {
        "SSH sign-in was refused. Set up a key or unlock it in your SSH agent, then try again."
    } else if stderr.contains("address already in use") || stderr.contains("port forwarding") {
        "OpenSSH couldn’t start the port forward. Check that TCP forwarding is allowed and try again."
    } else {
        "The SSH host didn’t answer. Check the host, network and SSH service."
    };
    message.into()
}

fn quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\"'\"'"))
}

fn login_script(script: &str) -> String {
    format!("sh -lc {}", quote(script))
}

fn marked<'a>(output: &'a str, prefix: &str) -> Option<&'a str> {
    output
        .lines()
        .rev()
        .find_map(|line| line.strip_prefix(prefix)?.strip_prefix(' '))
}

fn read_server(output: &str) -> Result<Remote, String> {
    if let Some(json) = marked(output, "RCODE_SSH") {
        let answer: Remote = serde_json::from_str(json)
            .map_err(|_| "rcode’s SSH server returned an invalid response.")?;
        if answer.port != 0 && !answer.environment_id.is_empty() {
            return Ok(answer);
        }
    }
    let status = marked(output, "RCODE_SSH_STATUS").unwrap_or_default();
    let message = if status.starts_with("unsupported ") {
        "This SSH host’s operating system isn’t supported. Use a macOS or Linux host."
    } else if status.starts_with("missing ") {
        NO_SERVER
    } else if status.starts_with("old ") {
        OLD_SERVER
    } else if status == "startup" {
        "rcode couldn’t start there. Close any rcode window running without a server, then run `rcode serve` in a terminal to see why."
    } else {
        "rcode’s SSH server didn’t respond as expected. Update rcode on the host and try again."
    };
    Err(message.into())
}

/// The listener is opened only by a locally authenticated CLI with the server
/// record. The SSH connection carries the code back on its stdout.
const BOOT: &str = r#"
os=$(uname -s)
arch=$(uname -m)
case "$os/$arch" in
  Linux/x86_64) platform=linux-x86_64 ;;
  Linux/aarch64|Linux/arm64) platform=linux-aarch64 ;;
  Darwin/x86_64) platform=macos-x86_64 ;;
  Darwin/arm64) platform=macos-aarch64 ;;
  *) platform=unknown ;;
esac
managed="$HOME/.local/share/rcode/ssh/rcode-server/rcode"
if [ "$os" = Darwin ]; then
  managed="$HOME/.local/share/rcode/ssh/rcode.app/Contents/MacOS/rcode"
fi
if [ -x "$managed" ]; then
  program="$managed"
elif command -v rcode >/dev/null 2>&1; then
  program=$(command -v rcode)
else
  case "$os" in
    Linux|Darwin) printf 'RCODE_SSH_STATUS missing %s\n' "$platform" ;;
    *) printf 'RCODE_SSH_STATUS unsupported system\n' ;;
  esac
  exit 0
fi
if ! "$program" --help 2>/dev/null | grep -q 'ssh-server'; then
  printf 'RCODE_SSH_STATUS old %s\n' "$platform"
  exit 0
fi
open_server() { "$program" ssh-server "$@" 2>/dev/null; }
if open_server "$@"; then exit 0; fi
if "$program" status 2>/dev/null | grep -q ' is running,'; then
  printf 'RCODE_SSH_STATUS old %s\n' "$platform"
  exit 0
fi
umask 077
mkdir -p "$HOME/.local/share/rcode/ssh" || exit 1
nohup "$program" serve </dev/null >>"$HOME/.local/share/rcode/ssh/server.log" 2>&1 &
i=0
while [ "$i" -lt 16 ]; do
  if open_server "$@"; then exit 0; fi
  i=$((i + 1))
  sleep 1
done
printf 'RCODE_SSH_STATUS startup\n'
"#;

#[derive(Deserialize)]
struct Release {
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    digest: Option<String>,
    state: String,
}

/// Uses GitHub's digest for the uploaded asset, independently of the download.
fn release(platform: &str) -> Result<Option<Asset>, String> {
    if platform == "unknown" {
        return Ok(None);
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("rcode")
        .build()
        .map_err(|_| "Couldn’t look for a published rcode server.")?;
    let answer = client.get(RELEASE).send()
        .map_err(|_| "Couldn’t check GitHub for a published rcode server. Try again or install rcode on the host.")?;
    if answer.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let released: Release = answer
        .error_for_status()
        .and_then(reqwest::blocking::Response::json)
        .map_err(|_| "Couldn’t read the published rcode server release on GitHub.")?;
    if released.draft || released.prerelease {
        return Ok(None);
    }
    let name = if let Some(arch) = platform.strip_prefix("macos-") {
        format!("rcode-{arch}.app.tar.gz")
    } else {
        format!("rcode-server-{platform}.tar.gz")
    };
    Ok(released.assets.into_iter().find(|asset| {
        asset.state == "uploaded"
            && asset.name == name
            && asset
                .browser_download_url
                .starts_with("https://github.com/jralvarenga/rcode/releases/download/")
            && asset.browser_download_url.ends_with(&format!("/{name}"))
            && checksum(asset).is_some()
    }))
}

fn checksum(asset: &Asset) -> Option<&str> {
    let sum = asset.digest.as_deref()?.strip_prefix("sha256:")?;
    (sum.len() == 64 && sum.bytes().all(|byte| byte.is_ascii_hexdigit())).then_some(sum)
}

fn install_script(asset: &Asset, platform: &str) -> String {
    let url = quote(&asset.browser_download_url);
    let sum = quote(checksum(asset).expect("a verified release asset has a SHA-256 digest"));
    let (bundle, program) = if platform.starts_with("macos-") {
        ("rcode.app", "rcode.app/Contents/MacOS/rcode")
    } else {
        ("rcode-server", "rcode-server/rcode")
    };
    let bundle = quote(bundle);
    let program = quote(program);
    format!(
        r#"
set -eu
umask 077
root="$HOME/.local/share/rcode/ssh"
mkdir -p "$root"
stage=$(mktemp -d "$root/install.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
curl --proto '=https' --proto-redir '=https' -fsSL --max-time 150 {url} -o "$stage/server.tar.gz"
cd "$stage"
if command -v sha256sum >/dev/null 2>&1; then
  printf '%s  server.tar.gz\n' {sum} | sha256sum -c - >/dev/null
else
  printf '%s  server.tar.gz\n' {sum} | shasum -a 256 -c - >/dev/null
fi
tar -xzf server.tar.gz
test -x {program}
if ! ./{program} --help | grep -q 'ssh-server'; then
  printf 'RCODE_SSH_INSTALLED old\n'
  exit 0
fi
if [ -e "$root"/{bundle} ]; then
  if "$root"/{program} --help | grep -q 'ssh-server'; then
    printf 'RCODE_SSH_INSTALLED yes\n'
    exit 0
  fi
  exit 1
fi
mv {bundle} "$root/"
printf 'RCODE_SSH_INSTALLED yes\n'
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_aliases_users_and_ip_addresses() {
        for (input, expected) in [
            (" lab-pc ", "lab-pc"),
            ("user@example.test", "user@example.test"),
            ("10.0.0.4", "10.0.0.4"),
            ("user@[2001:db8::2]", "user@2001:db8::2"),
        ] {
            assert_eq!(host(input).as_deref(), Ok(expected));
        }
    }

    #[test]
    fn refuses_options_shell_syntax_and_ambiguous_hosts() {
        for input in [
            "-oProxyCommand",
            "user@-lab",
            "two words",
            "host;extra",
            "host\nother",
            "host$HOME",
            "ssh://lab",
            "user@host@other",
            "lab:22",
        ] {
            assert!(host(input).is_err(), "{input:?}");
        }
    }

    #[test]
    fn suggests_literal_hosts_in_ssh_config() {
        let config = r#"
          Host lab "test-host" !exclude *.example.test  # shared hosts
            HostName servers.example.test
          Match Host ignored
          HOST = lab test-2
        "#;
        let home = tempfile::tempdir().unwrap();
        let ssh = home.path().join(".ssh");
        std::fs::create_dir_all(ssh.join("config.d")).unwrap();
        std::fs::write(
            ssh.join("config"),
            format!("{config}\nInclude config.d/*.conf\n"),
        )
        .unwrap();
        std::fs::write(
            ssh.join("config.d/test.conf"),
            "Host included\nInclude config",
        )
        .unwrap();
        assert_eq!(
            aliases(home.path()).unwrap(),
            ["included", "lab", "test-2", "test-host"]
        );
    }

    #[test]
    fn uses_checked_non_interactive_ssh_options() {
        let ssh = Ssh::new(("ssh".into(), None), "lab".into());
        let call = ssh.command();
        let args: Vec<_> = call.get_args().map(|arg| arg.to_str().unwrap()).collect();
        for option in [
            "BatchMode=yes",
            "StrictHostKeyChecking=yes",
            "ControlPath=none",
            "ForwardAgent=no",
            "ForkAfterAuthentication=no",
        ] {
            assert!(args.windows(2).any(|pair| pair == ["-o", option]));
        }
        assert_eq!(
            login_script("printf '%s' 'a b'"),
            "sh -lc 'printf '\"'\"'%s'\"'\"' '\"'\"'a b'\"'\"''"
        );
    }

    #[test]
    fn installs_using_the_release_url_and_checksum() {
        let digest = "b".repeat(64);
        let asset = Asset {
            name: "archive.tar.gz".into(),
            browser_download_url: "https://example.test/releases/download/v1/archive.tar.gz".into(),
            digest: Some(format!("sha256:{digest}")),
            state: "uploaded".into(),
        };
        let script = install_script(&asset, "linux-x86_64");
        assert!(script.contains(&format!("'{}'", asset.browser_download_url)));
        assert!(script.contains(&format!("'{digest}' | sha256sum -c -")));
        assert!(script.find("sha256sum -c").unwrap() < script.find("tar -xzf").unwrap());
        assert!(script.contains("mv 'rcode-server' \"$root/\""));
    }
}
