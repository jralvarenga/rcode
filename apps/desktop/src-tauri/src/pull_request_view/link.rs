//! Pull request links of every host, read strictly: links come from agents'
//! replies, so anything unusual is refused rather than guessed at.
use super::{Host, github};
use crate::cli::azure::{self, Repo};

/// `https://<hostname>/<group>[/<sub>…]/<name>/-/merge_requests/<n>`.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct GitlabLink {
    pub(crate) hostname: String,
    /// `group/sub/name`.
    pub(crate) project: String,
    pub(crate) number: u32,
}

/// `https://bitbucket.org/<workspace>/<name>/pull-requests/<n>`.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct BitbucketLink {
    pub(crate) workspace: String,
    pub(crate) name: String,
    pub(crate) number: u32,
}

/// `https://cursor.com/codebase/<org>/<name>/pull/<n>`.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct OriginLink {
    pub(crate) org: String,
    pub(crate) name: String,
    pub(crate) number: u32,
}

/// `https://dev.azure.com/<org>/<project>/_git/<name>/pullrequest/<n>`, or
/// the same on `<org>.visualstudio.com`, read as dev.azure.com's. Names are
/// kept decoded, and encoded again in `url`.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct AzureLink {
    pub(crate) repo: Repo,
    pub(crate) number: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Link {
    Github(github::Link),
    Gitlab(GitlabLink),
    Bitbucket(BitbucketLink),
    Origin(OriginLink),
    SelfHosted(super::self_hosted::Pull),
    Azure(AzureLink),
}

/// The most groups a GitLab project path is read with.
const MAX_DEPTH: usize = 20;

impl Link {
    pub(crate) fn parse(url: &str) -> Result<Self, String> {
        Self::read(url).ok_or_else(|| "That isn't a pull request link rcode can open.".to_owned())
    }

    fn read(url: &str) -> Option<Self> {
        let rest = url.strip_prefix("https://")?;
        if url.len() > 2000 || rest.contains(char::is_whitespace) {
            return None;
        }
        if let Some(link) = super::self_hosted::read_link(url) {
            return Some(Self::SelfHosted(link));
        }
        let rest = rest.split(['?', '#']).next()?;
        let (authority, path) = rest.split_once('/')?;
        // No user, password or port: a link that needs them isn't one a host
        // writes, and `user@` is how a link pretends to be another host.
        if !is_hostname(authority) {
            return None;
        }
        let parts: Vec<&str> = path.split('/').collect();
        match authority {
            "github.com" => github::Link::parse(url).map(Self::Github),
            "bitbucket.org" => match parts[..] {
                [workspace, name, "pull-requests", number, ..]
                    if is_name(workspace) && is_name(name) =>
                {
                    Some(Self::Bitbucket(BitbucketLink {
                        workspace: workspace.into(),
                        name: name.into(),
                        number: parse_number(number)?,
                    }))
                }
                _ => None,
            },
            "cursor.com" | "origin.cursor.com" => {
                let parts = if authority == "cursor.com" {
                    parts.strip_prefix(&["codebase"])?
                } else {
                    &parts[..]
                };
                match parts {
                    [org, name, "pull", number, ..] if is_name(org) && is_name(name) => {
                        Some(Self::Origin(OriginLink {
                            org: (*org).into(),
                            name: (*name).into(),
                            number: parse_number(number)?,
                        }))
                    }
                    _ => None,
                }
            }
            hostname if azure::is_azure_hostname(hostname) => {
                let (repo, rest) = Repo::read(hostname, &parts)?;
                match rest {
                    ["pullrequest", number, ..] => Some(Self::Azure(AzureLink {
                        repo,
                        number: parse_number(number)?,
                    })),
                    _ => None,
                }
            }
            hostname => {
                let at = parts.iter().position(|part| *part == "-")?;
                let (project, rest) = parts.split_at(at);
                let ["-", "merge_requests", number, ..] = rest else {
                    return None;
                };
                if project.len() < 2
                    || project.len() > MAX_DEPTH
                    || !project.iter().all(|part| is_name(part))
                {
                    return None;
                }
                Some(Self::Gitlab(GitlabLink {
                    hostname: hostname.into(),
                    project: project.join("/"),
                    number: parse_number(number)?,
                }))
            }
        }
    }

