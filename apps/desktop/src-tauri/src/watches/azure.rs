//! Reads Azure DevOps pull requests and the checks of a commit through `az`
//! and its azure-devops extension. A pull request's policies are its checks,
//! and its votes its reviews, as on the Pull requests page.
use super::remote::{Host, Repository};
use super::{Check, Note, Snapshot, dedupe, text};
use crate::cli::azure::{self as az, Invoke, Repo};
use crate::pull_request_view::Link;
use serde_json::Value;

pub fn pull_request(pr: &str, repository: &Repository) -> Result<Snapshot, String> {
    let (repo, number) = if pr.starts_with("https://") {
        match Link::parse(pr) {
            Ok(Link::Azure(link)) => (link.repo, link.number),
            _ => return Err("That isn't an Azure DevOps pull request link.".into()),
        }
    } else {
        let number = pr.parse().ok().filter(|number| *number > 0);
        (
            locate(repository)?,
            number.ok_or("That isn't a pull request number.")?,
        )
    };
    let organization = repo.organization.clone();
    let request = az::read(&[
        "repos".into(),
        "pr".into(),
        "show".into(),
        "--detect".into(),
        "false".into(),
        "--id".into(),
        number.to_string(),
        format!("--organization={}", az::organization_url(&organization)),
    ])?;
    let (project, id) =
        ids(&request["repository"]).ok_or("Azure DevOps doesn't know that pull request.")?;
    let same = is_repo(&request["repository"], &repo);
    if !same {
        return Err("Azure DevOps doesn't know that pull request.".into());
    }
    let threads = az::invoke(
        &organization,
        &Invoke::git("pullRequestThreads")
            .route("project", project)
            .route("repositoryId", id)
            .route("pullRequestId", number.to_string()),
    )?;
    let policies = az::read(&[
        "repos".into(),
        "pr".into(),
        "policy".into(),
        "list".into(),
        "--detect".into(),
        "false".into(),
        "--id".into(),
        number.to_string(),
        "--top=100".into(),
        format!("--organization={}", az::organization_url(&organization)),
    ])
    // Policies that can't be read leave no checks.
    .unwrap_or_default();
    Ok(parse_pull_request(
        &repo, number, &request, &threads, &policies,
    ))
}

pub fn checks(reference: &str, repository: &Repository) -> Result<Snapshot, String> {
    let repo = locate(repository)?;
    let found = az::read(&[
        "repos".into(),
        "show".into(),
        "--detect".into(),
        "false".into(),
        format!("--repository={}", repo.name),
        format!("--project={}", repo.project),
        format!(
            "--organization={}",
            az::organization_url(&repo.organization)
        ),
    ])?;
    let (project, id) = ids(&found).ok_or("Azure DevOps couldn't be read.")?;
    let sha = if is_sha(reference) {
        reference.to_lowercase()
    } else {
        // The branch's tip. Its name goes as a query value, which
        // `az devops invoke` takes as it is, so it's encoded first.
        let refs = az::invoke(
            &repo.organization,
            &Invoke::git("refs")
                .route("project", project)
                .route("repositoryId", id)
                .query("filter", format!("heads/{}", encode_ref(reference))),
        )?;
        let wanted = format!("refs/heads/{reference}");
        refs["value"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|found| found["name"] == wanted.as_str())
            .and_then(|found| found["objectId"].as_str())
            .filter(|sha| is_sha(sha))
            .map(str::to_lowercase)
            .ok_or("Azure DevOps doesn't know that branch or commit.")?
    };
    let statuses = az::invoke(
        &repo.organization,
        &Invoke::git("statuses")
            .route("project", project)
            .route("repositoryId", id)
            .route("commitId", sha.as_str())
            .query("latestOnly", "true"),
    )?;
    Ok(Snapshot::Checks {
        host: Host::Azure,
        sha,
        checks: read_statuses(&statuses),
    })
}

/// The folder's repository, from its remote.
fn locate(repository: &Repository) -> Result<Repo, String> {
    let hostname = repository.hostname.as_deref().unwrap_or_default();
    let path = repository.path.as_deref().unwrap_or_default();
    Repo::from_remote(hostname, path)
        .ok_or_else(|| "rcode couldn't tell the Azure DevOps repository.".into())
}

/// The project's and repository's ids, as Azure gave them.
fn ids(repository: &Value) -> Option<(&str, &str)> {
    let project = repository["project"]["id"]
        .as_str()
        .filter(|id| az::is_guid(id))?;
    let id = repository["id"].as_str().filter(|id| az::is_guid(id))?;
    Some((project, id))
}

fn is_repo(repository: &Value, repo: &Repo) -> bool {
    let named = Repo {
        organization: repo.organization.clone(),
        project: text(&repository["project"]["name"]).to_owned(),
        name: text(&repository["name"]).to_owned(),
    };
    named.is(repo)
}

