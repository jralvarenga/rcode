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
const RELEASES: &str = "https://api.github.com/repos/jralvarenga/rcode/releases";
const DOWNLOADS: &str = "https://github.com/jralvarenga/rcode/releases/download/";
/// The server installed there matches this app.
const VERSION: &str = env!("CARGO_PKG_VERSION");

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

    pub fn forward(&self, socket: &Path, remote: u16) -> Result<Forward, String> {
        let mut call = self.command();
        let mapping = format!("{}:127.0.0.1:{remote}", socket.display());
        call.args([
            "-o",
            "ExitOnForwardFailure=yes",
            "-L",
            &mapping,
            "--",
            &self.host,
            "cat >/dev/null",
        ]);
        let mut live =
            process::spawn(call).map_err(|_| "Couldn’t start the OpenSSH port forward.")?;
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

    /// Opens rcode's loopback listener there, starting or installing the
    /// server first when none runs.
    pub fn server(&self, pair: bool, stop: &AtomicBool) -> Result<Remote, String> {
        let boot = |fallback: bool| {
            self.run(
                &boot_script(VERSION, pair, fallback),
                Duration::from_secs(37),
                stop,
                "Couldn’t start rcode there. Run `rcode serve` in a terminal to see why.",
            )
        };
        let first = boot(false)?;
        let Some(status) = marked(&first, "RCODE_SSH_STATUS") else {
            return read_server(&first);
        };
        let Some(rest) = status.strip_prefix("install ") else {
            return read_server(&first);
        };
        let (platform, best) = rest.split_once(' ').unwrap_or((rest, "none"));
        let installed = (best != "none").then_some(best);
        let asset = match release(platform, VERSION) {
            Ok(asset) => asset,
            // An rcode that works is better than none while GitHub doesn't answer.
            Err(_) if installed.is_some() => None,
            Err(problem) => return Err(problem),
        };
        if let Some(asset) = asset {
            let failure = "Couldn’t verify or install the published rcode server. Check disk space and that curl, tar and a SHA-256 checksum tool are installed.";
            let output = self.run(
                &install_script(&asset, platform, VERSION),
                Duration::from_secs(200),
                stop,
                failure,
            )?;
            return match marked(&output, "RCODE_SSH_INSTALLED") {
                Some("yes") => read_server(&boot(false)?),
                Some("busy") => Err(
                    "Another rcode is installing the server there. Try again in a minute.".into(),
                ),
                Some("mismatch") => Err(format!(
                    "The published rcode {VERSION} server for {platform} can’t be set up over SSH. {NO_SERVER}"
                )),
                _ => Err(failure.into()),
            };
        }
        if installed.is_some() {
            return read_server(&boot(true)?);
        }
        let published = published(platform).unwrap_or_default();
        Err(missing_release(platform, &published))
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
    if status.starts_with("unsupported") {
        return Err(
            "This SSH host’s operating system isn’t supported. Use a macOS or Linux host.".into(),
        );
    }
    if let Some(rest) = status.strip_prefix("running ") {
        let version = rest.split_once(' ').map_or("", |(_, version)| version);
        let named = if version.is_empty() {
            "An older rcode".to_owned()
        } else {
            format!("rcode {version}")
        };
        return Err(format!(
            "{named} already runs there and can’t be reached over SSH. When its agents are done, run `rcode stop` there and try again."
        ));
    }
    if let Some(rest) = status.strip_prefix("install ") {
        let platform = rest.split_once(' ').map_or(rest, |(platform, _)| platform);
        return Err(missing_release(platform, &[]));
    }
    Err(if status == "startup" {
        "rcode couldn’t start there. Close any rcode window running without a server, then run `rcode serve` in a terminal to see why."
    } else {
        "rcode’s SSH server didn’t respond as expected. Update rcode on the host and try again."
    }
    .into())
}

fn missing_release(platform: &str, published: &[String]) -> String {
    let others = if published.is_empty() {
        "No published release has one yet.".to_owned()
    } else {
        format!("Published versions with one: {}.", published.join(", "))
    };
    format!("rcode {VERSION} has no published server for {platform}. {others} {NO_SERVER}")
}

/// The script that finds a server there, the newest first, without stopping
/// one that runs. `fallback` takes an older one when this version can't be had.
fn boot_script(want: &str, pair: bool, fallback: bool) -> String {
    let args = if pair { " --computer" } else { "" };
    format!(
        "want={}\nfallback={}\nset --{args}\n{BOOT}",
        quote(want),
        u8::from(fallback)
    )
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
case "$os" in
  Linux|Darwin) ;;
  *) printf 'RCODE_SSH_STATUS unsupported system\n'; exit 0 ;;
