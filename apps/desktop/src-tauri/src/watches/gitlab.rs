//! Reads GitLab merge requests and pipelines through `glab api`, on
//! gitlab.com or any self-managed instance glab is signed in to.
use super::remote::{Host, Repository};
use super::{Check, Note, Snapshot, dedupe, encode, run_cli, text};
use serde_json::Value;
use std::path::Path;

/// Where the API calls go: the project, and the instance when a link names
/// one. `:id` is the folder's project, filled in by glab.
struct Project {
    id: String,
    hostname: Option<String>,
}

pub fn merge_request(
    pr: &str,
    repository: &Repository,
    folder: Option<&Path>,
) -> Result<Snapshot, String> {
    let (project, number) = if pr.starts_with("https://") {
        let path = repository.path.as_deref().unwrap_or_default();
        let (project, number) = path
            .split_once("/-/merge_requests/")
            .ok_or("That isn't a GitLab merge request link.")?;
        let number = number.split('/').next().unwrap_or_default();
        if project.is_empty() || !is_number(number) {
            return Err("That isn't a GitLab merge request link.".into());
        }
        let project = Project {
            id: encode(project),
            hostname: repository.hostname.clone(),
        };
        (project, number.to_owned())
    } else {
        if folder.is_none() {
            return Err(
                "A merge request number is read from the chat's folder, and it has none.".into(),
            );
        }
        let project = Project {
            id: ":id".into(),
            hostname: None,
        };
        (project, pr.to_owned())
    };
    let base = format!("projects/{}/merge_requests/{number}", project.id);
    let request = read(&project, folder, &base)?;
    let notes = read(
        &project,
        folder,
        &format!("{base}/notes?per_page=100&sort=desc&order_by=updated_at"),
    )?;
    let sha = request["sha"].as_str().unwrap_or_default();
    let statuses = if is_sha(sha) {
        read_check_pages(&project, folder, sha)?
    } else {
        Value::Null
    };
    parse_merge_request(&request, &notes, &statuses)
}

pub fn checks(reference: &str, folder: &Path) -> Result<Snapshot, String> {
    let project = Project {
        id: ":id".into(),
        hostname: None,
    };
    let commit = read(
        &project,
        Some(folder),
        &format!("projects/:id/repository/commits/{}", encode(reference)),
    )?;
    let sha = commit["id"]
        .as_str()
        .filter(|sha| is_sha(sha))
        .ok_or("GitLab doesn't know that branch or commit.")?;
    let statuses = read_check_pages(&project, Some(folder), sha)?;
    Ok(Snapshot::Checks {
        host: Host::Gitlab,
        sha: sha.to_owned(),
        checks: read_statuses(&statuses),
    })
}

fn read_check_pages(project: &Project, folder: Option<&Path>, sha: &str) -> Result<Value, String> {
    let mut rows = Vec::new();
    for page in 1.. {
        let mut fetched = read(
            project,
            folder,
            &format!(
                "projects/{}/repository/commits/{sha}/statuses?per_page=100&page={page}",
                project.id
            ),
        )?;
        let batch = fetched
            .as_array_mut()
            .ok_or("GitLab didn't return commit statuses.")?;
        let has_more = batch.len() == 100;
        rows.append(batch);
        if !has_more {
            break;
        }
    }
    Ok(Value::Array(rows))
}

fn read(project: &Project, folder: Option<&Path>, endpoint: &str) -> Result<Value, String> {
    let mut args = vec!["api".to_owned(), endpoint.to_owned()];
    if let Some(hostname) = &project.hostname {
        args.extend(["--hostname".to_owned(), hostname.clone()]);
    }
    let output = run_cli("glab", "GitLab", folder, &args)?;
    serde_json::from_str(&output).map_err(|_| "GitLab couldn't be read.".to_owned())
}

fn parse_merge_request(
    request: &Value,
    notes: &Value,
    statuses: &Value,
) -> Result<Snapshot, String> {
    let number = request["iid"]
        .as_i64()
        .ok_or("GitLab doesn't know that merge request.")?;
    let mut reviews = Vec::new();
    let mut comments = Vec::new();
    for note in notes.as_array().into_iter().flatten() {
        let id = note["id"].to_string();
        let author = text(&note["author"]["username"]);
        let at = text(&note["created_at"]);
        let body = text(&note["body"]);
        if note["system"] == true {
            // Approvals and requests for changes are only system notes.
            let state = match body.trim() {
                "approved this merge request" => "approved",
                "requested changes" => "changes_requested",
                "unapproved this merge request" => "dismissed",
                _ => continue,
            };
            reviews.push(Note::new(id, author, state.into(), at, None, ""));
            continue;
        }
        let found = Note::new(
            id,
            author,
            "commented".into(),
            at,
            note["updated_at"].as_str(),
            body,
        );
        let position = &note["position"];
        comments.push(if note["type"] == "DiffNote" {
            let path = position["new_path"]
                .as_str()
                .or(position["old_path"].as_str());
            let line = position["new_line"]
                .as_i64()
                .or(position["old_line"].as_i64());
            found.on(path, line)
        } else {
            found
        });
    }
    // They came newest first.
    reviews.reverse();
    comments.reverse();
    Ok(Snapshot::PullRequest {
        host: Host::Gitlab,
        number,
        title: text(&request["title"]).to_owned(),
        url: text(&request["web_url"]).to_owned(),
        state: match text(&request["state"]) {
            "merged" => "merged",
            "closed" | "locked" => "closed",
            _ if request["draft"] == true || request["work_in_progress"] == true => "draft",
            _ => "open",
        },
        head: text(&request["sha"]).to_owned(),
        checks: read_statuses(statuses),
        reviews,
        comments,
        review_decision: None,
        mergeable: request["detailed_merge_status"].as_str().map(str::to_owned),
    })
}