fn is_sha(text: &str) -> bool {
    text.len() == 40 && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// A branch name in a query value: only what `az` and Azure take as it is.
fn encode_ref(reference: &str) -> String {
    reference
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'/' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

fn property<'a>(thread: &'a Value, name: &str) -> Option<&'a str> {
    thread["properties"][name]["$value"].as_str()
}

fn parse_pull_request(
    repo: &Repo,
    number: u32,
    request: &Value,
    threads: &Value,
    policies: &Value,
) -> Snapshot {
    let name = |identity: &Value| {
        identity["displayName"]
            .as_str()
            .or(identity["uniqueName"].as_str())
            .unwrap_or_default()
            .to_owned()
    };
    let mut reviews = Vec::new();
    let mut comments = Vec::new();
    for thread in threads["value"].as_array().into_iter().flatten() {
        if thread["isDeleted"] == true {
            continue;
        }
        let id = thread["id"].to_string();
        let written = thread["comments"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|comment| comment["isDeleted"] != true);
        if property(thread, "CodeReviewThreadType") == Some("VoteUpdate") {
            let vote: i64 = property(thread, "CodeReviewVoteResult")
                .and_then(|vote| vote.parse().ok())
                .unwrap_or(0);
            let state = match vote {
                5.. => "approved",
                ..0 => "changes_requested",
                _ => continue,
            };
            if let Some(comment) = written.clone().next() {
                let at = text(&comment["publishedDate"]);
                reviews.push(Note::new(
                    format!("{id}:vote"),
                    &name(&comment["author"]),
                    state.into(),
                    at,
                    None,
                    "",
                ));
            }
            continue;
        }
        let context = &thread["threadContext"];
        let path = context["filePath"]
            .as_str()
            .map(|path| path.trim_start_matches('/'));
        let line = context["rightFileEnd"]["line"]
            .as_i64()
            .or(context["rightFileStart"]["line"].as_i64())
            .or(context["leftFileEnd"]["line"].as_i64());
        for comment in written.filter(|comment| comment["commentType"] != "system") {
            let body = text(&comment["content"]);
            if body.trim().is_empty() {
                continue;
            }
            comments.push(
                Note::new(
                    format!("{id}:{}", comment["id"]),
                    &name(&comment["author"]),
                    "commented".into(),
                    text(&comment["publishedDate"]),
                    comment["lastUpdatedDate"].as_str(),
                    body,
                )
                .on(path, line),
            );
        }
    }
    comments.sort_by(|a, b| a.at.cmp(&b.at));
    let state = match text(&request["status"]) {
        "completed" => "merged",
        "abandoned" => "closed",
        _ if request["isDraft"] == true => "draft",
        _ => "open",
    };
    let mergeable = (request["status"] == "active").then(|| {
        match text(&request["mergeStatus"]).to_lowercase().as_str() {
            "succeeded" => "mergeable",
            "conflicts" | "failure" | "rejectedbypolicy" => "conflicting",
            _ => "unknown",
        }
        .to_owned()
    });
    Snapshot::PullRequest {
        host: Host::Azure,
        number: i64::from(number),
        title: text(&request["title"]).to_owned(),
        url: format!("{}/pullrequest/{number}", repo.web_url()),
        state,
        head: text(&request["lastMergeSourceCommit"]["commitId"]).to_owned(),
        checks: read_policies(policies),
        reviews,
        comments,
        review_decision: None,
        mergeable,
    }
}

/// Build and status policies, as checks.
fn read_policies(policies: &Value) -> Vec<Check> {
    const BUILD: &str = "0609b952-1397-4640-95ec-e00a01b2c241";
    const STATUS: &str = "cbdc66da-9728-4af8-aada-9a5a32e4a226";
    let checks = policies
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|evaluation| {
            let configuration = &evaluation["configuration"];
            let kind = text(&configuration["type"]["id"]).to_lowercase();
            if !matches!(kind.as_str(), BUILD | STATUS) || configuration["isEnabled"] == false {
                return None;
            }
            let settings = &configuration["settings"];
            let name = [
                &settings["displayName"],
                &settings["defaultDisplayName"],
                &evaluation["context"]["buildDefinitionName"],
                &settings["statusName"],
            ]
            .into_iter()
            .find_map(|value| value.as_str().filter(|name| !name.is_empty()))
            .unwrap_or("Policy");
            let status = match text(&evaluation["status"]).to_lowercase().as_str() {
                "approved" => "passed",
                "rejected" | "broken" => "failed",
                "notapplicable" => "skipped",
                "running" => "running",
                _ => "queued",
            };
            Some(Check::new(name, status, None))
        })
        .collect();
    dedupe(checks)
}

