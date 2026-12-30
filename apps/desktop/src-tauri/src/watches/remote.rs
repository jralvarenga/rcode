//! Finds which host a pull request lives on, from its link or from the
//! folder's git remote, and the repository's path there.
use crate::cli::{environment, process};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::atomic::AtomicBool, time::Duration};

const GIT_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Host {
    Github,
    Gitlab,
    Bitbucket,
    Origin,
    Forgejo,
    BitbucketDataCenter,
    Azure,
}

/// Where a repository is: its host, the host's name and the repository's path
/// there, such as `group/sub/app`. The last two are missing when neither the
/// link nor the folder says.
#[derive(Debug, PartialEq)]
pub struct Repository {
    pub host: Host,
    pub hostname: Option<String>,
    pub path: Option<String>,
}

/// A number, or an https link to a pull request, merge request or change.
pub fn is_pull_request(pr: &str) -> bool {
    let is_number = !pr.is_empty() && pr.len() < 10 && pr.bytes().all(|byte| byte.is_ascii_digit());
    let is_link = pr.starts_with("https://")
        && pr.len() < 500
        && [
            "/pull/",
            "/pulls/",
            "/merge_requests/",
            "/pull-requests/",
            "/pullrequest/",
        ]
        .iter()
        .any(|part| pr.contains(part))
        && !pr.contains(char::is_whitespace);
    is_number || is_link
}

/// The host is what the agent named, then what the link says, then the
/// folder's remote, and GitHub when nothing says.
pub fn locate(host: Option<Host>, pr: Option<&str>, folder: Option<&Path>) -> Repository {
    use crate::pull_request_view::self_hosted;
    if let Some(repo) = pr
        .filter(|pr| pr.starts_with("https://"))
        .and_then(self_hosted::read_link)
        .map(|link| link.repo)
        .or_else(|| {
            if pr.is_some_and(|pr| pr.starts_with("https://")) {
                return None;
            }
            let (hostname, path) = parse_remote(&read_remote(folder?)?)?;
            self_hosted::remote(&hostname, &path)
        })
    {
        return Repository {
            host: host.unwrap_or_else(|| repo.host().into()),
            hostname: Some(repo.base.clone()),
            path: Some(repo.name()),
        };
    }
    let link = pr
        .filter(|pr| pr.starts_with("https://"))
        .and_then(parse_link);
    let remote = || {
        folder
            .and_then(read_remote)
            .as_deref()
            .and_then(parse_remote)
    };
    let (hostname, path) = match link {
        Some((hostname, path)) => (Some(hostname), Some(path)),
        None => remote().unzip(),
    };
    let guessed = hostname
        .as_deref()
        .map(|name| guess(name, path.as_deref().unwrap_or_default()));
    Repository {
        host: host.or(guessed).unwrap_or(Host::Github),
        hostname,
        path,
    }
}

/// The host a repository's hostname and path most likely belong to.
pub(crate) fn guess(hostname: &str, path: &str) -> Host {
    let hostname = hostname.to_lowercase();
    if path.contains("/-/merge_requests/") || hostname.contains("gitlab") {
        Host::Gitlab
    } else if crate::cli::azure::is_azure_hostname(&hostname) {
        Host::Azure
    } else if hostname == "bitbucket.org" {
        Host::Bitbucket
    } else if hostname == "cursor.com" || hostname.ends_with(".cursor.com") {
        Host::Origin
    } else {
        // github.com, and any other name is most likely GitHub Enterprise.
        Host::Github
    }
}

/// The host's name and the path of an https link, without its leading slash.
fn parse_link(link: &str) -> Option<(String, String)> {
    let rest = link.strip_prefix("https://")?;
    let (authority, path) = rest.split_once('/')?;
    let hostname = authority.rsplit('@').next()?;
    if hostname.is_empty() {
        return None;
    }
    let path = path.split(['?', '#']).next().unwrap_or_default();
    Some((
        hostname.to_lowercase(),
        path.trim_end_matches('/').to_owned(),
    ))
}

