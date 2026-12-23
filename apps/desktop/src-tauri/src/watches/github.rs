//! Reads GitHub pull requests and checks through `gh`, in one GraphQL call
//! each, so reviews, comments and the comments on lines of the diff all come
//! with their ids and when they were last edited.
use super::remote::{Host, Repository};
use super::{Check, Note, Snapshot, dedupe, run_cli, text};
use serde_json::Value;
use std::path::Path;

const CHECK_FIELDS: &str = "contexts(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { __typename ... on CheckRun { name status conclusion detailsUrl } ... on StatusContext { context state targetUrl } } }";

const REVIEW_FIELDS: &str = "id author { login } state body submittedAt lastEditedAt";
const THREAD_FIELDS: &str = "id path line originalLine";
const PAGE_BACK: &str = "pageInfo { hasPreviousPage startCursor }";
const COMMENT_FIELDS: &str = "id author { login } body createdAt lastEditedAt";

fn pull_request_query() -> String {
    format!(
        "query($owner: String!, $name: String!, $number: Int!, $cursor: String) {{ repository(owner: $owner, name: $name) {{ pullRequest(number: $number) {{ id number title url state isDraft headRefOid reviewDecision mergeable \
         commits(last: 1) {{ nodes {{ commit {{ statusCheckRollup {{ {CHECK_FIELDS} }} }} }} }} \
         reviews(last: 50) {{ {PAGE_BACK} nodes {{ {REVIEW_FIELDS} }} }} \
         comments(last: 100) {{ {PAGE_BACK} nodes {{ {COMMENT_FIELDS} }} }} \
         reviewThreads(last: 100) {{ {PAGE_BACK} nodes {{ {THREAD_FIELDS} comments(last: 20) {{ {PAGE_BACK} nodes {{ {COMMENT_FIELDS} }} }} }} }} }} }} }}"
    )
}

fn checks_query() -> String {
    format!(
        "query($owner: String!, $name: String!, $ref: String!, $cursor: String) {{ repository(owner: $owner, name: $name) {{ object(expression: $ref) {{ ... on Commit {{ oid statusCheckRollup {{ {CHECK_FIELDS} }} }} }} }} }}"
    )
}

pub fn pull_request(
    pr: &str,
    repository: &Repository,
    folder: Option<&Path>,
) -> Result<Snapshot, String> {
    let mut args = vec!["api".to_owned(), "graphql".to_owned()];
    let number = if pr.starts_with("https://") {
        // A link names its own repository, which may not be the folder's.
        let (owner, name, number) =
            parse_link(repository).ok_or("That isn't a GitHub pull request link.")?;
        if let Some(hostname) = &repository.hostname {
            args.extend(["--hostname".to_owned(), hostname.clone()]);
        }
        args.extend([
            "-f".into(),
            format!("owner={owner}"),
            "-f".into(),
            format!("name={name}"),
        ]);
        number
    } else {
        if folder.is_none() {
            return Err(
                "A pull request number is read from the chat's folder, and it has none.".into(),
            );
        }
        // gh fills these in from the folder's repository.
        args.extend([
            "-F".into(),
            "owner={owner}".into(),
            "-F".into(),
            "name={repo}".into(),
        ]);
        pr.to_owned()
    };
    let repository_args = args.len();
    args.extend([
        "-F".into(),
        format!("number={number}"),
        "-f".into(),
        format!("query={}", pull_request_query()),
    ]);
    let json = run_cli("gh", "GitHub", folder, &args)?;
    let mut answer = read_answer(&json)?;
    let pr = &mut answer["data"]["repository"]["pullRequest"];
    if pr.is_null() {
        return Err("GitHub doesn't know that pull request.".into());
    }
    let mut node_args = vec!["api".into(), "graphql".into()];
    if let Some(hostname) = &repository.hostname {
        node_args.extend(["--hostname".into(), hostname.clone()]);
    }
    read_older_notes(pr, &node_args, folder)?;
    let initial = &pr["commits"]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"];
    let mut snapshot = read_pull_request(pr)?;
    if let Snapshot::PullRequest { checks, head, .. } = &mut snapshot {
        // Bind subsequent pages to the commit we just read, even if the PR is pushed.
        args.truncate(repository_args);
        *checks = complete_checks(initial, args, head, folder)?;
    }
    Ok(snapshot)
}