    pub(crate) fn host(&self) -> Host {
        match self {
            Self::Github(_) => Host::Github,
            Self::Gitlab(_) => Host::Gitlab,
            Self::Bitbucket(_) => Host::Bitbucket,
            Self::Origin(_) => Host::Origin,
            Self::SelfHosted(link) => link.repo.host(),
            Self::Azure(_) => Host::Azure,
        }
    }

    /// The link in its one written form.
    #[cfg(test)]
    pub(crate) fn url(&self) -> String {
        match self {
            Self::Github(link) => link.url(),
            Self::Gitlab(link) => link.url(),
            Self::Bitbucket(link) => link.url(),
            Self::Origin(link) => link.url(),
            Self::SelfHosted(link) => link.url(),
            Self::Azure(link) => link.url(),
        }
    }
}

impl GitlabLink {
    pub(crate) fn url(&self) -> String {
        format!(
            "https://{}/{}/-/merge_requests/{}",
            self.hostname, self.project, self.number
        )
    }
}

impl BitbucketLink {
    pub(crate) fn url(&self) -> String {
        format!(
            "https://bitbucket.org/{}/{}/pull-requests/{}",
            self.workspace, self.name, self.number
        )
    }
}

impl AzureLink {
    pub(crate) fn url(&self) -> String {
        format!("{}/pullrequest/{}", self.repo.web_url(), self.number)
    }
}

impl OriginLink {
    pub(crate) fn url(&self) -> String {
        format!(
            "https://cursor.com/codebase/{}/{}/pull/{}",
            self.org, self.name, self.number
        )
    }
}

/// A lowercase DNS name with at least one dot, and nothing else.
pub(crate) fn is_hostname(text: &str) -> bool {
    text.len() <= 253
        && text.contains('.')
        && !text.starts_with(['-', '.'])
        && !text.ends_with(['-', '.'])
        && !text.contains("..")
        && text
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"-.".contains(&byte))
}

/// One part of a repository's path: no `..`, no encoding, no leading dash.
pub(crate) fn is_name(part: &str) -> bool {
    !part.is_empty()
        && part.len() <= 100
        && !part.starts_with(['-', '.'])
        && part
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte))
}