/// A commit's statuses, as checks.
fn read_statuses(statuses: &Value) -> Vec<Check> {
    let checks = statuses["value"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|status| {
            let state = match status["state"].as_str()? {
                "succeeded" => "passed",
                "failed" | "error" => "failed",
                "pending" => "running",
                "notApplicable" => "skipped",
                _ => "queued",
            };
            let context = &status["context"];
            let name = [&context["genre"], &context["name"]]
                .into_iter()
                .filter_map(|part| part.as_str().filter(|part| !part.is_empty()))
                .collect::<Vec<_>>()
                .join("/");
            let name = Some(name)
                .filter(|name| !name.is_empty())
                .or_else(|| status["description"].as_str().map(str::to_owned))?;
            Some(Check::new(&name, state, status["targetUrl"].as_str()))
        })
        .collect();
    dedupe(checks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn repo() -> Repo {
        Repo {
            organization: "acme".into(),
            project: "My Platform".into(),
            name: "web".into(),
        }
    }

    #[test]
    fn finds_the_repository_from_the_remote() {
        let repository = |hostname: &str, path: &str| Repository {
            host: Host::Azure,
            hostname: Some(hostname.into()),
            path: Some(path.into()),
        };
        assert_eq!(
            locate(&repository("dev.azure.com", "acme/My%20Platform/_git/web")).unwrap(),
            repo()
        );
        assert_eq!(
            locate(&repository(
                "ssh.dev.azure.com",
                "v3/acme/My%20Platform/web"
            ))
            .unwrap(),
            repo()
        );
        assert!(locate(&repository("dev.azure.com", "acme/web")).is_err());
        assert_eq!(encode_ref("feat/a b+c"), "feat/a%20b%2Bc");
    }

    #[test]
    fn reads_a_pull_request_with_votes_threads_and_policies() {
        let request = json!({
            "pullRequestId": 7, "title": "Add watches", "status": "active", "isDraft": false,
            "mergeStatus": "conflicts", "lastMergeSourceCommit": { "commitId": "abc123" },
        });
        let threads = json!({ "value": [
            { "id": 1, "properties": {
                "CodeReviewThreadType": { "$value": "VoteUpdate" },
                "CodeReviewVoteResult": { "$value": "-5" } },
              "comments": [{ "id": 1, "commentType": "system", "author": { "displayName": "Ana" }, "publishedDate": "t1" }] },
            { "id": 2, "threadContext": { "filePath": "/src/a.rs", "rightFileStart": { "line": 12 } },
              "comments": [
                { "id": 1, "content": "Off by one", "author": { "displayName": "bot" }, "publishedDate": "t3", "lastUpdatedDate": "t4" },
                { "id": 2, "content": "gone", "isDeleted": true } ] },
            { "id": 3, "comments": [{ "id": 1, "commentType": "system", "content": "pushed" }] },
        ]});
        let policies = json!([
            { "status": "running", "context": { "buildDefinitionName": "web-ci" },
              "configuration": { "isEnabled": true, "type": { "id": "0609B952-1397-4640-95EC-E00A01B2C241" }, "settings": {} } },
            { "status": "approved", "configuration": { "type": { "id": "fa4e907d-c16b-4a4c-9dfa-4906e5d171dd" } } },
        ]);
        let Snapshot::PullRequest {
            url,
            state,
            mergeable,
            checks,
            reviews,
            comments,
            head,
            ..
        } = parse_pull_request(&repo(), 7, &request, &threads, &policies)
        else {
            panic!("not read");
        };
        assert_eq!(
            url,
            "https://dev.azure.com/acme/My%20Platform/_git/web/pullrequest/7"
        );
        assert_eq!(
            (state, head.as_str(), mergeable.as_deref()),
            ("open", "abc123", Some("conflicting"))
        );
        assert_eq!(checks, vec![Check::new("web-ci", "running", None)]);
        assert_eq!(
            (reviews.len(), reviews[0].state.as_str()),
            (1, "changes_requested")
        );
        assert_eq!(comments.len(), 1);
        assert_eq!(
            (
                comments[0].path.as_deref(),
                comments[0].line,
                comments[0].updated.as_str()
            ),
            (Some("src/a.rs"), Some(12), "t4")
        );
    }

    #[test]
    fn reads_commit_statuses() {
        let statuses = json!({ "value": [
            { "state": "succeeded", "context": { "genre": "ci", "name": "build" }, "targetUrl": "https://ci.example.com/1" },
            { "state": "pending", "context": { "name": "lint" } },
        ]});
        assert_eq!(
            read_statuses(&statuses),
            vec![
                Check::new("ci/build", "passed", Some("https://ci.example.com/1")),
                Check::new("lint", "running", None)
            ]
        );
    }
}