/// Keeps older reviews and comments observable when a bot edits one in place.
fn read_older_notes(pr: &mut Value, args: &[String], folder: Option<&Path>) -> Result<(), String> {
    let id = text(&pr["id"]).to_owned();
    for (name, fields) in [
        ("reviews", REVIEW_FIELDS.to_owned()),
        ("comments", COMMENT_FIELDS.to_owned()),
        (
            "reviewThreads",
            format!(
                "{THREAD_FIELDS} comments(last: 20) {{ {PAGE_BACK} nodes {{ {COMMENT_FIELDS} }} }}"
            ),
        ),
    ] {
        read_older_pages(
            &mut pr[name],
            &id,
            "PullRequest",
            name,
            &fields,
            args,
            folder,
        )?;
    }
    if let Some(threads) = pr["reviewThreads"]["nodes"].as_array_mut() {
        for thread in threads {
            let id = text(&thread["id"]).to_owned();
            read_older_pages(
                &mut thread["comments"],
                &id,
                "PullRequestReviewThread",
                "comments",
                COMMENT_FIELDS,
                args,
                folder,
            )?;
        }
    }
    Ok(())
}

fn read_older_pages(
    connection: &mut Value,
    node: &str,
    node_type: &str,
    name: &str,
    fields: &str,
    args: &[String],
    folder: Option<&Path>,
) -> Result<(), String> {
    if connection["pageInfo"]["hasPreviousPage"] != true {
        return Ok(());
    }
    let query = format!(
        "query($id: ID!, $cursor: String!) {{ node(id: $id) {{ ... on {node_type} {{ {name}(last: 100, before: $cursor) {{ {PAGE_BACK} nodes {{ {fields} }} }} }} }} }}"
    );
    let mut args = args.to_vec();
    args.extend([
        "-f".into(),
        format!("id={node}"),
        "-f".into(),
        format!("query={query}"),
    ]);
    let mut current = connection["pageInfo"].clone();
    let mut older = Vec::new();
    while current["hasPreviousPage"] == true {
        let cursor = current["startCursor"]
            .as_str()
            .ok_or("GitHub omitted a review cursor.")?;
        let mut page_args = args.clone();
        page_args.extend(["-f".into(), format!("cursor={cursor}")]);
        let answer = read_answer(&run_cli("gh", "GitHub", folder, &page_args)?)?;
        let page = &answer["data"]["node"][name];
        let rows = page["nodes"]
            .as_array()
            .ok_or("GitHub omitted a review page.")?;
        if page["pageInfo"]["startCursor"] == cursor {
            return Err("GitHub returned the same review page twice.".into());
        }
        older.push(rows.clone());
        current = page["pageInfo"].clone();
    }
    let recent = connection["nodes"]
        .as_array_mut()
        .ok_or("GitHub omitted the first review page.")?;
    let mut all: Vec<_> = older.into_iter().rev().flatten().collect();
    all.append(recent);
    *recent = all;
    Ok(())
}

/// The owner, name and number in `https://host/owner/name/pull/17`.
fn parse_link(repository: &Repository) -> Option<(String, String, String)> {
    let parts: Vec<&str> = repository.path.as_deref()?.split('/').collect();
    let [owner, name, "pull", number, ..] = parts[..] else {
        return None;
    };
    let is_name = |part: &str| {
        !part.is_empty()
            && !part.starts_with('-')
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte))
    };
    let is_number =
        !number.is_empty() && number.len() < 10 && number.bytes().all(|byte| byte.is_ascii_digit());
    (is_name(owner) && is_name(name) && is_number)
        .then(|| (owner.into(), name.into(), number.into()))
}

