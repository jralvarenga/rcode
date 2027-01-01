//! Reads an issue's link. Links come from the page, from chats and from
//! agents, so only the shapes the trackers use are accepted, and only the
//! parts read here ever reach a request.
use super::Tracker;

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Link {
    pub(super) tracker: Tracker,
    pub(super) host: String,
    /// The repository, Linear's workspace, or the ClickUp workspace a custom
    /// id belongs to. Empty where the key says it all.
    pub(super) place: String,
    pub(super) key: String,
}

impl Link {
    pub(super) fn parse(url: &str) -> Result<Self, String> {
        parse(url).ok_or_else(|| {
            "That isn't a link to an issue of GitHub, GitLab, Linear, Jira, ClickUp or Azure DevOps."
                .into()
        })
    }

    /// What tells it from every other issue.
    pub(super) fn id(&self) -> String {
        format!("{}/{}/{}", self.host, self.place, self.key)
    }

    /// The repository's owner and name, on GitHub.
    pub(super) fn owner_and_name(&self) -> (&str, &str) {
        self.place.split_once('/').unwrap_or_default()
    }
}

fn parse(url: &str) -> Option<Link> {
    let rest = url.trim().strip_prefix("https://")?;
    let path = rest.split(['?', '#']).next()?;
    let mut segments = path.split('/').filter(|part| !part.is_empty());
    let host = segments.next()?.to_ascii_lowercase();
    let segments: Vec<&str> = segments.collect();
    // Azure's projects can have spaces, so its links are read on their own.
    if crate::cli::azure::is_azure_hostname(&host) {
        return azure(&host, &segments);
    }
    if !is_hostname(&host) || !segments.iter().all(|part| is_name(part)) {
        return None;
    }
    let link = |tracker, host: &str, place: &str, key: &str| Link {
        tracker,
        host: host.to_owned(),
        place: place.to_owned(),
        key: key.to_owned(),
    };
    match (host.as_str(), segments.as_slice()) {
        ("github.com" | "www.github.com", [owner, name, "issues", key, ..]) if is_number(key) => {
            Some(link(
                Tracker::Github,
                "github.com",
                &format!("{owner}/{name}"),
                key,
            ))
        }
        ("github.com" | "www.github.com", _) => None,
        ("linear.app", [workspace, "issue", key, ..]) if is_key(key) => Some(link(
            Tracker::Linear,
            &host,
            workspace,
            &key.to_ascii_uppercase(),
        )),
        ("linear.app", _) => None,
        ("app.clickup.com", ["t", team, key]) if is_number(team) && is_key(key) => Some(link(
            Tracker::Clickup,
            &host,
            team,
            &key.to_ascii_uppercase(),
        )),
        ("app.clickup.com", ["t", key]) => {
            is_task(key).then(|| link(Tracker::Clickup, &host, "", key))
        }
        ("app.clickup.com", [team, "t", key]) if is_number(team) => {
            is_task(key).then(|| link(Tracker::Clickup, &host, "", key))
        }
        ("app.clickup.com", _) => None,
        (jira, ["browse", key, ..]) if jira.ends_with(".atlassian.net") && is_key(key) => {
            Some(link(Tracker::Jira, jira, "", &key.to_ascii_uppercase()))
        }
        (gitlab, segments) => {
            // Any other host can be a GitLab instance: only the ones glab is
            // signed in to are ever asked.
            let dash = segments.iter().position(|part| *part == "-")?;
            match &segments[dash + 1..] {
                ["issues" | "work_items", key, ..] if dash >= 2 && is_number(key) => Some(link(
                    Tracker::Gitlab,
                    gitlab,
                    &segments[..dash].join("/"),
                    key,
                )),
                _ => None,
            }
        }
    }
}

/// `dev.azure.com/{org}/{project}/_workitems/edit/{id}`, or the older
/// `{org}.visualstudio.com/{project}/_workitems/edit/{id}`, as T3 Code reads
/// them. The place is the organization and the project, decoded.
fn azure(host: &str, segments: &[&str]) -> Option<Link> {
    use crate::cli::azure as az;
    let (organization, rest) = match segments {
        [organization, rest @ ..] if host == "dev.azure.com" => ((*organization).to_owned(), rest),
        _ => {
            let organization = host.strip_suffix(".visualstudio.com")?;
            // The organization can be named again, or as its collection.
            let rest = match segments {
                [first, rest @ ..]
                    if matches!(rest, [_, "_workitems", ..])
                        && (first.eq_ignore_ascii_case(organization)
                            || first.eq_ignore_ascii_case("DefaultCollection")) =>
                {
                    rest
                }
                _ => segments,
            };
            (organization.to_owned(), rest)
        }
    };
    let [project, "_workitems", "edit", key, ..] = rest else {
        return None;
    };
    let project = az::decode(project)?;
    let ok = az::is_organization(&organization)
        && az::is_name(&project)
        && !project.starts_with('_')
        && is_number(key)
        && key.len() <= 10;
    ok.then(|| Link {
        tracker: Tracker::Azure,
        host: "dev.azure.com".into(),
        place: format!("{organization}/{project}"),
        key: (*key).to_owned(),
    })
}