pub(super) fn parse_number(text: &str) -> Option<u32> {
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok().filter(|number| *number > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(link: &str) -> Option<String> {
        Link::read(link).map(|link| link.url())
    }

    #[test]
    fn reads_and_normalizes_every_host() {
        assert_eq!(
            url("https://github.com/me/app/pull/17/files?w=1").as_deref(),
            Some("https://github.com/me/app/pull/17")
        );
        assert_eq!(
            url("https://gitlab.com/group/sub/deeper/app/-/merge_requests/3/diffs?view=x#note_1")
                .as_deref(),
            Some("https://gitlab.com/group/sub/deeper/app/-/merge_requests/3")
        );
        assert_eq!(
            url("https://code.acme.dev/team/app/-/merge_requests/9").as_deref(),
            Some("https://code.acme.dev/team/app/-/merge_requests/9")
        );
        assert_eq!(
            url("https://bitbucket.org/team/app/pull-requests/9/overview").as_deref(),
            Some("https://bitbucket.org/team/app/pull-requests/9")
        );
        assert_eq!(
            url("https://cursor.com/codebase/acme/rocket/pull/17#c").as_deref(),
            Some("https://cursor.com/codebase/acme/rocket/pull/17")
        );
        assert_eq!(
            url("https://origin.cursor.com/acme/rocket/pull/17").as_deref(),
            Some("https://cursor.com/codebase/acme/rocket/pull/17")
        );
        assert_eq!(
            url("https://dev.azure.com/acme/Web%20Apps/_git/front%20end/pullrequest/12?_a=files")
                .as_deref(),
            Some("https://dev.azure.com/acme/Web%20Apps/_git/front%20end/pullrequest/12")
        );
        assert_eq!(
            url("https://acme.visualstudio.com/DefaultCollection/Core/_git/api/pullrequest/7")
                .as_deref(),
            Some("https://dev.azure.com/acme/Core/_git/api/pullrequest/7")
        );
        assert_eq!(
            url("https://dev.azure.com/acme/_git/api/pullrequest/3").as_deref(),
            Some("https://dev.azure.com/acme/api/_git/api/pullrequest/3")
        );
        let Some(Link::Azure(link)) =
            Link::read("https://dev.azure.com/acme/R%26D/_git/app/pullrequest/5")
        else {
            panic!("not read");
        };
        assert_eq!((link.repo.project.as_str(), link.number), ("R&D", 5));
        let Some(Link::Gitlab(link)) = Link::read("https://gitlab.com/a/b/c/-/merge_requests/4")
        else {
            panic!("not read");
        };
        assert_eq!((link.project.as_str(), link.number), ("a/b/c", 4));
    }

    #[test]
    fn refuses_hostile_and_odd_links() {
        for bad in [
            "http://gitlab.com/g/app/-/merge_requests/1",
            "https://user@gitlab.com/g/app/-/merge_requests/1",
            "https://user:pw@bitbucket.org/t/app/pull-requests/1",
            "https://github.com@evil.dev/g/app/-/merge_requests/1",
            "https://gitlab.com:8443/g/app/-/merge_requests/1",
            "https://GITLAB.com/g/app/-/merge_requests/1",
            "https://gitlab.com/g/../app/-/merge_requests/1",
            "https://gitlab.com/g/./app/-/merge_requests/1",
            "https://gitlab.com/g/a%2Fb/-/merge_requests/1",
            "https://gitlab.com/g//app/-/merge_requests/1",
            "https://gitlab.com/app/-/merge_requests/1",
            "https://gitlab.com/g/-app/-/merge_requests/1",
            "https://gitlab.com/g/app/-/merge_requests/0",
            "https://gitlab.com/g/app/-/merge_requests/+1",
            "https://gitlab.com/g/app/-/merge_requests/1x",
            "https://gitlab.com/g/app/-/issues/1",
            "https://gitlab.com/g/app/merge_requests/1",
            "https://localhost/g/app/-/merge_requests/1",
            "https://10.0.0.1./g/app/-/merge_requests/1",
            "https://gitlab.com/g/app/-/merge_requests/1 --hostname evil",
            "https://bitbucket.org/t/app/pull-requests/99999999999",
            "https://bitbucket.org/t/app/pull/1",
            "https://cursor.com/acme/rocket/pull/1",
            "https://cursor.com/codebase/acme/pull/1",
            "https://origin.cursor.com/acme/rocket/pulls/1",
            "https://evil.cursor.com/acme/rocket/pull/1",
            "https://github.com/me/app/issues/1",
            "https://dev.azure.com/acme/Core/_git/api/pullrequests/1",
            "https://dev.azure.com/acme/Core/_git/api/pullrequest/0",
            "https://dev.azure.com/acme/Core/api/pullrequest/1",
            "https://dev.azure.com/acme/Core/_git/%40file/pullrequest/1",
            "https://dev.azure.com/acme/Core/_git/a%2Fb/pullrequest/1",
            "https://dev.azure.com/acme/Core/_git/a%0Ab/pullrequest/1",
            "https://dev.azure.com/ac.me/Core/_git/api/pullrequest/1",
            "https://user@dev.azure.com/acme/Core/_git/api/pullrequest/1",
            "https://dev.azure.com:444/acme/Core/_git/api/pullrequest/1",
            "http://dev.azure.com/acme/Core/_git/api/pullrequest/1",
            "https://dev.azure.com/acme/Core/_git/api/pullrequest/1 --org x",
            "https://evil.com/acme/Core/_git/api/pullrequest/1",
            "",
        ] {
            assert!(Link::read(bad).is_none(), "{bad}");
        }
        let deep = format!(
            "https://gitlab.com/{}app/-/merge_requests/1",
            "g/".repeat(25)
        );
        assert!(Link::read(&deep).is_none());
        assert!(
            Link::parse("nope")
                .unwrap_err()
                .contains("isn't a pull request link")
        );
    }
}