fn read_answer(json: &str) -> Result<Value, String> {
    let answer: Value = serde_json::from_str(json).map_err(|_| "GitHub couldn't be read.")?;
    if let Some(message) = answer["errors"][0]["message"].as_str() {
        return Err(message.to_owned());
    }
    Ok(answer)
}

#[cfg(test)]
fn parse_pull_request(json: &str) -> Result<Snapshot, String> {
    let answer = read_answer(json)?;
    read_pull_request(&answer["data"]["repository"]["pullRequest"])
}

fn read_pull_request(pr: &Value) -> Result<Snapshot, String> {
    if pr.is_null() {
        return Err("GitHub doesn't know that pull request.".into());
    }
    let note = |node: &Value, state: String, at: &str| {
        Note::new(
            text(&node["id"]).to_owned(),
            text(&node["author"]["login"]),
            state,
            at,
            node["lastEditedAt"].as_str(),
            text(&node["body"]),
        )
    };
    let nodes = |value: &Value| value["nodes"].as_array().cloned().unwrap_or_default();
    let reviews = nodes(&pr["reviews"])
        .iter()
        // A pending review is a draft only its author sees.
        .filter(|review| {
            review["state"] != "PENDING"
                && !(review["state"] == "COMMENTED" && text(&review["body"]).trim().is_empty())
        })
        .map(|review| {
            let state = text(&review["state"]).to_lowercase();
            note(review, state, text(&review["submittedAt"]))
        })
        .collect();
    let mut comments: Vec<Note> = nodes(&pr["comments"])
        .iter()
        .map(|comment| note(comment, "commented".into(), text(&comment["createdAt"])))
        .collect();
    for thread in nodes(&pr["reviewThreads"]) {
        let line = thread["line"].as_i64().or(thread["originalLine"].as_i64());
        for comment in nodes(&thread["comments"]) {
            let found = note(&comment, "commented".into(), text(&comment["createdAt"]));
            comments.push(found.on(thread["path"].as_str(), line));
        }
    }
    let optional = |value: &Value| {
        value
            .as_str()
            .filter(|text| !text.is_empty())
            .map(str::to_lowercase)
    };
    Ok(Snapshot::PullRequest {
        host: Host::Github,
        number: pr["number"].as_i64().ok_or("GitHub couldn't be read.")?,
        title: text(&pr["title"]).to_owned(),
        url: text(&pr["url"]).to_owned(),
        state: match text(&pr["state"]) {
            "MERGED" => "merged",
            "CLOSED" => "closed",
            _ if pr["isDraft"] == true => "draft",
            _ => "open",
        },
        head: text(&pr["headRefOid"]).to_owned(),
        checks: read_check_nodes(
            &pr["commits"]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"]["nodes"],
        ),
        reviews,
        comments,
        review_decision: optional(&pr["reviewDecision"]),
        mergeable: optional(&pr["mergeable"]),
    })
}

pub fn checks(reference: &str, folder: &Path) -> Result<Snapshot, String> {
    let repository = vec![
        "api".to_owned(),
        "graphql".into(),
        "-F".into(),
        "owner={owner}".into(),
        "-F".into(),
        "name={repo}".into(),
    ];
    let args = checks_args(repository.clone(), reference);
    let json = run_cli("gh", "GitHub", Some(folder), &args)?;
    let answer = read_answer(&json)?;
    let initial = &answer["data"]["repository"]["object"]["statusCheckRollup"]["contexts"];
    let mut snapshot = parse_checks(&json)?;
    if let Snapshot::Checks { sha, checks, .. } = &mut snapshot {
        *checks = complete_checks(initial, repository, sha, Some(folder))?;
    }
    Ok(snapshot)
}