/// A repository's path, as it goes into a search or an address.
pub(crate) fn is_path(path: &str) -> bool {
    path.contains('/') && path.split('/').all(is_name)
}

/// The link of a pull request or merge request, and nothing else.
pub(super) fn is_pull_request(url: &str) -> bool {
    url.starts_with("https://")
        && !url.contains(char::is_whitespace)
        && [
            "/pull/",
            "/merge_requests/",
            "/pull-requests/",
            "/pullrequest/",
        ]
        .iter()
        .any(|part| url.contains(part))
}

fn is_name(part: &str) -> bool {
    !part.is_empty()
        && !part.bytes().all(|byte| byte == b'.')
        && part
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
}

fn is_number(part: &str) -> bool {
    !part.starts_with('0') && part.len() <= 18 && part.bytes().all(|byte| byte.is_ascii_digit())
}

/// `ENG-12`, on Linear, Jira and in ClickUp's custom ids.
pub(super) fn is_key(part: &str) -> bool {
    part.rsplit_once('-').is_some_and(|(prefix, number)| {
        prefix.starts_with(|first: char| first.is_ascii_alphabetic())
            && prefix
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
            && !number.is_empty()
            && is_number(number)
    })
}

fn is_task(part: &str) -> bool {
    part.len() >= 3 && part.len() <= 24 && part.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

pub(super) fn is_hostname(name: &str) -> bool {
    name.contains('.')
        && name.split('.').all(|part| {
            !part.is_empty()
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(url: &str) -> Option<(Tracker, String, String)> {
        Link::parse(url)
            .ok()
            .map(|link| (link.tracker, link.place, link.key))
    }

    #[test]
    fn reads_every_trackers_links() {
        let cases = [
            (
                "https://github.com/me/app/issues/12#issuecomment-1",
                Tracker::Github,
                "me/app",
                "12",
            ),
            (
                "https://gitlab.com/a/b/c/-/issues/3",
                Tracker::Gitlab,
                "a/b/c",
                "3",
            ),
            (
                "https://git.example.com/a/b/-/work_items/3",
                Tracker::Gitlab,
                "a/b",
                "3",
            ),
            (
                "https://linear.app/acme/issue/eng-9/some-title",
                Tracker::Linear,
                "acme",
                "ENG-9",
            ),
            (
                "https://acme.atlassian.net/browse/OPS-4?focused=1",
                Tracker::Jira,
                "",
                "OPS-4",
            ),
            (
                "https://app.clickup.com/t/86abc1x",
                Tracker::Clickup,
                "",
                "86abc1x",
            ),
            (
                "https://app.clickup.com/9001/t/86abc1x",
                Tracker::Clickup,
                "",
                "86abc1x",
            ),
            (
                "https://app.clickup.com/t/9001/web-12",
                Tracker::Clickup,
                "9001",
                "WEB-12",
            ),
        ];
        for (url, tracker, place, key) in cases {
            assert_eq!(
                read(url),
                Some((tracker, place.into(), key.into())),
                "{url}"
            );
        }
    }

    #[test]
    fn refuses_everything_else() {
        for url in [
            "http://github.com/me/app/issues/12",
            "https://github.com/me/app/pull/12",
            "https://github.com/me/app/issues/new",
            "https://github.com/me/../issues/12",
            "https://user:pass@acme.atlassian.net/browse/OPS-4",
            "https://acme.atlassian.net.evil.com/browse/OPS-4",
            "https://linear.app/acme/project/x",
            "https://app.clickup.com/t/a b",
            "https://gitlab.com/a/-/issues/1",
            "https://acme.atlassian.net/browse/OPS-4%22",
            "https://dev.azure.com/acme/My%20Platform/_workitems/edit/0",
            "https://dev.azure.com/acme/%40etc/_workitems/edit/3",
            "https://dev.azure.com/ac.me/web/_workitems/edit/3",
            "https://dev.azure.com/acme/web/_workitems/3",
            "https://dev.azure.com/acme/a%2Fb/_workitems/edit/3",
            "https://evil.com/acme/web/_workitems/edit/3",
        ] {
            assert_eq!(read(url), None, "{url}");
        }
    }

    #[test]
    fn reads_azure_work_items() {
        for (url, place) in [
            (
                "https://dev.azure.com/acme/My%20Platform/_workitems/edit/77",
                "acme/My Platform",
            ),
            (
                "https://acme.visualstudio.com/My%20Platform/_workitems/edit/77/",
                "acme/My Platform",
            ),
            (
                "https://acme.visualstudio.com/DefaultCollection/web/_workitems/edit/77",
                "acme/web",
            ),
            (
                "https://dev.azure.com/acme/R%26D/_workitems/edit/77?fullScreen=true",
                "acme/R&D",
            ),
        ] {
            let link = Link::parse(url).unwrap();
            assert_eq!(
                (
                    link.tracker,
                    link.host.as_str(),
                    link.place.as_str(),
                    link.key.as_str()
                ),
                (Tracker::Azure, "dev.azure.com", place, "77"),
                "{url}"
            );
        }
    }
}
