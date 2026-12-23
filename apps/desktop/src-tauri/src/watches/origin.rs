//! Reads Origin changes (its pull requests) and their checks through the
//! `origin` CLI, which finds the repository from the folder's remote.
use super::remote::Host;
use super::{Check, Note, Snapshot, dedupe, run_cli, text};
use serde_json::Value;
use std::path::Path;

const CHANGE_FIELDS: &str = "number,title,url,status,headSha,reviews,comments,threads";
const CHECK_FIELDS: &str = "name,status,conclusion,detailsUrl";

/// `pr` is a number or a link, and Origin's CLI reads both.
pub fn change(pr: &str, folder: Option<&Path>) -> Result<Snapshot, String> {
    let view = ["pr", "view", pr, "--json", CHANGE_FIELDS].map(str::to_owned);
    let change = read(&view, folder)?;
    let checks = read_checks(&["pr", "checks", pr], folder)?;
    parse_change(&change, &checks)
}

/// Origin keeps checks on changes, so a branch is read through its change.
pub fn checks(reference: &str, folder: &Path) -> Result<Snapshot, String> {
    let view = ["pr", "view", "--branch", reference, "--json", "headSha"].map(str::to_owned);
    let change = read(&view, Some(folder)).map_err(|_| {
        "Origin reads checks through a change, and that branch has none.".to_owned()
    })?;
    let sha = change["headSha"].as_str().unwrap_or_default().to_owned();
    let checks = read_checks(&["pr", "checks", "--branch", reference], Some(folder))?;
    Ok(Snapshot::Checks {
        host: Host::Origin,
        sha,
        checks: parse_checks(&checks),
    })
}

fn read(args: &[String], folder: Option<&Path>) -> Result<Value, String> {
    let output = run_cli("origin", "Origin", folder, args)?;
    serde_json::from_str(&output).map_err(|_| "Origin couldn't be read.".to_owned())
}

/// A change without CI has no checks to read, which isn't a failure.
fn read_checks(args: &[&str], folder: Option<&Path>) -> Result<Value, String> {
    let mut args: Vec<String> = args.iter().map(|arg| (*arg).to_owned()).collect();
    args.extend(["--json".to_owned(), CHECK_FIELDS.to_owned()]);
    let checks = match read(&args, folder) {
        Err(message) if message == "No checks reported." => return Ok(Value::Array(Vec::new())),
        result => result?,
    };
    if !checks.is_array() && !checks["checks"].is_array() {
        return Err("Origin didn't return the check list.".into());
    }
    Ok(checks)
}

fn parse_change(change: &Value, checks: &Value) -> Result<Snapshot, String> {
    let author = |value: &Value| text(&value["author"]["displayName"]).to_owned();
    let number = change["number"]
        .as_i64()
        .ok_or("Origin doesn't know that change.")?;
    let reviews = change["reviews"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|review| {
            let state = if review["dismissal"].is_object() {
                "dismissed"
            } else {
                match review["verdict"].as_str()? {
                    "approve" => "approved",
                    "request_changes" => "changes_requested",
                    "comment" => "commented",
                    _ => return None,
                }
            };
            let at = review["submittedAt"]
                .as_str()
                .or(review["createdAt"].as_str())
                .unwrap_or_default();
            let id = text(&review["id"]).to_owned();
            Some(Note::new(
                id,
                &author(review),
                state.into(),
                at,
                review["updatedAt"].as_str(),
                text(&review["body"]),
            ))
        })
        .collect();
    let note = |comment: &Value| {
        Note::new(
            text(&comment["id"]).to_owned(),
            &author(comment),
            "commented".into(),
            text(&comment["createdAt"]),
            comment["updatedAt"].as_str(),
            text(&comment["body"]),
        )
    };
    let mut comments: Vec<Note> = change["comments"]
        .as_array()
        .into_iter()
        .flatten()
        // A thread's comments come with the thread, which knows the line.
        .filter(|comment| comment["threadId"].as_str().is_none_or(str::is_empty))
        .map(note)
        .collect();
    for thread in change["threads"].as_array().into_iter().flatten() {
        let line = thread["endLine"].as_i64().or(thread["startLine"].as_i64());
        for comment in thread["comments"].as_array().into_iter().flatten() {
            comments.push(note(comment).on(thread["path"].as_str(), line));
        }
    }
    Ok(Snapshot::PullRequest {
        host: Host::Origin,
        number,
        title: text(&change["title"]).to_owned(),
        url: text(&change["url"]).to_owned(),
        state: match text(&change["status"]) {
            "merged" => "merged",
            "closed" => "closed",
            "draft" => "draft",
            _ => "open",
        },
        head: text(&change["headSha"]).to_owned(),
        checks: parse_checks(checks),
        reviews,
        comments,
        review_decision: None,
        mergeable: None,
    })
}

fn parse_checks(checks: &Value) -> Vec<Check> {
    let rows = checks.as_array().or(checks["checks"].as_array());
    let checks = rows
        .into_iter()
        .flatten()
        .filter_map(|check| {
            let status = match check["status"].as_str()? {
                "completed" => match check["conclusion"].as_str().unwrap_or_default() {
                    "success" => "passed",
                    "neutral" | "skipped" => "skipped",
                    "cancelled" | "stale" => "cancelled",
                    _ => "failed",
                },
                "in_progress" => "running",
                _ => "queued",
            };
            Some(Check::new(
                check["name"].as_str()?,
                status,
                check["detailsUrl"].as_str(),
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
    fn reads_a_change_with_reviews_threads_and_checks() {
        let change = json!({
            "number": 4, "title": "Add watches", "url": "https://cursor.com/codebase/me/app/pull/4",
            "status": "open", "headSha": "abc",
            "reviews": [
                { "id": "r1", "author": { "displayName": "Rigo" }, "verdict": "request_changes", "body": "Fix it", "submittedAt": "t1", "dismissal": null },
                { "id": "r2", "author": { "displayName": "Bot" }, "verdict": "unspecified", "body": "" },
            ],
            "comments": [
                { "id": "c1", "author": { "displayName": "Ana" }, "body": "Looks good", "createdAt": "t2", "updatedAt": "t3", "threadId": "" },
                { "id": "c2", "author": { "displayName": "Ana" }, "body": "In a thread", "createdAt": "t2", "threadId": "th1" },
            ],
            "threads": [
                { "path": "src/a.rs", "startLine": 10, "endLine": 12, "comments": [
                    { "id": "c2", "author": { "displayName": "Ana" }, "body": "In a thread", "createdAt": "t2", "updatedAt": "t2" },
                ] },
            ],
        });
        let checks = json!([
            { "name": "build", "status": "completed", "conclusion": "failure", "detailsUrl": "https://ci.example.com/1" },
            { "name": "lint", "status": "in_progress", "conclusion": null },
        ]);
        let Ok(Snapshot::PullRequest {
            state,
            checks,
            reviews,
            comments,
            ..
        }) = parse_change(&change, &checks)
        else {
            panic!("not read");
        };
        assert_eq!(state, "open");
        let checks: Vec<_> = checks
            .iter()
            .map(|check| (check.name.as_str(), check.status))
            .collect();
        assert_eq!(checks, [("build", "failed"), ("lint", "running")]);
        assert_eq!(reviews.len(), 1);
        assert_eq!(reviews[0].state, "changes_requested");
        assert_eq!(comments.len(), 2);
        assert_eq!(comments[0].updated, "t3");
        assert_eq!(
            (comments[1].path.as_deref(), comments[1].line),
            (Some("src/a.rs"), Some(12))
        );
        assert!(parse_change(&json!({}), &Value::Null).is_err());
    }
}