fn checks_args(mut repository: Vec<String>, reference: &str) -> Vec<String> {
    repository.extend([
        "-f".into(),
        format!("query={}", checks_query()),
        "-f".into(),
        format!("ref={reference}"),
    ]);
    repository
}

fn complete_checks(
    initial: &Value,
    repository: Vec<String>,
    sha: &str,
    folder: Option<&Path>,
) -> Result<Vec<Check>, String> {
    let mut nodes = initial["nodes"].as_array().cloned().unwrap_or_default();
    let mut page_info = initial["pageInfo"].clone();
    let args = checks_args(repository, sha);
    while page_info["hasNextPage"] == true {
        let cursor = page_info["endCursor"]
            .as_str()
            .ok_or("GitHub omitted a check cursor.")?;
        let mut page_args = args.clone();
        page_args.extend(["-f".into(), format!("cursor={cursor}")]);
        let answer = read_answer(&run_cli("gh", "GitHub", folder, &page_args)?)?;
        let page = &answer["data"]["repository"]["object"]["statusCheckRollup"]["contexts"];
        let more = page["nodes"]
            .as_array()
            .ok_or("GitHub omitted a check page.")?;
        if page["pageInfo"]["endCursor"] == cursor {
            return Err("GitHub returned the same check page twice.".into());
        }
        nodes.extend(more.iter().cloned());
        page_info = page["pageInfo"].clone();
    }
    Ok(read_check_nodes(&Value::Array(nodes)))
}

fn parse_checks(json: &str) -> Result<Snapshot, String> {
    let answer = read_answer(json)?;
    let commit = &answer["data"]["repository"]["object"];
    let sha = commit["oid"]
        .as_str()
        .ok_or("GitHub doesn't know that branch or commit.")?;
    Ok(Snapshot::Checks {
        host: Host::Github,
        sha: sha.to_owned(),
        checks: read_check_nodes(&commit["statusCheckRollup"]["contexts"]["nodes"]),
    })
}

