//! Reads Bitbucket Cloud pull requests and build statuses through `bkt api`.
//! Bitbucket Data Center has another API, and isn't read.
use super::remote::{Host, Repository};
use super::{Check, Note, Snapshot, dedupe, encode, run_cli, text};
use serde_json::Value;

const HOSTNAME: &str = "bitbucket.org";

pub fn pull_request(pr: &str, repository: &Repository) -> Result<Snapshot, String> {
    let (base, number) = locate(repository, pr.starts_with("https://"))?;
    let number = if pr.starts_with("https://") {
        number.unwrap_or_default()
    } else {
        pr.to_owned()
    };
    if !is_number(&number) {
        return Err("That isn't a Bitbucket pull request link.".into());
    }
    let path = format!("{base}/pullrequests/{number}");
    let request = read(&path, &[])?;
    let comments = read(
        &format!("{path}/comments"),
        &["pagelen=100", "sort=-updated_on"],
    )?;
    let statuses = read(&format!("{path}/statuses"), &["pagelen=100"])?;
    parse_pull_request(&request, &comments, &statuses)
}

pub fn checks(reference: &str, repository: &Repository) -> Result<Snapshot, String> {
    let (base, _) = locate(repository, false)?;
    let commit = read(&format!("{base}/commit/{}", encode(reference)), &[])?;
    let sha = commit["hash"]
        .as_str()
        .filter(|sha| sha.bytes().all(|byte| byte.is_ascii_hexdigit()) && !sha.is_empty())
        .ok_or("Bitbucket doesn't know that branch or commit.")?;
    let statuses = read(&format!("{base}/commit/{sha}/statuses"), &["pagelen=100"])?;
    Ok(Snapshot::Checks {
        host: Host::Bitbucket,
        sha: sha.to_owned(),
        checks: read_statuses(&statuses),
    })
}

/// The API path of the repository, and the number a link ends with, from
/// `bitbucket.org/workspace/app/pull-requests/9` or the folder's remote.
fn locate(repository: &Repository, is_link: bool) -> Result<(String, Option<String>), String> {
    if repository.hostname.as_deref() != Some(HOSTNAME) {
        return Err("rcode reads pull requests from Bitbucket Cloud only.".into());
    }
    let path = repository.path.as_deref().unwrap_or_default();
    let parts: Vec<&str> = path.split('/').collect();
    let (workspace, name, number) = match parts[..] {
        [workspace, name, "pull-requests", number, ..] if is_link => {
            (workspace, name, Some(number))
        }
        [workspace, name] if !is_link => (workspace, name, None),
        _ => return Err("rcode couldn't tell the Bitbucket repository.".into()),
    };
    let is_name = |part: &str| {
        !part.is_empty()
            && part
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte))
    };
    if !is_name(workspace) || !is_name(name) {
        return Err("rcode couldn't tell the Bitbucket repository.".into());
    }
    Ok((
        format!("/repositories/{workspace}/{name}"),
        number.map(str::to_owned),
    ))
}

fn read(path: &str, params: &[&str]) -> Result<Value, String> {
    let mut args = vec![
        "api".to_owned(),
        path.to_owned(),
        format!("--context={}", crate::cli::bitbucket::context()?),
    ];
    for param in params {
        args.extend(["--param".to_owned(), (*param).to_owned()]);
    }
    let output = run_cli("bkt", "Bitbucket", None, &args)?;
    serde_json::from_str(&output).map_err(|_| "Bitbucket couldn't be read.".to_owned())
}