esac
root="$HOME/.local/share/rcode/ssh"
inner=rcode-server/rcode
if [ "$os" = Darwin ]; then inner=rcode.app/Contents/MacOS/rcode; fi
version_of() {
  "$1" --version </dev/null 2>/dev/null | sed -n 's/^rcode \([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$/\1/p' | head -n 1
}
at_least() {
  [ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)" = "$1" ]
}
candidates=
for found in "$root"/versions/*/"$inner"; do
  if [ -x "$found" ]; then candidates="$candidates
$found"; fi
done
if command -v rcode >/dev/null 2>&1; then candidates="$candidates
$(command -v rcode)"; fi
any= capable= best= best_version=
while IFS= read -r program; do
  [ -n "$program" ] || continue
  [ -n "$any" ] || any=$program
  "$program" --help </dev/null 2>/dev/null | grep -q 'ssh-server' || continue
  [ -n "$capable" ] || capable=$program
  version=$(version_of "$program")
  [ -n "$version" ] || continue
  if [ -z "$best_version" ] || ! at_least "$best_version" "$version"; then
    best=$program
    best_version=$version
  fi
done <<CANDIDATES
$candidates
CANDIDATES
if [ -n "$capable" ] && "$capable" ssh-server "$@" </dev/null 2>/dev/null; then exit 0; fi
if [ -n "$any" ]; then
  running=$("$any" status </dev/null 2>/dev/null | sed -n 's/^rcode \([^ ]*\) is running,.*/\1/p' | head -n 1)
  if [ -n "$running" ]; then
    printf 'RCODE_SSH_STATUS running %s %s\n' "$platform" "$running"
    exit 0
  fi
fi
if [ -z "$best" ] || { ! at_least "$best_version" "$want" && [ "$fallback" != 1 ]; }; then
  printf 'RCODE_SSH_STATUS install %s %s\n' "$platform" "${best_version:-none}"
  exit 0
fi
umask 077
mkdir -p "$root" || exit 1
nohup "$best" serve </dev/null >>"$root/server.log" 2>&1 &
i=0
while [ "$i" -lt 16 ]; do
  if "$best" ssh-server "$@" </dev/null 2>/dev/null; then exit 0; fi
  i=$((i + 1))
  sleep 1
done
printf 'RCODE_SSH_STATUS startup\n'
"#;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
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

fn github() -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("rcode")
        .build()
        .map_err(|_| "Couldn’t look for a published rcode server.".into())
}

fn asset_name(platform: &str) -> String {
    if let Some(arch) = platform.strip_prefix("macos-") {
        format!("rcode-{arch}.app.tar.gz")
    } else {
        format!("rcode-server-{platform}.tar.gz")
    }
}

/// The platform's archive of a stable release, with GitHub's own digest of
/// the upload, which is checked independently of the download.
fn usable(released: Release, platform: &str) -> Option<Asset> {
    if released.draft || released.prerelease {
        return None;
    }
    let name = asset_name(platform);
    let folder = format!("{DOWNLOADS}{}/", released.tag_name);
    released.assets.into_iter().find(|asset| {
        asset.state == "uploaded"
            && asset.name == name
            && asset.browser_download_url == format!("{folder}{name}")
            && checksum(asset).is_some()
    })
}