/// Reads GitHub's check runs and commit statuses as one kind of check.
fn read_check_nodes(nodes: &Value) -> Vec<Check> {
    let checks = nodes
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|node| {
            let upper = |key: &str| node[key].as_str().unwrap_or_default().to_uppercase();
            if let Some(name) = node["name"].as_str() {
                let status = match upper("status").as_str() {
                    "COMPLETED" => match upper("conclusion").as_str() {
                        "SUCCESS" => "passed",
                        "NEUTRAL" | "SKIPPED" => "skipped",
                        "CANCELLED" | "STALE" => "cancelled",
                        _ => "failed",
                    },
                    "IN_PROGRESS" => "running",
                    _ => "queued",
                };
                return Some(Check::new(name, status, node["detailsUrl"].as_str()));
            }
            let status = match upper("state").as_str() {
                "SUCCESS" => "passed",
                "PENDING" | "EXPECTED" => "running",
                _ => "failed",
            };
            Some(Check::new(
                node["context"].as_str()?,
                status,
                node["targetUrl"].as_str(),
            ))
        })
        .collect();
    dedupe(checks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_a_pull_request_with_its_checks_reviews_and_threads() {
        let answer = json!({ "data": { "repository": { "pullRequest": {
            "number": 17, "title": "Add watches", "url": "https://github.com/me/app/pull/17",
            "state": "OPEN", "isDraft": false, "headRefOid": "abc",
            "reviewDecision": "CHANGES_REQUESTED", "mergeable": "MERGEABLE",
            "commits": { "nodes": [{ "commit": { "statusCheckRollup": { "contexts": { "nodes": [
                { "__typename": "CheckRun", "name": "build", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/run/1" },
                { "__typename": "CheckRun", "name": "lint", "status": "IN_PROGRESS", "conclusion": "", "detailsUrl": "javascript:alert(1)" },
                { "__typename": "StatusContext", "context": "cubic", "state": "SUCCESS", "targetUrl": null },
                { "__typename": "CheckRun", "name": "build", "status": "QUEUED", "conclusion": null },
            ] } } } }] },
            "reviews": { "nodes": [
                { "id": "R1", "author": { "login": "coderabbitai" }, "state": "CHANGES_REQUESTED", "submittedAt": "2026-12-22T10:00:00Z", "lastEditedAt": null, "body": "Fix it" },
                { "id": "R2", "author": { "login": "me" }, "state": "PENDING", "submittedAt": null, "body": "" },
            ] },
            "comments": { "nodes": [
                { "id": "C1", "author": { "login": "greptile-apps" }, "createdAt": "2026-12-22T11:00:00Z", "lastEditedAt": "2026-12-22T12:00:00Z", "body": "x".repeat(2100) },
            ] },
            "reviewThreads": { "nodes": [
                { "path": "src/a.rs", "line": null, "originalLine": 12, "comments": { "nodes": [
                    { "id": "T1", "author": { "login": "copilot" }, "createdAt": "2026-12-22T10:00:00Z", "body": "Off by one" },
                ] } },
            ] },
        } } } });
        let Ok(Snapshot::PullRequest {
            state,
            checks,
            reviews,
            comments,
            review_decision,
            ..
        }) = parse_pull_request(&answer.to_string())
        else {
            panic!("not read");
        };
        assert_eq!(state, "open");
        let checks: Vec<_> = checks
            .iter()
            .map(|check| (check.name.as_str(), check.status))
            .collect();
        assert_eq!(
            checks,
            [
                ("lint", "running"),
                ("cubic", "passed"),
                ("build", "queued")
            ]
        );
        assert_eq!(reviews.len(), 1);
        assert_eq!(reviews[0].state, "changes_requested");
        assert_eq!(comments[0].updated, "2026-12-22T12:00:00Z");
        assert_eq!(comments[0].body.chars().count(), super::super::MAX_BODY + 1);
        assert_eq!(
            (comments[1].path.as_deref(), comments[1].line),
            (Some("src/a.rs"), Some(12))
        );
        assert_eq!(comments[1].updated, comments[1].at);
        assert_eq!(review_decision.as_deref(), Some("changes_requested"));
        assert!(parse_pull_request("not json").is_err());
        let missing = json!({ "errors": [{ "message": "Could not resolve to a PullRequest" }] });
        assert_eq!(
            parse_pull_request(&missing.to_string()).unwrap_err(),
            "Could not resolve to a PullRequest"
        );
    }

    #[test]
    fn reads_the_checks_of_a_commit() {
        let answer = json!({ "data": { "repository": { "object": {
            "oid": "def", "statusCheckRollup": { "contexts": { "nodes": [
                { "__typename": "CheckRun", "name": "ci", "status": "COMPLETED", "conclusion": "SUCCESS" },
            ] } },
        } } } });
        let snapshot = parse_checks(&answer.to_string()).unwrap();
        assert_eq!(
            snapshot,
            Snapshot::Checks {
                host: Host::Github,
                sha: "def".into(),
                checks: vec![Check::new("ci", "passed", None)],
            }
        );
        let missing = json!({ "data": { "repository": { "object": null } } });
        assert!(parse_checks(&missing.to_string()).is_err());
    }

    #[test]
    fn reads_a_link_only_when_it_names_a_pull_request() {
        let repository = |path: &str| Repository {
            host: Host::Github,
            hostname: Some("github.com".into()),
            path: Some(path.into()),
        };
        assert_eq!(
            parse_link(&repository("me/app/pull/17/files")),
            Some(("me".into(), "app".into(), "17".into()))
        );
        assert!(parse_link(&repository("me/app/issues/17")).is_none());
        assert!(parse_link(&repository("-x/app/pull/17")).is_none());
        assert!(parse_link(&repository("me/app/pull/1x")).is_none());
    }
}
