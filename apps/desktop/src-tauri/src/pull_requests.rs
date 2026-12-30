//! The pull requests chats lead to, read through each host's own CLI
//! (FR-PR-2). On GitHub one request covers every chat of a folder.
use crate::cli::{environment, process};
use crate::pull_request_view::{self, Found, Link, Repository};
use crate::watches::remote;
use serde::Serialize;
use serde_json::Value;
use std::{
    fmt::Write,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(30);
/// What one request asks for at most.
const MAX_WANTED: usize = 50;
const FIELDS: &str = "number title url state closedAt baseRefName headRefName headRefOid isDraft mergeable viewerDidAuthor isCrossRepository headRepositoryOwner { login }";

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequest {
    /// The branch or link it was asked for with.
    wanted: String,
    number: i64,
    title: String,
    url: String,
    state: &'static str,
    base_ref: Option<String>,
    head_ref: String,
    head_sha: String,
    /// `mergeable`, `conflicting`, or `unknown` while GitHub works it out.
    mergeable: Option<String>,
    /// Whether this account opened it.
    is_mine: bool,
    /// When it was merged or closed.
    closed_at: Option<String>,
}

/// Finds the pull request of each branch, of each link to one, and of each
/// number (`#17`) in the folder's repository, on GitHub, GitLab, Bitbucket
/// Cloud, Origin or Azure DevOps: links on their own host, branches and numbers on the host
/// of the folder's remote. What has none is left out, and a host that fails
/// doesn't lose what the others answered. Only links can be asked for without
/// a folder.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_requests(
    folder: Option<PathBuf>,
    wanted: Vec<String>,
) -> Result<Vec<PullRequest>, String> {
    crate::app::async_runtime::spawn_blocking(move || find(folder.as_deref(), wanted))
        .await
        .map_err(|_| "The pull requests couldn't be read.".to_owned())?
}

fn find(folder: Option<&Path>, wanted: Vec<String>) -> Result<Vec<PullRequest>, String> {
    let mut found = Vec::new();
    let mut failure = None;
    let mut keep = |answer: Result<Vec<PullRequest>, String>| match answer {
        Ok(more) => found.extend(more),
        Err(error) => {
            failure.get_or_insert(error);
        }
    };
    // Links are found without a repository in the folder, and the rest isn't.
    let (links, others): (Vec<_>, Vec<_>) = wanted.into_iter().partition(|value| is_link(value));
    let (github, elsewhere): (Vec<_>, Vec<_>) = links
        .into_iter()
        .filter_map(|value| Some((Link::parse(&value).ok()?, value)))
        .partition(|(link, _)| matches!(link, Link::Github(_)));
    let github: Vec<String> = github.into_iter().map(|(_, value)| value).collect();
    for some in github.chunks(MAX_WANTED) {
        keep(read(None, some));
    }
    let elsewhere: Vec<(String, Link)> = elsewhere
        .into_iter()
        .map(|(link, value)| (value, link))
        .collect();
    for answer in pull_request_view::find_links(&elsewhere) {
        keep(answer.map(|one| one.into_iter().map(from_found).collect()));
    }
    if let Some(folder) = folder.filter(|_| !others.is_empty()) {
        match repository(folder) {
            Some(repository) => keep(
                pull_request_view::find_in(&repository, &others)
                    .map(|more| more.into_iter().map(from_found).collect()),
            ),
            None => {
                for some in others.chunks(MAX_WANTED) {
                    let answer = read(Some(folder), some);
                    let failed = answer.is_err();
                    keep(answer);
                    if failed {
                        break;
                    }
                }
            }
        }
    }
    match failure {
        Some(error) if found.is_empty() => Err(error),
        _ => Ok(found),
    }
}

/// The folder's repository when its remote is on GitLab, Bitbucket Cloud,
/// Origin or Azure DevOps. Any other folder is GitHub's, as `gh` finds it.
fn repository(folder: &Path) -> Option<Repository> {
    if !folder.is_absolute() || !folder.is_dir() {
        return None;
    }
    let (hostname, path) = remote::parse_remote(&remote::read_remote(folder)?)?;
    Repository::from_remote(&hostname, &path)
}

fn from_found(found: Found) -> PullRequest {
    let pr = found.summary;
    PullRequest {
        wanted: found.wanted,
        number: pr.number,
        title: pr.title,
        url: pr.url,
        state: pr.state,
        base_ref: Some(pr.base_ref).filter(|base| !base.is_empty()),
        head_ref: pr.head_ref,
        head_sha: pr.head_sha,
        mergeable: pr.mergeable,
        is_mine: found.is_mine,
        closed_at: pr.closed_at.or(pr.merged_at),
    }
}