/// The release of exactly this version, never another one.
fn release(platform: &str, version: &str) -> Result<Option<Asset>, String> {
    if platform == "unknown" {
        return Ok(None);
    }
    let answer = github()?
        .get(format!("{RELEASES}/tags/v{version}"))
        .send()
        .map_err(|_| "Couldn’t check GitHub for a published rcode server. Try again or install rcode on the host.")?;
    if answer.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let released: Release = answer
        .error_for_status()
        .and_then(reqwest::blocking::Response::json)
        .map_err(|_| "Couldn’t read the published rcode server release on GitHub.")?;
    if released.tag_name != format!("v{version}") {
        return Ok(None);
    }
    Ok(usable(released, platform))
}

/// The versions with a server for the platform, to name when this one has none.
fn published(platform: &str) -> Result<Vec<String>, String> {
    if platform == "unknown" {
        return Ok(Vec::new());
    }
    let releases: Vec<Release> = github()?
        .get(format!("{RELEASES}?per_page=30"))
        .send()
        .and_then(reqwest::blocking::Response::error_for_status)
        .and_then(reqwest::blocking::Response::json)
        .map_err(|_| "Couldn’t list the published rcode releases.")?;
    Ok(releases
        .into_iter()
        .filter_map(|released| {
            let tag = released.tag_name.clone();
            usable(released, platform).map(|_| tag)
        })
        .take(5)
        .collect())
}

fn checksum(asset: &Asset) -> Option<&str> {
    let sum = asset.digest.as_deref()?.strip_prefix("sha256:")?;
    (sum.len() == 64 && sum.bytes().all(|byte| byte.is_ascii_hexdigit())).then_some(sum)
}

