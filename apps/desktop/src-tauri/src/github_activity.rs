//! The signed-in GitHub account's year of contributions and its latest pull
//! requests, for Home. One read-only request through GitHub's own CLI
//! (FR-PR-2), which keeps its credentials to itself.
use crate::cli::{environment, process};
use serde::Serialize;
use serde_json::Value;
use std::{sync::atomic::AtomicBool, time::Duration};

const TIMEOUT: Duration = Duration::from_secs(30);
/// How many of the latest pull requests Home lists.
const PULL_REQUESTS: usize = 6;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubActivity {
    login: String,
    total: i64,
    /// Every day of the past year, oldest first, in weeks that start on Sunday.
    days: Vec<ContributionDay>,
    pull_requests: Vec<AuthoredPullRequest>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContributionDay {
    /// `YYYY-MM-DD`, in the account's time zone.
    date: String,
    count: i64,
    /// GitHub's own quartile: 0 for none, up to 4.
    level: u8,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthoredPullRequest {
    number: i64,
    title: String,
    url: String,
    state: &'static str,
    repository: String,
    /// `mergeable`, `conflicting`, or `unknown` while GitHub works it out.
    mergeable: Option<String>,
    created_at: String,
}

/// Reads the account's contributions and its latest pull requests.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn github_activity() -> Result<GithubActivity, String> {
    crate::app::async_runtime::spawn_blocking(read)
        .await
        .map_err(|_| "GitHub didn't answer.".to_owned())?
}

fn read() -> Result<GithubActivity, String> {
    let env = environment::get(false);
    let gh = env.resolve("gh").ok_or("GitHub's CLI isn't installed.")?;
    let mut command = env.command(&gh);
    command
        .env("GH_PROMPT_DISABLED", "1")
        .args(["api", "graphql", "-f"])
        .arg(format!("query={}", query()));
    if let Some(home) = std::env::var_os("HOME") {
        command.current_dir(home);
    }
    let result = process::run(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or("GitHub's CLI couldn't start.")?;
    if result.success()
        && let Some(activity) = parse(&result.text())
    {
        return Ok(activity);
    }
    Err(failure(result.status.is_none(), &result.combined()))
}

/**
 * Says why the read failed. Only a missing or expired login asks to sign in,
 * so a network error, a rate limit or a timeout doesn't send a signed-in
 * person to Settings.
 */
fn failure(timed_out: bool, output: &str) -> String {
    if timed_out {
        return "GitHub took too long to answer.".into();
    }
    let output = output.to_lowercase();
    let signed_out = [
        "gh auth login",
        "not logged in",
        "http 401",
        "bad credentials",
    ]
    .iter()
    .any(|sign| output.contains(sign));
    if signed_out {
        "Sign in to GitHub in Settings → Accounts.".into()
    } else {
        "Couldn't read GitHub. Try again in a moment.".into()
    }
}

fn query() -> String {
    format!(
        "query {{ viewer {{ login \
         contributionsCollection {{ contributionCalendar {{ totalContributions \
         weeks {{ contributionDays {{ date contributionCount contributionLevel }} }} }} }} \
         pullRequests(first: {PULL_REQUESTS}, orderBy: {{ field: CREATED_AT, direction: DESC }}) \
         {{ nodes {{ number title url state isDraft mergeable createdAt repository {{ nameWithOwner }} }} }} }} }}"
    )
}

fn parse(json: &str) -> Option<GithubActivity> {
    let answer: Value = serde_json::from_str(json).ok()?;
    let viewer = answer
        .get("data")?
        .get("viewer")
        .filter(|v| v.is_object())?;
    let calendar = &viewer["contributionsCollection"]["contributionCalendar"];
    let days = calendar["weeks"]
        .as_array()?
        .iter()
        .filter_map(|week| week["contributionDays"].as_array())
        .flatten()
        .filter_map(|day| {
            Some(ContributionDay {
                date: day["date"].as_str()?.to_owned(),
                count: day["contributionCount"].as_i64()?,
                level: match day["contributionLevel"].as_str()? {
                    "FIRST_QUARTILE" => 1,
                    "SECOND_QUARTILE" => 2,
                    "THIRD_QUARTILE" => 3,
                    "FOURTH_QUARTILE" => 4,
                    _ => 0,
                },
            })
        })
        .collect();
    let pull_requests = viewer["pullRequests"]["nodes"]
        .as_array()?
        .iter()
        .filter_map(describe)
        .collect();
    Some(GithubActivity {
        login: viewer["login"].as_str()?.to_owned(),
        total: calendar["totalContributions"].as_i64().unwrap_or(0),
        days,
        pull_requests,
    })
}

fn describe(node: &Value) -> Option<AuthoredPullRequest> {
    let url = node["url"]
        .as_str()
        .filter(|url| url.starts_with("https://"))?;
    Some(AuthoredPullRequest {
        number: node["number"].as_i64()?,
        title: node["title"].as_str()?.to_owned(),
        url: url.to_owned(),
        state: match node["state"].as_str()? {
            "MERGED" => "merged",
            "CLOSED" => "closed",
            _ if node["isDraft"] == true => "draft",
            _ => "open",
        },
        repository: node["repository"]["nameWithOwner"].as_str()?.to_owned(),
        mergeable: node["mergeable"].as_str().map(str::to_lowercase),
        created_at: node["createdAt"].as_str()?.to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn asks_to_sign_in_only_when_signed_out() {
        let signed_out = "To get started with GitHub CLI, please run:  gh auth login";
        assert!(failure(false, signed_out).starts_with("Sign in"));
        assert!(failure(false, "HTTP 401: Bad credentials").starts_with("Sign in"));
        assert!(failure(false, "HTTP 403: API rate limit exceeded").starts_with("Couldn't"));
        assert!(
            failure(false, "dial tcp: lookup api.github.com: no such host").starts_with("Couldn't")
        );
        assert!(failure(true, "").contains("too long"));
    }

    #[test]
    fn reads_the_calendar_and_pull_requests() {
        let answer = json!({ "data": { "viewer": {
            "login": "me",
            "contributionsCollection": { "contributionCalendar": {
                "totalContributions": 7,
                "weeks": [
                    { "contributionDays": [
                        { "date": "2026-12-20", "contributionCount": 0, "contributionLevel": "NONE" },
                        { "date": "2026-12-21", "contributionCount": 7, "contributionLevel": "FOURTH_QUARTILE" },
                    ]},
                ],
            }},
            "pullRequests": { "nodes": [
                { "number": 3, "title": "Home", "url": "https://github.com/me/app/pull/3",
                  "state": "OPEN", "isDraft": true, "mergeable": "CONFLICTING", "createdAt": "2026-12-21T10:00:00Z",
                  "repository": { "nameWithOwner": "me/app" } },
                { "number": 2, "title": "Bad link", "url": "javascript:alert(1)",
                  "state": "OPEN", "isDraft": false, "createdAt": "2026-12-20T10:00:00Z",
                  "repository": { "nameWithOwner": "me/app" } },
            ]},
        }}});
        let activity = parse(&answer.to_string()).unwrap();
        assert_eq!(activity.login, "me");
        assert_eq!(activity.total, 7);
        assert_eq!(
            activity
                .days
                .iter()
                .map(|d| (d.count, d.level))
                .collect::<Vec<_>>(),
            [(0, 0), (7, 4)]
        );
        assert_eq!(activity.pull_requests.len(), 1);
        assert_eq!(activity.pull_requests[0].state, "draft");
        assert_eq!(
            activity.pull_requests[0].mergeable.as_deref(),
            Some("conflicting")
        );
        assert!(parse("not signed in").is_none());
        assert!(parse(r#"{"data":null}"#).is_none());
    }

    #[test]
    #[ignore = "asks GitHub with the account signed in here"]
    fn live_github_activity() {
        let activity = read().unwrap();
        println!(
            "{} contributions, {:#?}",
            activity.total, activity.pull_requests
        );
    }
}