fn parse_pull_request(
    request: &Value,
    comments: &Value,
    statuses: &Value,
) -> Result<Snapshot, String> {
    let name = |user: &Value| {
        user["nickname"]
            .as_str()
            .or(user["display_name"].as_str())
            .unwrap_or_default()
            .to_owned()
    };
    let number = request["id"]
        .as_i64()
        .ok_or("Bitbucket doesn't know that pull request.")?;
    // Approvals are kept on the participants, with when they last acted.
    let reviews = request["participants"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|participant| {
            let state = match participant["state"].as_str() {
                Some("approved") => "approved",
                Some("changes_requested") => "changes_requested",
                _ if participant["approved"] == true => "approved",
                _ => return None,
            };
            let user = &participant["user"];
            let at = text(&participant["participated_on"]);
            let id = format!("{}:{state}", text(&user["uuid"]));
            Some(Note::new(id, &name(user), state.into(), at, None, ""))
        })
        .collect();
    let mut notes: Vec<Note> = comments["values"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|comment| comment["deleted"] != true)
        .map(|comment| {
            let found = Note::new(
                comment["id"].to_string(),
                &name(&comment["user"]),
                "commented".into(),
                text(&comment["created_on"]),
                comment["updated_on"].as_str(),
                text(&comment["content"]["raw"]),
            );
            let inline = &comment["inline"];
            found.on(
                inline["path"].as_str(),
                inline["to"].as_i64().or(inline["from"].as_i64()),
            )
        })
        .collect();
    // They came newest first.
    notes.reverse();
    Ok(Snapshot::PullRequest {
        host: Host::Bitbucket,
        number,
        title: text(&request["title"]).to_owned(),
        url: text(&request["links"]["html"]["href"]).to_owned(),
        state: match text(&request["state"]) {
            "MERGED" => "merged",
            "DECLINED" | "SUPERSEDED" => "closed",
            _ if request["draft"] == true => "draft",
            _ => "open",
        },
        head: text(&request["source"]["commit"]["hash"]).to_owned(),
        checks: read_statuses(statuses),
        reviews,
        comments: notes,
        review_decision: None,
        mergeable: None,
    })
}

fn read_statuses(statuses: &Value) -> Vec<Check> {
    let checks = statuses["values"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|status| {
            let state = match status["state"].as_str()? {
                "SUCCESSFUL" => "passed",
                "FAILED" => "failed",
                "INPROGRESS" => "running",
                "STOPPED" => "cancelled",
                _ => "queued",
            };
            let name = status["name"]
                .as_str()
                .filter(|name| !name.is_empty())
                .or(status["key"].as_str())?;
            Some(Check::new(name, state, status["url"].as_str()))
        })
        .collect();
    dedupe(checks)
}

fn is_number(text: &str) -> bool {
    !text.is_empty() && text.len() < 10 && text.bytes().all(|byte| byte.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn repository(path: &str) -> Repository {
        Repository {
            host: Host::Bitbucket,
            hostname: Some(HOSTNAME.into()),
            path: Some(path.into()),
        }
    }

    #[test]
    fn finds_the_repository_from_a_link_or_the_remote() {
        assert_eq!(
            locate(&repository("team/app/pull-requests/9/overview"), true).unwrap(),
            ("/repositories/team/app".into(), Some("9".into()))
        );
        assert_eq!(
            locate(&repository("team/app"), false).unwrap(),
            ("/repositories/team/app".into(), None)
        );
        assert!(locate(&repository("team/../x"), false).is_err());
        let server = Repository {
            hostname: Some("git.acme.dev".into()),
            ..repository("team/app")
        };
        assert!(locate(&server, false).is_err());
    }

    #[test]
    fn reads_a_pull_request_with_approvals_comments_and_builds() {
        let request = json!({
            "id": 9, "title": "Add watches", "state": "OPEN", "draft": false,
            "links": { "html": { "href": "https://bitbucket.org/team/app/pull-requests/9" } },
            "source": { "commit": { "hash": "abc123" } },
            "participants": [
                { "user": { "uuid": "{u1}", "nickname": "rigo" }, "state": "changes_requested", "participated_on": "t1" },
                { "user": { "uuid": "{u2}", "display_name": "Ana" }, "state": null, "approved": false },
            ],
        });
        let comments = json!({ "values": [
            { "id": 2, "user": { "nickname": "bot" }, "content": { "raw": "Off by one" }, "created_on": "t3", "updated_on": "t4",
              "inline": { "path": "src/a.rs", "to": null, "from": 12 } },
            { "id": 1, "user": { "nickname": "ana" }, "content": { "raw": "gone" }, "deleted": true },
        ] });
        let statuses = json!({ "values": [
            { "key": "ci", "name": "", "state": "INPROGRESS", "url": "https://ci.example.com/1" },
        ] });
        let Ok(Snapshot::PullRequest {
            state,
            checks,
            reviews,
            comments,
            head,
            ..
        }) = parse_pull_request(&request, &comments, &statuses)
        else {
            panic!("not read");
        };
        assert_eq!((state, head.as_str()), ("open", "abc123"));
        assert_eq!(
            checks,
            vec![Check::new(
                "ci",
                "running",
                Some("https://ci.example.com/1")
            )]
        );
        assert_eq!(reviews.len(), 1);
        assert_eq!(
            (reviews[0].id.as_str(), reviews[0].state.as_str()),
            ("{u1}:changes_requested", "changes_requested")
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
}