/// Installs into `versions/<version>` under a lock that an installer which
/// died leaves to the next one, and swaps it in with one rename.
fn install_script(asset: &Asset, platform: &str, version: &str) -> String {
    let url = quote(&asset.browser_download_url);
    let sum = quote(checksum(asset).expect("a verified release asset has a SHA-256 digest"));
    let inner = quote(if platform.starts_with("macos-") {
        "rcode.app/Contents/MacOS/rcode"
    } else {
        "rcode-server/rcode"
    });
    let want = quote(version);
    format!(
        r#"
set -eu
umask 077
want={want}
inner={inner}
root="$HOME/.local/share/rcode/ssh"
versions="$root/versions"
lock="$root/install.lock"
stage=
mkdir -p "$versions"
waited=0
while ! mkdir "$lock" 2>/dev/null; do
  holder=$(cat "$lock/pid" 2>/dev/null || true)
  if [ -n "$holder" ]; then
    if ! kill -0 "$holder" 2>/dev/null; then rm -rf "$lock"; continue; fi
  elif [ -n "$(find "$lock" -prune -mmin +1 2>/dev/null)" ]; then
    rm -rf "$lock"
    continue
  fi
  waited=$((waited + 1))
  if [ "$waited" -ge 30 ]; then
    printf 'RCODE_SSH_INSTALLED busy\n'
    exit 0
  fi
  sleep 1
done
trap 'rm -rf "$stage" "$lock"' EXIT
printf '%s\n' "$$" > "$lock/pid"
rm -rf "$versions"/.stage.*
ready() {{
  [ -x "$1/$inner" ] &&
    "$1/$inner" --version </dev/null 2>/dev/null | grep -qxF "rcode $want" &&
    "$1/$inner" --help </dev/null 2>/dev/null | grep -q 'ssh-server'
}}
target="$versions/$want"
if ready "$target"; then
  printf 'RCODE_SSH_INSTALLED yes\n'
  exit 0
fi
stage=$(mktemp -d "$versions/.stage.XXXXXXXX")
curl --proto '=https' --proto-redir '=https' -fsSL --max-time 150 {url} -o "$stage/server.tar.gz"
if command -v sha256sum >/dev/null 2>&1; then
  (cd "$stage" && printf '%s  server.tar.gz\n' {sum} | sha256sum -c - >/dev/null)
else
  (cd "$stage" && printf '%s  server.tar.gz\n' {sum} | shasum -a 256 -c - >/dev/null)
fi
mkdir "$stage/tree"
tar -xzf "$stage/server.tar.gz" -C "$stage/tree"
if ! ready "$stage/tree"; then
  printf 'RCODE_SSH_INSTALLED mismatch\n'
  exit 0
fi
rm -rf "$target"
mv "$stage/tree" "$target"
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
    fn installs_only_the_matching_release() {
        let digest = "b".repeat(64);
        let release = |tag: &str, url: &str| Release {
            tag_name: tag.into(),
            draft: false,
            prerelease: false,
            assets: vec![Asset {
                name: "rcode-server-linux-x86_64.tar.gz".into(),
                browser_download_url: url.into(),
                digest: Some(format!("sha256:{digest}")),
                state: "uploaded".into(),
            }],
        };
        let own = format!("{DOWNLOADS}v1.2.3/rcode-server-linux-x86_64.tar.gz");
        assert!(usable(release("v1.2.3", &own), "linux-x86_64").is_some());
        assert!(usable(release("v1.2.3", &own), "linux-aarch64").is_none());
        let elsewhere =
            "https://example.test/releases/download/v1.2.3/rcode-server-linux-x86_64.tar.gz";
        assert!(usable(release("v1.2.3", elsewhere), "linux-x86_64").is_none());
        // An asset of another release never stands in for this one.
        assert!(usable(release("v1.2.4", &own), "linux-x86_64").is_none());
        let asset = usable(release("v1.2.3", &own), "linux-x86_64").unwrap();
        let script = install_script(&asset, "linux-x86_64", "1.2.3");
        assert!(script.contains(&format!("'{own}'")));
        assert!(script.contains(&format!("'{digest}' | sha256sum -c -")));
        assert!(script.find("sha256sum -c").unwrap() < script.find("tar -xzf").unwrap());
        assert!(script.contains("want='1.2.3'"));
        assert!(script.contains("mv \"$stage/tree\" \"$target\""));
        assert!(missing_release("linux-x86_64", &["v0.9.0".into()]).contains("v0.9.0"));
    }

    #[cfg(unix)]
    mod scripts {
        use super::super::*;
        use std::{fs, os::unix::fs::PermissionsExt, path::Path, process::Command};

        fn inner() -> &'static str {
            if cfg!(target_os = "macos") {
                "rcode.app/Contents/MacOS/rcode"
            } else {
                "rcode-server/rcode"
            }
        }

        fn executable(path: &Path, text: &str) {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
        }

        /// A stand-in for the rcode CLI. `$HOME/running` holds the version of
        /// the server that runs.
        fn fake_rcode(path: &Path, version: &str, capable: bool) {
            let help = if capable {
                "  ssh-server  Open access"
            } else {
                "  serve"
            };
            executable(
                path,
                &format!(
                    r#"#!/bin/sh
case "$1" in
  --version) echo 'rcode {version}' ;;
  --help) echo '{help}' ;;
  ssh-server)
    [ -f "$HOME/running" ] || exit 1
    printf 'RCODE_SSH {{"port":1,"code":null,"environmentId":"%s"}}\n' "$(cat "$HOME/running")" ;;
  status) [ -f "$HOME/running" ] && echo "rcode $(cat "$HOME/running") is running, without a window. No agent is working." ;;
  serve) echo '{version}' > "$HOME/running" ;;