/// GitLab's commit statuses: its own pipeline jobs and any external CI.
fn read_statuses(statuses: &Value) -> Vec<Check> {
    let mut statuses: Vec<&Value> = statuses.as_array().into_iter().flatten().collect();
    // Oldest first, so a retried job's latest run is the one kept.
    statuses.sort_by_key(|status| status["id"].as_i64().unwrap_or_default());
    let checks = statuses
        .into_iter()
        .filter_map(|status| {
            let state = match status["status"].as_str()? {
                "success" => "passed",
                "running" => "running",
                // A job allowed to fail doesn't fail the pipeline.
                "failed" if status["allow_failure"] == true => "skipped",
                "failed" => "failed",
                "canceled" | "canceling" => "cancelled",
                // A manual job waits for someone and may never run.
                "skipped" | "manual" => "skipped",
                _ => "queued",
            };
            Some(Check::new(
                status["name"].as_str()?,
                state,
                status["target_url"].as_str(),
            ))
        })
        .collect();
    dedupe(checks)
}

fn is_number(text: &str) -> bool {
    !text.is_empty() && text.len() < 10 && text.bytes().all(|byte| byte.is_ascii_digit())
}

fn is_sha(text: &str) -> bool {
    (7..=64).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_a_merge_request_with_approvals_threads_and_jobs() {
        let request = json!({
            "iid": 3, "title": "Add watches", "web_url": "https://gitlab.com/g/app/-/merge_requests/3",
            "state": "opened", "draft": true, "sha": "abcdef1", "detailed_merge_status": "ci_still_running",
        });
        let notes = json!([
            { "id": 9, "system": false, "type": "DiffNote", "author": { "username": "coderabbit" }, "body": "Off by one",
              "created_at": "t3", "updated_at": "t4", "position": { "new_path": "src/a.rs", "new_line": 12 } },
            { "id": 8, "system": true, "author": { "username": "rigo" }, "body": "approved this merge request", "created_at": "t2" },
            { "id": 7, "system": true, "author": { "username": "rigo" }, "body": "added 1 commit", "created_at": "t1" },
            { "id": 6, "system": false, "type": null, "author": { "username": "duo" }, "body": "Summary", "created_at": "t0", "updated_at": "t0" },
        ]);
        let statuses = json!([
            { "id": 2, "name": "test", "status": "failed", "allow_failure": false, "target_url": "https://gitlab.com/job/2" },
            { "id": 1, "name": "lint", "status": "failed", "allow_failure": true },
            { "id": 3, "name": "deploy", "status": "manual" },
            { "id": 4, "name": "test", "status": "running" },
        ]);
        let Ok(Snapshot::PullRequest {
            state,
            checks,
            reviews,
            comments,
            mergeable,
            ..
        }) = parse_merge_request(&request, &notes, &statuses)
        else {
            panic!("not read");
        };
        assert_eq!(state, "draft");
        let checks: Vec<_> = checks
            .iter()
            .map(|check| (check.name.as_str(), check.status))
            .collect();
        assert_eq!(
            checks,
            [
                ("lint", "skipped"),
                ("deploy", "skipped"),
                ("test", "running")
            ]
        );
        assert_eq!(reviews.len(), 1);
        assert_eq!(
            (reviews[0].author.as_str(), reviews[0].state.as_str()),
            ("rigo", "approved")
        );
        assert_eq!(comments.len(), 2);
        assert_eq!(comments[0].body, "Summary");
        assert_eq!(
            (
                comments[1].path.as_deref(),
                comments[1].line,
                comments[1].updated.as_str()
            ),
            (Some("src/a.rs"), Some(12), "t4")
        );
        assert_eq!(mergeable.as_deref(), Some("ci_still_running"));
        assert!(parse_merge_request(&json!({}), &json!([]), &Value::Null).is_err());
    }

    #[test]
    fn reads_only_real_commit_ids() {
        assert!(is_sha("abcdef1"));
        assert!(!is_sha("main"));
        assert!(!is_sha("abc"));
    }
}