fn read(folder: Option<&Path>, wanted: &[String]) -> Result<Vec<PullRequest>, String> {
    if folder.is_some_and(|folder| !folder.is_absolute() || !folder.is_dir()) {
        return Err("The folder doesn't exist anymore.".into());
    }
    let env = environment::get(false);
    let gh = env.resolve("gh").ok_or("GitHub's CLI isn't installed.")?;
    let mut command = env.command(&gh);
    if let Some(folder) = folder {
        command.current_dir(folder);
    }
    command
        .env("GH_PROMPT_DISABLED", "1")
        .args(["api", "graphql"])
        .arg("-f")
        .arg(format!("query={}", query(wanted)));
    if wanted.iter().any(|value| !is_link(value)) {
        command.args(["-F", "owner={owner}", "-F", "name={repo}"]);
    }
    for (index, value) in wanted.iter().enumerate() {
        if let Some(number) = as_number(value) {
            command.arg("-F").arg(format!("v{index}={number}"));
            continue;
        }
        // `-f` takes the value as it is, so a name can't mean anything else.
        command.arg("-f").arg(format!("v{index}={value}"));
    }
    let result = process::run(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )
    .ok_or("GitHub's CLI couldn't start.")?;
    // A link that is gone fails, but the rest is still there.
    parse(&result.text(), wanted).ok_or_else(|| "GitHub couldn't be read.".into())
}

fn is_link(wanted: &str) -> bool {
    wanted.starts_with("https://")
}

/// The number in `#17`.
fn as_number(wanted: &str) -> Option<i32> {
    let number = wanted.strip_prefix('#')?;
    number.parse().ok().filter(|number| *number > 0)
}

fn query(wanted: &[String]) -> String {
    let (mut names, mut branches, mut links) = (String::new(), String::new(), String::new());
    for (index, value) in wanted.iter().enumerate() {
        if is_link(value) {
            let _ = write!(names, ", $v{index}: URI!");
            let _ = write!(
                links,
                " v{index}: resource(url: $v{index}) {{ ... on PullRequest {{ {FIELDS} }} }}"
            );
        } else if as_number(value).is_some() {
            let _ = write!(names, ", $v{index}: Int!");
            let _ = write!(
                branches,
                " v{index}: pullRequest(number: $v{index}) {{ {FIELDS} }}"
            );
        } else {
            let _ = write!(names, ", $v{index}: String!");
            let _ = write!(
                branches,
                " v{index}: pullRequests(headRefName: $v{index}, first: 20, orderBy: {{ field: CREATED_AT, direction: DESC }}) {{ nodes {{ {FIELDS} }} }}"
            );
        }
    }
    let (names, repository) = if branches.is_empty() {
        (names.trim_start_matches(", ").to_owned(), String::new())
    } else {
        (
            format!("$owner: String!, $name: String!{names}"),
            format!(
                " repository(owner: $owner, name: $name) {{ defaultBranchRef {{ name }}{branches} }}"
            ),
        )
    };
    format!("query({names}) {{ viewer {{ login }}{repository}{links} }}")
}

fn parse(json: &str, wanted: &[String]) -> Option<Vec<PullRequest>> {
    let answer: Value = serde_json::from_str(json).ok()?;
    let data = answer.get("data").filter(|data| data.is_object())?;
    let me = &data["viewer"]["login"];
    let repository = &data["repository"];
    let found = wanted.iter().enumerate().filter_map(|(index, value)| {
        let key = format!("v{index}");
        if is_link(value) {
            return describe(value, &data[&key]);
        }
        if as_number(value).is_some() {
            return describe(value, &repository[&key]);
        }
        // Pull requests that go out of the main branch aren't a chat's work.
        if repository["defaultBranchRef"]["name"] == value.as_str() {
            return None;
        }
        // Someone else's fork can have a branch with the same name.
        let mine: Vec<_> = repository[&key]["nodes"]
            .as_array()?
            .iter()
            .filter(|node| {
                node["isCrossRepository"] == false || &node["headRepositoryOwner"]["login"] == me
            })
            .collect();
        let latest = mine
            .iter()
            .find(|node| node["state"] == "OPEN")
            .or(mine.first())?;
        describe(value, latest)
    });
    Some(found.collect())
}