esac
"#
                ),
            );
        }

        fn run(home: &Path, script: &str) -> String {
            let output = Command::new("sh")
                .args(["-c", script])
                .env("HOME", home)
                .env(
                    "PATH",
                    format!("{}:/usr/bin:/bin", home.join("bin").display()),
                )
                .output()
                .unwrap();
            String::from_utf8(output.stdout).unwrap()
        }

        fn managed(home: &Path, version: &str) -> std::path::PathBuf {
            home.join(".local/share/rcode/ssh/versions")
                .join(version)
                .join(inner())
        }

        #[test]
        fn starts_the_newest_and_never_downgrades() {
            let home = tempfile::tempdir().unwrap();
            fake_rcode(&managed(home.path(), "0.1.0"), "0.1.0", true);
            fake_rcode(&home.path().join("bin/rcode"), "0.3.0", true);
            let answer = run(home.path(), &boot_script("0.2.0", true, false));
            assert_eq!(read_server(&answer).ok().unwrap().environment_id, "0.3.0");
        }

        #[test]
        fn installs_when_only_an_older_one_is_there_unless_it_falls_back() {
            let home = tempfile::tempdir().unwrap();
            fake_rcode(&managed(home.path(), "0.1.0"), "0.1.0", true);
            let answer = run(home.path(), &boot_script("0.2.0", false, false));
            let status = marked(&answer, "RCODE_SSH_STATUS").unwrap();
            assert!(
                status.starts_with("install ") && status.ends_with(" 0.1.0"),
                "{status}"
            );
            let answer = run(home.path(), &boot_script("0.2.0", false, true));
            assert_eq!(read_server(&answer).ok().unwrap().environment_id, "0.1.0");
        }

        #[test]
        fn takes_a_running_server_and_never_stops_one() {
            let home = tempfile::tempdir().unwrap();
            fake_rcode(&home.path().join("bin/rcode"), "0.3.0", true);
            fs::write(home.path().join("running"), "0.1.0").unwrap();
            let answer = run(home.path(), &boot_script("0.2.0", false, false));
            assert_eq!(read_server(&answer).ok().unwrap().environment_id, "0.1.0");

            let old = tempfile::tempdir().unwrap();
            fake_rcode(&old.path().join("bin/rcode"), "0.0.5", false);
            fs::write(old.path().join("running"), "0.0.5").unwrap();
            let answer = run(old.path(), &boot_script("0.2.0", false, false));
            assert!(
                read_server(&answer)
                    .err()
                    .unwrap()
                    .contains("rcode 0.0.5 already runs")
            );
            assert_eq!(
                fs::read_to_string(old.path().join("running")).unwrap(),
                "0.0.5"
            );
        }

        #[test]
        fn installs_a_checked_version_past_a_dead_installer() {
            use sha2::Digest;
            let home = tempfile::tempdir().unwrap();
            let build = tempfile::tempdir().unwrap();
            let folder = inner().split('/').next().unwrap();
            fake_rcode(&build.path().join(inner()), "0.2.0", true);
            let archive = build.path().join("server.tar.gz");
            assert!(
                Command::new("tar")
                    .args(["-czf", archive.to_str().unwrap(), "-C"])
                    .arg(build.path())
                    .arg(folder)
                    .status()
                    .unwrap()
                    .success()
            );
            let sum: String = sha2::Sha256::digest(fs::read(&archive).unwrap())
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect();
            executable(
                &home.path().join("bin/curl"),
                &format!(
                    "#!/bin/sh\nwhile [ \"$#\" -gt 0 ]; do [ \"$1\" = -o ] && out=$2; shift; done\ncp '{}' \"$out\"\n",
                    archive.display()
                ),
            );
            // An installer that died holds the lock with its pid.
            let lock = home.path().join(".local/share/rcode/ssh/install.lock");
            fs::create_dir_all(&lock).unwrap();
            fs::write(lock.join("pid"), "999999\n").unwrap();
            let platform = if cfg!(target_os = "macos") {
                "macos-aarch64"
            } else {
                "linux-x86_64"
            };
            let asset = Asset {
                name: asset_name(platform),
                browser_download_url: format!("{DOWNLOADS}v0.2.0/{}", asset_name(platform)),
                digest: Some(format!("sha256:{sum}")),
                state: "uploaded".into(),
            };
            let output = run(home.path(), &install_script(&asset, platform, "0.2.0"));
            assert_eq!(marked(&output, "RCODE_SSH_INSTALLED"), Some("yes"));
            assert!(managed(home.path(), "0.2.0").is_file());
            assert!(!lock.exists());

            let wrong = Asset {
                digest: Some(format!("sha256:{}", "0".repeat(64))),
                ..asset
            };
            let output = run(home.path(), &install_script(&wrong, platform, "0.3.0"));
            assert_eq!(marked(&output, "RCODE_SSH_INSTALLED"), None);
            assert!(!managed(home.path(), "0.3.0").exists());
        }
    }
}