/// Reads `git@host:group/app.git`, `ssh://git@host:22/group/app` and
/// `https://user@host/group/app.git` as the host's name and `group/app`.
pub fn parse_remote(url: &str) -> Option<(String, String)> {
    let url = url.trim();
    let (hostname, path) = match url.split_once("://") {
        Some((scheme, rest)) => {
            let (authority, path) = rest.split_once('/')?;
            let host = authority.rsplit('@').next()?;
            let hostname = if scheme == "https" || scheme == "http" {
                host
            } else {
                host.split(':').next()?
            };
            (hostname, path)
        }
        // The scp form has no scheme, and a colon before any slash.
        None => {
            let (authority, path) = url.split_once(':')?;
            if authority.contains('/') {
                return None;
            }
            (authority.rsplit('@').next()?, path)
        }
    };
    let path = path.trim_matches('/').trim_end_matches(".git");
    if hostname.is_empty() || path.is_empty() {
        return None;
    }
    Some((hostname.to_lowercase(), path.to_owned()))
}

/// The folder's `origin` remote, or its first one.
pub fn read_remote(folder: &Path) -> Option<String> {
    let url = git(folder, &["remote", "get-url", "origin"]).or_else(|| {
        let names = git(folder, &["remote"])?;
        let first = names.lines().next()?.trim().to_owned();
        git(folder, &["remote", "get-url", &first])
    })?;
    Some(url.trim().to_owned()).filter(|url| !url.is_empty())
}

fn git(folder: &Path, args: &[&str]) -> Option<String> {
    let env = environment::get(false);
    let mut command = env.command(&env.resolve("git")?);
    command.current_dir(folder).args(args);
    let result = process::run(
        command,
        GIT_TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )?;
    result.success().then(|| result.text())
}

impl From<crate::pull_request_view::Host> for Host {
    fn from(host: crate::pull_request_view::Host) -> Self {
        use crate::pull_request_view::Host as View;
        match host {
            View::Github => Self::Github,
            View::Gitlab => Self::Gitlab,
            View::Bitbucket => Self::Bitbucket,
            View::Origin => Self::Origin,
            View::Azure => Self::Azure,
            View::Forgejo => Self::Forgejo,
            View::BitbucketDataCenter => Self::BitbucketDataCenter,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_every_kind_of_remote() {
        let read = |url| parse_remote(url).unwrap();
        assert_eq!(
            read("git@github.com:me/app.git"),
            ("github.com".into(), "me/app".into())
        );
        assert_eq!(
            read("ssh://git@gitlab.example.com:2222/group/sub/app.git"),
            ("gitlab.example.com".into(), "group/sub/app".into())
        );
        assert_eq!(
            read("https://rigo@bitbucket.org/team/app.git"),
            ("bitbucket.org".into(), "team/app".into())
        );
        assert_eq!(
            read("https://origin.cursor.com/me/app"),
            ("origin.cursor.com".into(), "me/app".into())
        );
        assert!(parse_remote("/local/path").is_none());
        assert!(parse_remote("").is_none());
    }

    #[test]
    fn tells_the_host_from_a_link() {
        let host = |link| locate(None, Some(link), None).host;
        assert_eq!(host("https://github.com/me/app/pull/17"), Host::Github);
        assert_eq!(
            host("https://gitlab.com/group/app/-/merge_requests/3"),
            Host::Gitlab
        );
        assert_eq!(
            host("https://code.acme.dev/group/app/-/merge_requests/3"),
            Host::Gitlab
        );
        assert_eq!(
            host("https://bitbucket.org/team/app/pull-requests/9"),
            Host::Bitbucket
        );
        assert_eq!(
            host("https://cursor.com/codebase/me/app/pull/4"),
            Host::Origin
        );
        assert_eq!(host("https://git.acme.dev/me/app/pull/17"), Host::Github);
        // What the agent names wins.
        assert_eq!(
            locate(Some(Host::Gitlab), Some("17"), None).host,
            Host::Gitlab
        );
        assert_eq!(locate(None, Some("17"), None).host, Host::Github);
    }

    #[test]
    fn only_numbers_and_links_name_a_pull_request() {
        for good in [
            "17",
            "https://github.com/me/app/pull/17",
            "https://gitlab.com/g/app/-/merge_requests/3",
            "https://bitbucket.org/t/app/pull-requests/9",
        ] {
            assert!(is_pull_request(good), "{good}");
        }
        for bad in [
            "",
            "--web",
            "17 --web",
            "https://github.com/me/app",
            "12345678901",
            "http://x/pull/1",
        ] {
            assert!(!is_pull_request(bad), "{bad}");
        }
    }
}