fn describe(wanted: &str, node: &Value) -> Option<PullRequest> {
    let url = node["url"].as_str().filter(|url| is_link(url))?;
    Some(PullRequest {
        wanted: wanted.to_owned(),
        number: node["number"].as_i64()?,
        title: node["title"].as_str()?.to_owned(),
        url: url.to_owned(),
        base_ref: node["baseRefName"].as_str().map(str::to_owned),
        head_ref: node["headRefName"].as_str().unwrap_or_default().to_owned(),
        head_sha: node["headRefOid"].as_str().unwrap_or_default().to_owned(),
        mergeable: node["mergeable"].as_str().map(str::to_lowercase),
        is_mine: node["viewerDidAuthor"] == true,
        closed_at: node["closedAt"].as_str().map(str::to_owned),
        state: match node["state"].as_str()? {
            "MERGED" => "merged",
            "CLOSED" => "closed",
            _ if node["isDraft"] == true => "draft",
            _ => "open",
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn node(number: i64, state: &str, owner: &str) -> Value {
        json!({
            "number": number, "title": "Fix it", "state": state, "isDraft": number == 9,
            "url": format!("https://github.com/me/app/pull/{number}"),
            "isCrossRepository": owner != "org", "headRepositoryOwner": { "login": owner },
        })
    }

    #[test]
    fn picks_the_pull_request_of_each_chat() {
        let link = "https://github.com/me/app/pull/7";
        let wanted = ["feat/a", "main", "patch-1", "none", link, "draft", "#8"].map(str::to_owned);
        let answer = json!({ "data": {
            "viewer": { "login": "me" },
            "repository": {
                "defaultBranchRef": { "name": "main" },
                // An open one wins over a later one that was closed.
                "v0": { "nodes": [node(3, "CLOSED", "org"), node(2, "OPEN", "org")] },
                "v1": { "nodes": [node(4, "MERGED", "org")] },
                "v2": { "nodes": [node(6, "OPEN", "stranger"), node(5, "MERGED", "me")] },
                "v3": { "nodes": [] },
                "v5": { "nodes": [node(9, "OPEN", "org")] },
                "v6": node(8, "OPEN", "stranger"),
            },
            "v4": node(7, "MERGED", "org"),
        }});
        let found = parse(&answer.to_string(), &wanted).unwrap();
        let found: Vec<_> = found
            .iter()
            .map(|pr| (pr.wanted.as_str(), pr.number, pr.state))
            .collect();
        assert_eq!(
            found,
            [
                ("feat/a", 2, "open"),
                ("patch-1", 5, "merged"),
                (link, 7, "merged"),
                ("draft", 9, "draft"),
                ("#8", 8, "open"),
            ]
        );
        assert!(parse("not signed in", &wanted).is_none());
        assert!(parse(r#"{"data":null}"#, &wanted).is_none());
    }

    #[test]
    fn tells_which_ones_have_conflicts() {
        let mut pr = node(2, "OPEN", "org");
        pr["mergeable"] = json!("CONFLICTING");
        pr["viewerDidAuthor"] = json!(true);
        pr["headRefName"] = json!("feat/a");
        pr["headRefOid"] = json!("abc");
        let found = describe("#2", &pr).unwrap();
        assert_eq!(found.mergeable.as_deref(), Some("conflicting"));
        assert!(found.is_mine);
        assert_eq!(
            (found.head_ref.as_str(), found.head_sha.as_str()),
            ("feat/a", "abc")
        );
        // Without an answer, nothing is said about either.
        let bare = describe("#3", &node(3, "OPEN", "org")).unwrap();
        assert!(bare.mergeable.is_none() && !bare.is_mine);
    }

    #[test]
    fn names_never_become_part_of_the_query() {
        let text = query(&[
            "a\") { evil }".into(),
            "https://github.com/a/b/pull/1".into(),
        ]);
        assert!(!text.contains("evil") && !text.contains("github.com"));
        assert!(text.contains("$v0: String!") && text.contains("$v1: URI!"));
        let number = query(&["#17".into()]);
        assert!(number.contains("$v0: Int!") && !number.contains("17"));
        let links = query(&["https://github.com/a/b/pull/1".into()]);
        assert!(links.starts_with("query($v0: URI!)") && !links.contains("repository"));
    }

    #[test]
    #[ignore = "asks GitHub with the account signed in here"]
    fn live_pull_requests() {
        let folder = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let wanted = std::env::var("RCODE_WANTED").unwrap_or("feat/agent-providers".into());
        let wanted: Vec<_> = wanted.split(',').map(str::to_owned).collect();
        println!("{:#?}", read(Some(&folder), &wanted).unwrap());
    }
}
