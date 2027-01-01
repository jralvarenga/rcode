//! Origin pull requests, through `origin api` and, for the diff, `origin pr
//! diff`. Paths are built from checked parts with any query already encoded,
//! and no `-f`/`-F` is ever passed, so the CLI never expands `{owner}` or
//! reads `@file`. Bodies go in as JSON on stdin (`--input -`).
use super::link::{Link, OriginLink, is_name};
use super::{
    Attaches, COMMENTS_GO_TOGETHER, Change, ChangedFile, Check, Cli, Commit, Event, Found, Host,
    Job, LISTED, LISTED_CLOSED, Label, LineComment, LineComments, Merging, Method, NewFile, Person,
    PullRequestChoices, PullRequestDetail, PullRequestInbox, PullRequestSummary, Reviewer,
    StackedOn, Supports, Thread, ThreadComment, Verdict, attach_args, bounded, collect_found,
    cut_diff, encode, files, first_list_only, is_commit, is_same_text, optional, pick, read_all,
    reply_text, same_commit, signed_in, text, wanted_number,
};
use crate::accounts::HostId;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const CLI: Cli = Cli {
    binary: "origin",
    host: Host::Origin,
};

const SUPPORTS: Supports = Supports {
    labels: true,
    // Origin has no assignees.
    assignees: false,
    reviewers: true,
    drafts: true,
    reopen: true,
    approve: true,
    request_changes: true,
    comment: true,
    cubic: false,
    line_comments: LineComments::Together,
    line_ranges: true,
    check_logs: false,
    rerun: false,
    auto_merge: false,
    viewed_files: false,
};

/// The most namespaces the inbox searches.
const MAX_NAMESPACES: usize = 5;
/// The most pages of one list read.
const MAX_PAGES: usize = 5;

/// One call to Origin's API.
#[derive(Debug, PartialEq)]
struct Request {
    method: &'static str,
    /// Relative to `/v1/origin`, with its query.
    path: String,
    body: Option<Value>,
}

impl Request {
    fn get(path: String) -> Self {
        Self {
            method: "GET",
            path,
            body: None,
        }
    }

    fn send(method: &'static str, path: String, body: Value) -> Self {
        Self {
            method,
            path,
            body: Some(body),
        }
    }

    fn args(&self) -> Vec<String> {
        let mut args = vec![
            "api".to_owned(),
            self.path.clone(),
            format!("--method={}", self.method),
        ];
        if self.body.is_some() {
            args.push("--input=-".to_owned());
        }
        args
    }
}

fn get(path: String) -> Result<Value, String> {
    CLI.read_json(&Request::get(path).args())
}

/// Every page of a list, up to `pages`, as one list under `key`.
fn get_pages(path: &str, key: &str, pages: usize) -> Result<Value, String> {
    let mut rows = Vec::new();
    let mut token: Option<String> = None;
    for _ in 0..pages {
        let joiner = if path.contains('?') { '&' } else { '?' };
        let mut page = format!("{path}{joiner}pageSize=100");
        if let Some(token) = &token {
            page.push_str(&format!("&pageToken={}", encode(token)));
        }
        let mut answer = get(page)?;
        let Some(batch) = answer[key].as_array_mut() else {
            return Err("Origin couldn't be read.".into());
        };
        rows.append(batch);
        token = optional(&answer["nextPageToken"]);
        if token.is_none() {
            break;
        }
    }
    Ok(json!({ key: rows }))
}

fn write(request: &Request) -> Result<(), String> {
    let input = request.body.as_ref().map(Value::to_string);
    CLI.write(&request.args(), input.as_deref()).map(|_| ())
}

fn repository_path(link: &OriginLink) -> String {
    format!("/repos/{}/{}", link.org, link.name)
}

fn pull_request_path(link: &OriginLink) -> String {
    format!("{}/pulls/{}", repository_path(link), link.number)
}

/// The email the CLI is signed in with, which Origin's authors carry.
fn my_email() -> Option<String> {
    signed_in(HostId::Origin)
        .into_iter()
        .find_map(|(_, login)| login)
}

pub(super) fn inbox() -> Result<PullRequestInbox, String> {
    let signed_in = signed_in(HostId::Origin);
    let Some((_, login)) = signed_in.into_iter().next() else {
        return Err("Sign in to Origin in Settings → Accounts.".into());
    };
    let namespaces = get_pages("/namespaces", "namespaces", 2)?;
    let mut scopes: Vec<String> = namespaces["namespaces"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|listing| {
            let namespace = &listing["namespace"];
            let slug = namespace["slug"].as_str().filter(|slug| is_name(slug))?;
            let kind = if namespace["type"] == "user" {
                "user"
            } else {
                "org"
            };
            Some(format!("{kind}:{slug}"))
        })
        .collect();
    let mut left_out = scopes.len() > MAX_NAMESPACES || namespaces["nextPageToken"].is_string();
    scopes.truncate(MAX_NAMESPACES);
    let searches: Vec<(usize, String)> = scopes
        .iter()
        .flat_map(|scope| {
            [
                (0, format!("{scope} review-requested:@me is:open")),
                (1, format!("{scope} author:@me is:open")),
                (2, format!("{scope} author:@me is:closed")),
            ]
        })
        .collect();
    let answers = bounded(&searches, 6, |(list, query)| {
        let size = if *list == 2 { LISTED_CLOSED } else { LISTED };
        get(format!(
            "/search/pulls?q={}&sort=updated&order=desc&pageSize={size}",
            encode(query)
        ))
    });
    let mut lists: [Vec<Value>; 3] = Default::default();
    let mut failed = 0;
    for ((list, _), answer) in searches.iter().zip(answers) {
        match answer {
            Some(Ok(answer)) => {
                left_out |= answer["nextPageToken"].is_string() && *list == 0;
                lists[*list].extend(
                    answer["pullRequests"]
                        .as_array()
                        .cloned()
                        .unwrap_or_default(),
                );
            }
            _ => failed += 1,
        }
    }
    // Every search failing is a failure, not an empty inbox.
    if failed > 0 && failed == searches.len() {
        return Err("Origin couldn't be read.".into());
    }
    let notice = if failed > 0 {
        Some("Some of your teams couldn't be searched, so pull requests may be missing.".into())
    } else if left_out {
        Some(format!(
            "Only your first {MAX_NAMESPACES} teams are searched."
        ))
    } else {
        None
    };
    Ok(parse_inbox(login.unwrap_or_default(), notice, &lists))
}

fn parse_inbox(login: String, notice: Option<String>, lists: &[Vec<Value>; 3]) -> PullRequestInbox {
    let read = |rows: &[Value]| -> Vec<PullRequestSummary> {
        let mut list: Vec<_> = rows.iter().filter_map(summary).collect();
        super::latest_first(&mut list);
        list
    };
    let mut seen = HashSet::new();
    let review = first_list_only(&mut seen, read(&lists[0]), LISTED);
    let mine = first_list_only(&mut seen, read(&lists[1]), LISTED);
    let closed = first_list_only(&mut seen, read(&lists[2]), LISTED_CLOSED);
    PullRequestInbox {
        login,
        notice,
        review,
        mine,
        assigned: Vec::new(),
        watching: Vec::new(),
        closed,
    }
}

pub(super) fn preview(link: &OriginLink) -> Result<PullRequestSummary, String> {
    summary(&get(pull_request_path(link))?)
        .ok_or_else(|| "Origin doesn't know that pull request.".into())
}

/// A user, app or service account. `id` is what reviewer changes send back.
fn person(actor: &Value) -> Option<Person> {
    if let Some(user) = actor["user"].as_object() {
        let login = ["handle", "displayName", "email"]
            .iter()
            .find_map(|key| user.get(*key)?.as_str().filter(|name| !name.is_empty()))?;
        return Some(Person {
            login: login.to_owned(),
            id: user
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| is_id(id))
                .map(str::to_owned),
            avatar_url: None,
            is_bot: false,
        });
    }
    for (key, kind) in [
        ("serviceAccount", "service account"),
        ("group", "group"),
        ("app", "app"),
    ] {
        let Some(other) = actor[key].as_object() else {
            continue;
        };
        let id = other
            .get("id")
            .and_then(Value::as_str)
            .filter(|id| is_id(id));
        let login = other
            .get("displayName")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty())
            .or(id)
            .unwrap_or(kind);
        return Some(Person {
            login: login.to_owned(),
            // An app can't be asked for a review.
            id: id.filter(|_| key != "app").map(str::to_owned),
            avatar_url: None,
            is_bot: key != "group",
        });
    }
    None
}

/// `user_…`, `grp_…` or `sa_…`.
fn is_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
}

fn state(pr: &Value) -> &'static str {
    if pr["merged"] == true {
        "merged"
    } else if pr["state"] == "closed" {
        "closed"
    } else if pr["draft"] == true {
        "draft"
    } else {
        "open"
    }
}

fn number(value: &Value) -> Option<i64> {
    value
        .as_i64()
        .or_else(|| value.as_str()?.parse().ok())
        .filter(|number| *number > 0)
}

/// Whether its test merge went through, while it's open.
fn mergeable(pr: &Value) -> Option<String> {
    if !matches!(state(pr), "open" | "draft") {
        return None;
    }
    Some(
        match pr["version"]["potentialMergeCommit"]["state"].as_str() {
            Some("prepared") => "mergeable",
            Some("merge_conflict") => "conflicting",
            _ => "unknown",
        }
        .into(),
    )
}

fn summary(pr: &Value) -> Option<PullRequestSummary> {
    // The link Origin gives is read like any other, and only kept when it is
    // one of Origin's.
    let Ok(Link::Origin(link)) = Link::parse(pr["webUrl"].as_str()?) else {
        return None;
    };
    Some(PullRequestSummary {
        host: Host::Origin,
        number: number(&pr["number"])?,
        title: text(&pr["title"]),
        url: link.url(),
        state: state(pr),
        repository: format!("{}/{}", link.org, link.name),
        author: person(&pr["author"]),
        body: text(&pr["body"]),
        created_at: text(&pr["createdAt"]),
        updated_at: text(&pr["updatedAt"]),
        merged_at: optional(&pr["mergedAt"]),
        closed_at: optional(&pr["closedAt"]),
        additions: pr["additions"].as_i64(),
        deletions: pr["deletions"].as_i64(),
        changed_files: pr["changedFiles"].as_i64(),
        base_ref: text(&pr["base"]["ref"]),
        head_ref: text(&pr["head"]["ref"]),
        head_sha: text(&pr["head"]["sha"]),
        // Origin pull requests come from branches of the same repository.
        is_fork: false,
        review_decision: None,
        mergeable: mergeable(pr),
        checks: None,
    })
}

/// Everything one pull request page shows, as Origin answered it.
#[derive(Default)]
struct Parts {
    pr: Value,
    repository: Value,
    comments: Value,
    reviews: Value,
    requested: Value,
    commits: Value,
    files: Value,
    check_runs: Value,
    mergeability: Value,
    parent: Value,
    email: Option<String>,
}

pub(super) fn detail(link: &OriginLink) -> Result<PullRequestDetail, String> {
    let path = pull_request_path(link);
    let repository = repository_path(link);
    let one = |path: String| -> Job<Result<Value, String>> { Box::new(move || get(path)) };
    let pages = |path: String, key: &'static str, count: usize| -> Job<Result<Value, String>> {
        Box::new(move || get_pages(&path, key, count))
    };
    let mut answers = read_all(
        Host::Origin,
        vec![
            one(path.clone()),
            one(repository.clone()),
            pages(format!("{path}/comments"), "comments", MAX_PAGES),
            pages(format!("{path}/reviews"), "reviews", 2),
            one(format!("{path}/requested_reviewers")),
            pages(format!("{path}/commits"), "commits", 2),
            pages(
                format!("{path}/files?excludePatch=true"),
                "files",
                MAX_PAGES,
            ),
        ],
    )
    .into_iter();
    let mut next = || {
        answers
            .next()
            .unwrap_or_else(|| Err("Origin didn't answer.".into()))
    };
    let mut parts = Parts {
        pr: next()?,
        repository: next()?,
        comments: next()?,
        reviews: next()?,
        requested: next()?,
        commits: next()?,
        files: next()?,
        email: my_email(),
        ..Parts::default()
    };
    let head = text(&parts.pr["head"]["sha"]);
    let open = matches!(state(&parts.pr), "open" | "draft");
    let parent = parent_path(&parts.pr);
    let mut later: Vec<Job<Result<Value, String>>> = Vec::new();
    later.push(if is_commit(&head) {
        pages(
            format!("{repository}/commits/{head}/check-runs"),
            "checkRuns",
            2,
        )
    } else {
        Box::new(|| Ok(Value::Null))
    });
    later.push(if open && is_commit(&head) {
        one(format!("{path}/mergeability?expectedHeadSha={head}"))
    } else {
        Box::new(|| Ok(Value::Null))
    });
    later.push(match parent {
        Some(parent) => one(parent),
        None => Box::new(|| Ok(Value::Null)),
    });
    let mut later = read_all(Host::Origin, later).into_iter();
    // Checks, mergeability and the stack that can't be read leave their part
    // empty.
    let mut optional = || later.next().and_then(Result::ok).unwrap_or_default();
    parts.check_runs = optional();
    parts.mergeability = optional();
    parts.parent = optional();
    parse_detail(&parts)
}

/// The pull request this one is stacked on, when Origin names one.
fn parent_path(pr: &Value) -> Option<String> {
    let parent = &pr["stack"]["parentPullRequest"];
    let number = number(&parent["number"])?;
    let owner = parent["repository"]["owner"]["slug"]
        .as_str()
        .filter(|slug| is_name(slug))?;
    let name = parent["repository"]["name"]
        .as_str()
        .filter(|name| is_name(name))?;
    Some(format!("/repos/{owner}/{name}/pulls/{number}"))
}

fn list<'a>(value: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    value[key].as_array().into_iter().flatten()
}

fn parse_detail(parts: &Parts) -> Result<PullRequestDetail, String> {
    let pr = &parts.pr;
    let summary = summary(pr).ok_or("Origin doesn't know that pull request.")?;
    let commits: Vec<Commit> = list(&parts.commits, "commits")
        .filter_map(|commit| {
            let author = &commit["commit"]["author"];
            Some(Commit {
                sha: commit["sha"].as_str()?.to_owned(),
                headline: text(&commit["commit"]["message"])
                    .lines()
                    .next()
                    .unwrap_or_default()
                    .to_owned(),
                at: text(&author["date"]),
                author: Person {
                    login: text(&author["name"]),
                    id: None,
                    avatar_url: None,
                    is_bot: false,
                },
            })
        })
        .collect();
    let files: Vec<ChangedFile> = list(&parts.files, "files")
        .map(|file| ChangedFile {
            viewed: None,
            path: text(&file["filename"]),
            additions: file["additions"].as_i64().unwrap_or(0),
            deletions: file["deletions"].as_i64().unwrap_or(0),
            change: match file["status"].as_str() {
                Some("added") => "added",
                Some("removed" | "deleted") => "deleted",
                Some("renamed") => "renamed",
                _ => "modified",
            }
            .into(),
        })
        .collect();
    let (timeline, threads) = read_conversation(&parts.comments, &parts.reviews, &summary.head_sha);
    let reviewers = read_reviewers(&parts.requested, &parts.reviews);
    let required = required_check_names(&parts.mergeability);
    let checks = read_check_runs(&parts.check_runs, &required);
    let merging = read_merging(pr, &parts.repository, &parts.mergeability, &checks);
    let is_mine = match (
        parts.email.as_deref(),
        pr["author"]["user"]["email"].as_str(),
    ) {
        (Some(mine), Some(author)) => mine.eq_ignore_ascii_case(author),
        _ => false,
    };
    let stacked_on = summary_of_parent(&parts.parent, summary.number);
    let state = summary.state;
    let open = matches!(state, "open" | "draft");
    Ok(PullRequestDetail {
        host: Host::Origin,
        number: summary.number,
        title: summary.title,
        url: summary.url,
        state,
        body: summary.body,
        repository: summary.repository,
        author: summary.author,
        created_at: summary.created_at,
        updated_at: summary.updated_at,
        merged_at: summary.merged_at,
        closed_at: summary.closed_at,
        additions: summary
            .additions
            .or_else(|| Some(files.iter().map(|file| file.additions).sum())),
        deletions: summary
            .deletions
            .or_else(|| Some(files.iter().map(|file| file.deletions).sum())),
        changed_files: summary.changed_files.unwrap_or(files.len() as i64),
        base_ref: summary.base_ref,
        head_ref: summary.head_ref,
        head_sha: summary.head_sha,
        review_decision: review_decision(&parts.reviews, merging.required_approvals),
        mergeable: summary.mergeable,
        merging,
        commit_count: commits.len() as i64,
        commits,
        checks,
        reviewers,
        timeline,
        threads,
        files,
        labels: list(pr, "labels")
            .filter_map(|label| {
                Some(Label {
                    name: label["name"].as_str()?.to_owned(),
                    color: text(&label["color"]).trim_start_matches('#').to_lowercase(),
                })
            })
            .collect(),
        assignees: Vec::new(),
        trunk: optional(&parts.repository["defaultBranch"]),
        stacked_on,
        supports: SUPPORTS,
        can_comment: true,
        attaches: Attaches::Media,
        // Origin doesn't say what this account may do, so the controls show
        // and Origin's own refusal is said when it refuses.
        can_edit: open,
        can_close: open,
        can_reopen: state == "closed",
        can_manage: open,
        is_mine,
        can_rerun: false,
    })
}

fn summary_of_parent(parent: &Value, number: i64) -> Option<StackedOn> {
    let parent = summary(parent)?;
    if parent.number == number || !matches!(parent.state, "open" | "draft") {
        return None;
    }
    Some(StackedOn {
        number: parent.number,
        title: parent.title,
        url: parent.url,
        state: parent.state,
    })
}

/// Comments and reviews for the conversation, and threads on lines.
fn read_conversation(comments: &Value, reviews: &Value, head: &str) -> (Vec<Event>, Vec<Thread>) {
    let mut timeline = Vec::new();
    let mut threads: Vec<Thread> = Vec::new();
    let mut thread_of: HashMap<String, usize> = HashMap::new();
    for comment in list(comments, "comments") {
        let thread = &comment["thread"];
        let path = text(&thread["path"]);
        let at = text(&comment["createdAt"]);
        if path.is_empty() || thread["startLine"].is_null() && thread["endLine"].is_null() {
            timeline.push(Event {
                id: text(&comment["id"]),
                kind: "comment",
                person: person(&comment["author"]),
                state: None,
                body: text(&comment["body"]),
                at,
            });
            continue;
        }
        let id = text(&thread["id"]);
        let index = *thread_of.entry(id.clone()).or_insert_with(|| {
            let seen_at = text(&thread["version"]["headSha"]);
            threads.push(Thread {
                id,
                path,
                line: thread["endLine"].as_i64().or(thread["startLine"].as_i64()),
                side: if thread["side"] == "left" {
                    "deletions"
                } else {
                    "additions"
                },
                resolved: thread["resolvedAt"].is_string(),
                outdated: !seen_at.is_empty() && !head.is_empty() && seen_at != head,
                can_reply: true,
                can_resolve: true,
                comment_count: 0,
                comments: Vec::new(),
            });
            threads.len() - 1
        });
        let thread = &mut threads[index];
        thread.comments.push(ThreadComment {
            id: text(&comment["id"]),
            person: person(&comment["author"]),
            body: text(&comment["body"]),
            at,
        });
        thread.comment_count = thread.comments.len();
    }
    for review in list(reviews, "reviews") {
        timeline.push(Event {
            id: text(&review["id"]),
            kind: "review",
            person: person(&review["author"]),
            state: Some(verdict_state(&review["verdict"]).into()),
            body: text(&review["body"]),
            at: text(&review["submittedAt"]),
        });
    }
    timeline.sort_by(|a, b| a.at.cmp(&b.at));
    (timeline, threads)
}

fn verdict_state(verdict: &Value) -> &'static str {
    match verdict.as_str() {
        Some("approve") => "approved",
        Some("request_changes") => "changes_requested",
        _ => "commented",
    }
}

/// Each reviewer's latest verdict, by who gave it.
fn latest_verdicts(reviews: &Value) -> Vec<(String, &Value)> {
    let mut sorted: Vec<&Value> = list(reviews, "reviews").collect();
    sorted.sort_by(|a, b| text(&a["submittedAt"]).cmp(&text(&b["submittedAt"])));
    let mut latest: Vec<(String, &Value)> = Vec::new();
    for review in sorted {
        let Some(who) = person(&review["author"]) else {
            continue;
        };
        let key = who.id.unwrap_or(who.login);
        latest.retain(|(other, _)| *other != key);
        latest.push((key, review));
    }
    latest
}

/// Who was asked, and who reviewed, with their latest verdict.
fn read_reviewers(requested: &Value, reviews: &Value) -> Vec<Reviewer> {
    let mut reviewers: Vec<Reviewer> = Vec::new();
    for (_, review) in latest_verdicts(reviews) {
        let Some(person) = person(&review["author"]) else {
            continue;
        };
        // A comment says nothing about the change once there's a verdict.
        reviewers.push(Reviewer {
            person,
            state: verdict_state(&review["verdict"]).into(),
            members: Vec::new(),
            more_members: 0,
        });
    }
    for asked in list(requested, "reviewers") {
        let Some(person) = person(asked) else {
            continue;
        };
        let same =
            |reviewer: &Reviewer| reviewer.person.id.is_some() && reviewer.person.id == person.id;
        match reviewers.iter_mut().find(|reviewer| same(reviewer)) {
            // Asked again after reviewing.
            Some(reviewer) => reviewer.state = "requested".into(),
            None => reviewers.push(Reviewer {
                person,
                state: "requested".into(),
                members: Vec::new(),
                more_members: 0,
            }),
        }
    }
    reviewers
}

fn review_decision(reviews: &Value, required: i64) -> Option<String> {
    let latest = latest_verdicts(reviews);
    if latest
        .iter()
        .any(|(_, review)| review["verdict"] == "request_changes")
    {
        return Some("changes_requested".into());
    }
    let approvals = latest
        .iter()
        .filter(|(_, review)| review["verdict"] == "approve")
        .count() as i64;
    if required > 0 {
        return Some(
            if approvals >= required {
                "approved"
            } else {
                "review_required"
            }
            .into(),
        );
    }
    (approvals > 0).then(|| "approved".into())
}

fn blockers(mergeability: &Value) -> impl Iterator<Item = &Value> {
    list(mergeability, "blockers")
}

fn required_check_names(mergeability: &Value) -> HashSet<String> {
    blockers(mergeability)
        .flat_map(|blocker| list(&blocker["requiredChecks"], "checks"))
        .filter_map(|check| check["name"].as_str().map(str::to_owned))
        .collect()
}

fn read_check_runs(check_runs: &Value, required: &HashSet<String>) -> Vec<Check> {
    let mut seen = HashSet::new();
    let mut runs: Vec<&Value> = list(check_runs, "checkRuns").collect();
    runs.sort_by(|a, b| text(&b["updatedAt"]).cmp(&text(&a["updatedAt"])));
    runs.into_iter()
        .filter(|run| seen.insert(text(&run["name"])))
        .map(|run| {
            let status = match (run["status"].as_str(), run["conclusion"].as_str()) {
                (Some("completed"), Some("success")) => "passed",
                (Some("completed"), Some("failure" | "timed_out" | "action_required")) => "failed",
                (Some("completed"), Some("cancelled")) => "cancelled",
                (Some("completed"), _) => "skipped",
                (Some("in_progress"), _) => "running",
                _ => "queued",
            };
            let name = text(&run["name"]);
            Check {
                has_log: false,
                is_required: required.contains(&name),
                name,
                workflow: None,
                status,
                url: optional(&run["detailsUrl"]).filter(|url| url.starts_with("https://")),
                started_at: optional(&run["startedAt"]),
                completed_at: optional(&run["completedAt"]),
            }
        })
        .collect()
}

/// Whether the merge would land other pull requests of its stack too.
fn lands_a_stack(mergeability: &Value) -> bool {
    list(mergeability, "evaluatedPullRequests").count() > 1
}

/// Origin's verdict as GitHub's `mergeStateStatus`.
fn merge_status(pr: &Value, mergeability: &Value, checks: &[Check]) -> &'static str {
    match state(pr) {
        "draft" => return "draft",
        "open" => {}
        _ => return "unknown",
    }
    if lands_a_stack(mergeability) {
        return "blocked";
    }
    match mergeability["verdict"].as_str() {
        Some("mergeable") => {
            return if checks.iter().any(|check| check.status == "failed") {
                "unstable"
            } else {
                "clean"
            };
        }
        Some("blocked") => {}
        _ => return "unknown",
    }
    let kinds: Vec<&str> = blockers(mergeability)
        .filter_map(|blocker| blocker["kind"].as_str())
        .collect();
    if kinds.contains(&"merge_conflict") {
        "dirty"
    } else if kinds.contains(&"draft") {
        "draft"
    } else if kinds
        .iter()
        .any(|kind| matches!(*kind, "behind_base" | "needs_restack"))
    {
        "behind"
    } else if !kinds.is_empty()
        && kinds
            .iter()
            .all(|kind| matches!(*kind, "conflict_check_pending" | "restack_pending"))
    {
        "unknown"
    } else {
        "blocked"
    }
}

fn read_merging(pr: &Value, repository: &Value, mergeability: &Value, checks: &[Check]) -> Merging {
    let mut methods = Vec::new();
    if repository["allowMergeCommit"] == true {
        methods.push(Method::Merge);
    }
    if repository["allowSquashMerge"] == true {
        methods.push(Method::Squash);
    }
    let default_method = methods
        .iter()
        .copied()
        .find(|method| *method == Method::Squash)
        .or(methods.first().copied());
    Merging {
        auto_merge: None,
        can_auto_merge: false,
        can_cancel_auto_merge: false,
        status: merge_status(pr, mergeability, checks).into(),
        default_method,
        required_approvals: blockers(mergeability)
            .filter_map(|blocker| blocker["requiredApprovals"]["requiredCount"].as_i64())
            .max()
            .unwrap_or(0),
        // Origin doesn't say who may merge, so it refuses when it must.
        can_merge: matches!(state(pr), "open"),
        can_bypass: false,
        methods,
    }
}

pub(super) fn diff(link: &OriginLink) -> Result<String, String> {
    let args = [
        "pr".to_owned(),
        "diff".to_owned(),
        link.number.to_string(),
        format!("--repo={}/{}", link.org, link.name),
        "--patch".to_owned(),
        "--color=never".to_owned(),
    ];
    cut_diff(CLI.read(&args)?)
}

pub(super) fn choices(link: &OriginLink) -> Result<PullRequestChoices, String> {
    let labels = get_pages(&format!("{}/labels", repository_path(link)), "labels", 3)?;
    Ok(PullRequestChoices {
        // Origin has no public list of who can review.
        people: Vec::new(),
        labels: list(&labels, "labels")
            .filter_map(|label| {
                Some(Label {
                    name: label["name"].as_str()?.to_owned(),
                    color: text(&label["color"]).trim_start_matches('#').to_lowercase(),
                })
            })
            .collect(),
    })
}

pub(super) fn edit(link: &OriginLink, change: &Change) -> Result<(), String> {
    let path = pull_request_path(link);
    let pr = match change {
        Change::Label { .. }
        | Change::Reviewer { .. }
        | Change::Comment { .. }
        | Change::Reply { .. }
        | Change::Resolve { .. } => Value::Null,
        Change::Assignee { .. } => return Err("Origin pull requests have no assignees.".into()),
        Change::AskCubic => return Err("cubic only reviews pull requests on GitHub.".into()),
        _ => get(path.clone())?,
    };
    let mergeability = match change {
        Change::Merge { .. } => {
            let head = text(&pr["head"]["sha"]);
            if !is_commit(&head) {
                return Err("Origin couldn't be read.".into());
            }
            get(format!("{path}/mergeability?expectedHeadSha={head}"))?
        }
        _ => Value::Null,
    };
    let repository = match change {
        Change::Merge { .. } => get(repository_path(link))?,
        _ => Value::Null,
    };
    for request in writes(&path, change, &pr, &mergeability, &repository)? {
        write(&request)?;
    }
    Ok(())
}

/// Comments with pictures and videos, which `origin` uploads.
pub(super) fn comment_with_files(
    link: &OriginLink,
    body: &str,
    files: &[NewFile],
) -> Result<(), String> {
    let body = Some(body.trim()).filter(|body| !body.is_empty());
    let staged = files::stage(files)?;
    let args = comment_args(link, body.is_some(), &staged.files);
    CLI.upload(&args, body).map(|_| ())
}

fn comment_args(link: &OriginLink, has_body: bool, files: &[NewFile]) -> Vec<String> {
    let mut args = vec![
        "pr".to_owned(),
        "comment".to_owned(),
        link.number.to_string(),
        format!("--repo={}/{}", link.org, link.name),
    ];
    if has_body {
        args.push("--body-file=-".into());
    }
    args.extend(attach_args("--attach", files));
    args
}

/// A comment on lines, as Origin takes it. A range is on one side only, so one
/// that starts on the other goes on its last line.
fn line_comment(comment: &LineComment) -> Result<Value, String> {
    let end = comment.end;
    let start = comment
        .first()
        .filter(|start| start.is_removed() == end.is_removed())
        .unwrap_or(end);
    let is_removed = end.is_removed();
    Ok(json!({
        "body": comment.checked()?,
        "inline": {
            "path": match &comment.old_path {
                Some(old_path) if is_removed => old_path,
                _ => &comment.path,
            },
            "side": if is_removed { "left" } else { "right" },
            "startLine": start.line(),
            "endLine": end.line(),
        },
    }))
}

fn thread_id(id: &str) -> Result<&str, String> {
    if is_id(id) {
        Ok(id)
    } else {
        Err("That isn't a conversation.".into())
    }
}

/// The calls a change makes, after checking what it was made from still holds.
fn writes(
    path: &str,
    change: &Change,
    pr: &Value,
    mergeability: &Value,
    repository: &Value,
) -> Result<Vec<Request>, String> {
    let patch = |body: Value| Ok(vec![Request::send("PATCH", path.to_owned(), body)]);
    let open = matches!(state(pr), "open" | "draft");
    match change {
        Change::Body { body, expected } => {
            if !is_same_text(&text(&pr["body"]), expected) {
                return Err(
                    "The description changed on Origin while you were writing, so it wasn't saved."
                        .into(),
                );
            }
            patch(json!({ "body": body }))
        }
        Change::Label { name, .. } if name.trim().is_empty() => {
            Err("That label has no name.".into())
        }
        Change::Label { name, add: true } => Ok(vec![Request::send(
            "POST",
            format!("{path}/labels"),
            json!({ "labels": [name] }),
        )]),
        Change::Label { name, add: false } => Ok(vec![Request {
            method: "DELETE",
            path: format!("{path}/labels/{}", encode(name)),
            body: None,
        }]),
        Change::Reviewer { login, add } => {
            let reviewer = reviewer_ref(login)?;
            Ok(vec![Request::send(
                if *add { "POST" } else { "DELETE" },
                format!("{path}/requested_reviewers"),
                json!({ "reviewers": [reviewer] }),
            )])
        }
        Change::Assignee { .. } => Err("Origin pull requests have no assignees.".into()),
        Change::AskCubic => Err("cubic only reviews pull requests on GitHub.".into()),
        Change::LineComment { .. } => Err(COMMENTS_GO_TOGETHER.into()),
        Change::Reply { thread, body } => Ok(vec![Request::send(
            "POST",
            format!("{path}/comments"),
            json!({ "body": reply_text(body)?, "threadId": thread_id(thread)? }),
        )]),
        // Without a thread it opens one about all of it.
        Change::Comment { body } => Ok(vec![Request::send(
            "POST",
            format!("{path}/comments"),
            json!({ "body": reply_text(body)? }),
        )]),
        Change::Resolve { thread, on } => {
            // Threads are the repository's, beside its pull requests.
            let pulls = path.rsplit_once('/').map_or(path, |(pulls, _)| pulls);
            Ok(vec![Request::send(
                "PATCH",
                format!("{pulls}/threads/{}", encode(thread_id(thread)?)),
                json!({ "resolved": on }),
            )])
        }
        Change::Review {
            verdict,
            body,
            commit,
            comments,
        } => {
            if !is_commit(commit) {
                return Err("That isn't a commit.".into());
            }
            let body = body.trim();
            if *verdict == Verdict::Comment && body.is_empty() && comments.is_empty() {
                return Err("Write something first.".into());
            }
            if !open {
                return Err("Only an open pull request can be reviewed.".into());
            }
            // The version names the commit the review covers.
            let version = &pr["version"];
            if !same_commit(&text(&version["headSha"]), commit)
                || !same_commit(&text(&pr["head"]["sha"]), commit)
            {
                return Err(
                    "Something was pushed since you looked. Look at it again first.".into(),
                );
            }
            let number = version["number"]
                .as_str()
                .map(str::to_owned)
                .or_else(|| version["number"].as_i64().map(|n| n.to_string()))
                .ok_or("Origin couldn't be read.")?;
            let mut review = json!({
                "verdict": match verdict {
                    Verdict::Approve => "approve",
                    Verdict::RequestChanges => "request_changes",
                    Verdict::Comment => "comment",
                },
                "versionNumber": number,
            });
            if !body.is_empty() {
                review["body"] = json!(body);
            }
            if !comments.is_empty() {
                review["comments"] = comments
                    .iter()
                    .map(line_comment)
                    .collect::<Result<Vec<_>, _>>()?
                    .into();
            }
            Ok(vec![Request::send(
                "POST",
                format!("{path}/reviews"),
                review,
            )])
        }
        Change::Draft { on } => {
            if !open {
                return Err("Only an open pull request can change that.".into());
            }
            if pr["draft"] == *on {
                return Ok(Vec::new());
            }
            patch(json!({ "draft": on }))
        }
        Change::Close { on: true } => {
            if !open {
                return Ok(Vec::new());
            }
            patch(json!({ "state": "closed" }))
        }
        Change::Close { on: false } => {
            if state(pr) != "closed" {
                return Err("Only a closed pull request can be opened again.".into());
            }
            patch(json!({ "state": "open" }))
        }
        Change::Merge { method, commit, .. } => {
            if !is_commit(commit) {
                return Err("That isn't a commit.".into());
            }
            let head = text(&pr["head"]["sha"]);
            if !same_commit(&head, commit) {
                return Err(
                    "Something was pushed since you looked. Look at it again first.".into(),
                );
            }
            check_mergeable(pr, mergeability)?;
            let allowed = read_merging(pr, repository, mergeability, &[]).methods;
            if !allowed.contains(method) {
                return Err("The repository doesn't allow that way of merging.".into());
            }
            Ok(vec![Request::send(
                "POST",
                format!("{path}/merge"),
                json!({
                    // Origin refuses when something was pushed since.
                    "expectedHeadSha": head,
                    "mergeMethod": match method {
                        Method::Squash => "squash",
                        _ => "merge",
                    },
                }),
            )])
        }
    }
}

/// `{ user: { id } }` and the like, from the id a person carries.
fn reviewer_ref(id: &str) -> Result<Value, String> {
    if !is_id(id) {
        return Err("That isn't an Origin account.".into());
    }
    let kind = if id.starts_with("user_") {
        "user"
    } else if id.starts_with("grp_") {
        "group"
    } else if id.starts_with("sa_") {
        "serviceAccount"
    } else {
        return Err("That isn't an Origin account.".into());
    };
    Ok(json!({ kind: { "id": id } }))
}

/// Origin's verdict right before merging. Nothing gets past a blocker, and a
/// merge that would land the rest of its stack is left to Origin.
fn check_mergeable(pr: &Value, mergeability: &Value) -> Result<(), String> {
    if state(pr) != "open" {
        return Err(match state(pr) {
            "draft" => "It's still a draft, so it wasn't merged.",
            _ => "Only an open pull request can be merged.",
        }
        .into());
    }
    if lands_a_stack(mergeability) {
        return Err(
            "Merging this would land the pull requests it's stacked on too. Merge the stack on Origin."
                .into(),
        );
    }
    if mergeability["verdict"] == "mergeable" && blockers(mergeability).next().is_none() {
        return Ok(());
    }
    let kind = blockers(mergeability)
        .find_map(|blocker| blocker["kind"].as_str())
        .unwrap_or_default();
    Err(match kind {
        "merge_conflict" => "The branch has conflicts, so it wasn't merged.",
        "draft" => "It's still a draft, so it wasn't merged.",
        "required_checks" => "Its required checks haven't passed, so it wasn't merged.",
        "required_approvals" | "codeowner_approval" => {
            "It still needs approvals, so it wasn't merged."
        }
        "behind_base" | "needs_restack" => {
            "The branch has to be brought up to date first, so it wasn't merged."
        }
        "conflict_check_pending" | "restack_pending" | "" => {
            "Origin is still checking if it can merge. Try again in a moment."
        }
        _ => "The repository's rules aren't met, so it wasn't merged.",
    }
    .into())
}

/// The pull request a link leads to, for a chat.
pub(super) fn find(link: &OriginLink, wanted: &str) -> Result<Option<Found>, String> {
    let pr = get(pull_request_path(link))?;
    Ok(found(wanted, &pr, my_email().as_deref()))
}

/// The pull request of each branch and `#n` of a repository, for chats.
pub(super) fn find_in(org: &str, name: &str, wanted: &[String]) -> Result<Vec<Found>, String> {
    let repository = format!("/repos/{org}/{name}");
    let email = my_email();
    let email = email.as_deref();
    let trunk = text(&get(repository.clone())?["defaultBranch"]);
    let repository = &repository;
    let answers = bounded(wanted, 4, |value| -> Result<Option<Found>, String> {
        if let Some(number) = wanted_number(value) {
            return Ok(found(
                value,
                &get(format!("{repository}/pulls/{number}"))?,
                email,
            ));
        }
        if *value == trunk {
            return Ok(None);
        }
        let answer = get(format!(
            "{repository}/pulls?head={}&state=all&sortBy=created&direction=desc&pageSize=20",
            encode(value)
        ))?;
        Ok(pick(
            list(&answer, "pullRequests")
                .filter_map(|pr| Some((found(value, pr, email)?, false)))
                .collect(),
        ))
    });
    collect_found(answers)
}

fn found(wanted: &str, pr: &Value, email: Option<&str>) -> Option<Found> {
    let author = pr["author"]["user"]["email"].as_str();
    Some(Found {
        wanted: wanted.to_owned(),
        summary: summary(pr)?,
        is_mine: matches!((email, author), (Some(mine), Some(author)) if mine.eq_ignore_ascii_case(author)),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = "9a41f0c3d2b8e7f6a5c4d3e2f1b0a9c8d7e6f5a4";

    fn pr() -> Value {
        json!({
            "id": "pr_01", "number": "17", "state": "open", "draft": false, "merged": false,
            "title": "Add launch telemetry", "body": "Adds telemetry.",
            "head": { "ref": "add-telemetry", "sha": HEAD },
            "base": { "ref": "add-telemetry-schema", "sha": "3b1f9c2d8a7e6f5049c8b7a6d5e4f3a2b1c0d9e8" },
            "author": { "user": { "id": "user_c3", "email": "Jane@acme.dev", "handle": "jane" } },
            "createdAt": "2026-08-01T09:30:00Z", "updatedAt": "2026-08-02T14:45:00Z",
            "additions": 128, "deletions": 46, "changedFiles": 5,
            "webUrl": "https://cursor.com/codebase/acme/rocket/pull/17?tab=files",
            "labels": [{ "id": "lbl_1", "name": "bug", "color": "D73A4A" }],
            "stack": { "parentPullRequest": { "number": "16", "repository": { "name": "rocket", "owner": { "slug": "acme" } } } },
            "version": { "number": "3", "headSha": HEAD, "potentialMergeCommit": { "state": "prepared" } },
        })
    }

    fn mergeable_now() -> Value {
        json!({ "verdict": "mergeable", "blockers": [], "evaluatedPullRequests": [{ "number": "17" }], "headSha": HEAD })
    }

    fn parts() -> Parts {
        let mut parent = pr();
        parent["number"] = json!("16");
        parent["title"] = json!("Telemetry schema");
        parent["webUrl"] = json!("https://cursor.com/codebase/acme/rocket/pull/16");
        Parts {
            pr: pr(),
            repository: json!({ "defaultBranch": "main", "allowMergeCommit": false, "allowSquashMerge": true }),
            comments: json!({ "comments": [
                { "id": "cmt_1", "thread": { "id": "cth_1", "path": "src/retry.ts", "side": "right", "startLine": 42, "endLine": 45,
                  "version": { "headSha": HEAD }, "resolvedAt": "2026-08-02T00:00:00Z" },
                  "body": "Configurable?", "author": { "user": { "id": "user_k", "email": "kim@acme.dev" } }, "createdAt": "2026-08-01T10:00:00Z" },
                { "id": "cmt_2", "thread": { "id": "cth_1", "path": "src/retry.ts", "side": "right", "startLine": 42, "endLine": 45 },
                  "body": "Yes", "author": { "user": { "id": "user_c3", "email": "jane@acme.dev", "handle": "jane" } }, "createdAt": "2026-08-01T11:00:00Z" },
                { "id": "cmt_3", "thread": { "id": "cth_2", "path": "src/old.ts", "side": "left", "startLine": 7, "version": { "headSha": "0000000aaaaaaa" } },
                  "body": "Old", "author": { "app": { "id": "app_1", "displayName": "Acme CI" } }, "createdAt": "2026-08-01T12:00:00Z" },
                { "id": "cmt_4", "thread": { "id": "cth_3" }, "body": "Overall fine", "author": { "user": { "id": "user_k", "displayName": "Kim" } }, "createdAt": "2026-08-01T13:00:00Z" },
            ] }),
            reviews: json!({ "reviews": [
                { "id": "rev_1", "author": { "user": { "id": "user_k", "displayName": "Kim" } }, "verdict": "request_changes", "body": "Fix", "submittedAt": "2026-08-02T10:00:00Z" },
                { "id": "rev_2", "author": { "user": { "id": "user_k", "displayName": "Kim" } }, "verdict": "approve", "body": "", "submittedAt": "2026-08-02T15:00:00Z" },
            ] }),
            requested: json!({ "reviewers": [{ "user": { "id": "user_z", "email": "zed@acme.dev" } }, { "group": { "id": "grp_n2" } }] }),
            commits: json!({ "commits": [{ "sha": HEAD, "commit": { "author": { "name": "Jane Doe", "date": "2026-08-01T09:30:00Z" }, "message": "Add launch telemetry\n\nMore" } }] }),
            files: json!({ "files": [{ "filename": "src/telemetry.ts", "status": "modified", "additions": 6, "deletions": 3 }, { "filename": "a", "status": "removed", "additions": 0, "deletions": 4 }] }),
            check_runs: json!({ "checkRuns": [
                { "name": "unit-tests", "status": "completed", "conclusion": "success", "detailsUrl": "https://ci.acme.dev/runs/8842", "updatedAt": "2" },
                { "name": "unit-tests", "status": "completed", "conclusion": "failure", "updatedAt": "1" },
                { "name": "ci / build", "status": "in_progress", "updatedAt": "3" },
            ] }),
            mergeability: json!({ "verdict": "blocked", "evaluatedPullRequests": [{ "number": "17" }], "blockers": [
                { "kind": "required_approvals", "requiredApprovals": { "requiredCount": 2, "approvedCount": 1 } },
                { "kind": "required_checks", "requiredChecks": { "state": "pending", "checks": [{ "name": "ci / build" }] } },
            ] }),
            parent,
            email: Some("jane@acme.dev".into()),
        }
    }

    #[test]
    fn reads_a_pull_request() {
        let pr = parse_detail(&parts()).unwrap();
        assert_eq!(pr.host, Host::Origin);
        assert_eq!((pr.number, pr.state), (17, "open"));
        assert_eq!(pr.url, "https://cursor.com/codebase/acme/rocket/pull/17");
        assert_eq!(pr.repository, "acme/rocket");
        let author = pr.author.as_ref().unwrap();
        assert_eq!(
            (author.login.as_str(), author.id.as_deref()),
            ("jane", Some("user_c3"))
        );
        assert!(pr.is_mine);
        assert_eq!(
            (pr.additions, pr.deletions, pr.changed_files),
            (Some(128), Some(46), 5)
        );
        assert_eq!(pr.files[1].change, "deleted");
        assert_eq!(pr.commits[0].headline, "Add launch telemetry");
        let checks: Vec<_> = pr
            .checks
            .iter()
            .map(|c| (c.name.as_str(), c.status, c.is_required))
            .collect();
        assert_eq!(
            checks,
            [
                ("ci / build", "running", true),
                ("unit-tests", "passed", false)
            ]
        );
        let reviewers: Vec<_> = pr
            .reviewers
            .iter()
            .map(|r| {
                (
                    r.person.login.as_str(),
                    r.person.id.as_deref(),
                    r.state.as_str(),
                )
            })
            .collect();
        assert_eq!(
            reviewers,
            [
                ("Kim", Some("user_k"), "approved"),
                ("zed@acme.dev", Some("user_z"), "requested"),
                ("grp_n2", Some("grp_n2"), "requested")
            ]
        );
        assert_eq!(pr.review_decision.as_deref(), Some("review_required"));
        assert_eq!(pr.labels[0].color, "d73a4a");
        assert_eq!(pr.mergeable.as_deref(), Some("mergeable"));
        assert_eq!(pr.merging.status, "blocked");
        assert_eq!(pr.merging.methods, [Method::Squash]);
        assert_eq!(pr.merging.default_method, Some(Method::Squash));
        assert_eq!(pr.merging.required_approvals, 2);
        assert!(!pr.merging.can_bypass);
        assert_eq!(pr.trunk.as_deref(), Some("main"));
        assert_eq!(
            pr.stacked_on.as_ref().map(|s| (s.number, s.title.as_str())),
            Some((16, "Telemetry schema"))
        );
        assert!(!pr.supports.assignees && pr.supports.reopen && !pr.supports.cubic);
        assert!(pr.can_edit && pr.can_close && !pr.can_reopen && pr.assignees.is_empty());
    }

    #[test]
    fn reads_threads_and_the_conversation() {
        let pr = parse_detail(&parts()).unwrap();
        let timeline: Vec<_> = pr
            .timeline
            .iter()
            .map(|e| (e.kind, e.state.as_deref(), e.body.as_str()))
            .collect();
        assert_eq!(
            timeline,
            [
                ("comment", None, "Overall fine"),
                ("review", Some("changes_requested"), "Fix"),
                ("review", Some("approved"), "")
            ]
        );
        assert_eq!(pr.threads.len(), 2);
        let first = &pr.threads[0];
        assert_eq!(
            (
                first.path.as_str(),
                first.line,
                first.side,
                first.resolved,
                first.outdated
            ),
            ("src/retry.ts", Some(45), "additions", true, false)
        );
        assert_eq!(first.comment_count, 2);
        let second = &pr.threads[1];
        assert_eq!(
            (second.line, second.side, second.outdated),
            (Some(7), "deletions", true)
        );
        assert!(second.comments[0].person.as_ref().unwrap().is_bot);
    }

    #[test]
    fn maps_mergeability() {
        let pr = pr();
        let status = |mergeability: Value| merge_status(&pr, &mergeability, &[]);
        assert_eq!(status(mergeable_now()), "clean");
        assert_eq!(status(Value::Null), "unknown");
        let blocked = |kinds: &[&str]| json!({ "verdict": "blocked", "evaluatedPullRequests": [{}], "blockers": kinds.iter().map(|kind| json!({ "kind": kind })).collect::<Vec<_>>() });
        assert_eq!(
            status(blocked(&["merge_conflict", "required_checks"])),
            "dirty"
        );
        assert_eq!(status(blocked(&["behind_base"])), "behind");
        assert_eq!(status(blocked(&["restack_pending"])), "unknown");
        assert_eq!(status(blocked(&["ruleset_error"])), "blocked");
        let mut stack = mergeable_now();
        stack["evaluatedPullRequests"] = json!([{ "number": "16" }, { "number": "17" }]);
        assert_eq!(status(stack), "blocked");
        let failed = Check {
            has_log: false,
            name: "x".into(),
            workflow: None,
            status: "failed",
            url: None,
            started_at: None,
            completed_at: None,
            is_required: false,
        };
        assert_eq!(merge_status(&pr, &mergeable_now(), &[failed]), "unstable");
        let mut conflict = pr.clone();
        conflict["version"]["potentialMergeCommit"]["state"] = json!("merge_conflict");
        assert_eq!(mergeable(&conflict).as_deref(), Some("conflicting"));
        let mut merged = pr.clone();
        merged["merged"] = json!(true);
        merged["state"] = json!("closed");
        assert_eq!((state(&merged), mergeable(&merged)), ("merged", None));
    }

    #[test]
    fn reads_the_inbox_from_origins_links_only() {
        let mut hostile = pr();
        hostile["webUrl"] = json!("https://evil.example/acme/rocket/pull/17");
        let mut old = pr();
        old["number"] = json!(3);
        old["webUrl"] = json!("https://origin.cursor.com/acme/rocket/pull/3");
        old["state"] = json!("closed");
        let inbox = parse_inbox(
            "jane@acme.dev".into(),
            None,
            &[vec![pr(), hostile], vec![pr()], vec![old]],
        );
        assert_eq!(inbox.review.len(), 1);
        assert!(inbox.mine.is_empty());
        assert_eq!(
            inbox.closed[0].url,
            "https://cursor.com/codebase/acme/rocket/pull/3"
        );
        assert_eq!(inbox.closed[0].state, "closed");
        assert_eq!(inbox.review[0].changed_files, Some(5));
    }

    fn calls(
        change: Value,
        pr: &Value,
        mergeability: &Value,
        repository: &Value,
    ) -> Result<Vec<(String, String, String)>, String> {
        let change: Change = serde_json::from_value(change).unwrap();
        Ok(writes(
            "/repos/acme/rocket/pulls/17",
            &change,
            pr,
            mergeability,
            repository,
        )?
        .into_iter()
        .map(|r| {
            (
                r.method.to_owned(),
                r.path,
                r.body.map(|b| b.to_string()).unwrap_or_default(),
            )
        })
        .collect())
    }

    #[test]
    fn writes_only_what_was_asked() {
        let pr = pr();
        let none = Value::Null;
        let edit = |change: Value| calls(change, &pr, &none, &none);
        assert_eq!(
            edit(json!({ "kind": "body", "body": "{owner} @x", "expected": "Adds telemetry." }))
                .unwrap(),
            [(
                "PATCH".into(),
                "/repos/acme/rocket/pulls/17".into(),
                r#"{"body":"{owner} @x"}"#.into()
            )]
        );
        assert!(
            edit(json!({ "kind": "body", "body": "x", "expected": "old" }))
                .unwrap_err()
                .contains("changed on Origin")
        );
        assert_eq!(
            edit(json!({ "kind": "label", "name": "bug", "add": true })).unwrap()[0].2,
            r#"{"labels":["bug"]}"#
        );
        assert_eq!(
            edit(json!({ "kind": "label", "name": "a b/{c}", "add": false })).unwrap()[0],
            (
                "DELETE".into(),
                "/repos/acme/rocket/pulls/17/labels/a%20b%2F%7Bc%7D".into(),
                String::new()
            )
        );
        assert_eq!(
            edit(json!({ "kind": "reviewer", "login": "grp_n2", "add": true })).unwrap()[0],
            (
                "POST".into(),
                "/repos/acme/rocket/pulls/17/requested_reviewers".into(),
                r#"{"reviewers":[{"group":{"id":"grp_n2"}}]}"#.into()
            )
        );
        assert_eq!(
            edit(json!({ "kind": "reviewer", "login": "user_z", "add": false })).unwrap()[0].0,
            "DELETE"
        );
        assert!(edit(json!({ "kind": "reviewer", "login": "jane", "add": true })).is_err());
        assert!(edit(json!({ "kind": "assignee", "login": "user_z", "add": true })).is_err());
        assert!(edit(json!({ "kind": "askCubic" })).is_err());
        assert_eq!(
            edit(json!({ "kind": "draft", "on": true })).unwrap()[0].2,
            r#"{"draft":true}"#
        );
        assert!(
            edit(json!({ "kind": "draft", "on": false }))
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            edit(json!({ "kind": "close", "on": true })).unwrap()[0].2,
            r#"{"state":"closed"}"#
        );
        assert!(edit(json!({ "kind": "close", "on": false })).is_err());
        let mut closed = pr.clone();
        closed["state"] = json!("closed");
        assert_eq!(
            calls(
                json!({ "kind": "close", "on": false }),
                &closed,
                &none,
                &none
            )
            .unwrap()[0]
                .2,
            r#"{"state":"open"}"#
        );
        closed["merged"] = json!(true);
        assert!(
            calls(
                json!({ "kind": "close", "on": false }),
                &closed,
                &none,
                &none
            )
            .is_err()
        );
    }

    #[test]
    fn reviews_only_the_version_that_was_seen() {
        let pr = pr();
        let review = |verdict: &str, body: &str, commit: &str| {
            calls(
                json!({ "kind": "review", "verdict": verdict, "body": body, "commit": commit }),
                &pr,
                &Value::Null,
                &Value::Null,
            )
        };
        assert_eq!(
            review("requestChanges", " Fix ", HEAD).unwrap()[0],
            (
                "POST".into(),
                "/repos/acme/rocket/pulls/17/reviews".into(),
                r#"{"body":"Fix","verdict":"request_changes","versionNumber":"3"}"#.into()
            )
        );
        assert_eq!(
            review("approve", "", HEAD).unwrap()[0].2,
            r#"{"verdict":"approve","versionNumber":"3"}"#
        );
        assert!(
            review("approve", "", "0123456789abcdef")
                .unwrap_err()
                .contains("pushed since")
        );
        assert!(review("comment", " ", HEAD).is_err());
        let mut moved = pr.clone();
        moved["version"]["headSha"] = json!("1111111111111111111111111111111111111111");
        let change: Change = serde_json::from_value(
            json!({ "kind": "review", "verdict": "approve", "body": "", "commit": HEAD }),
        )
        .unwrap();
        assert!(writes("/p", &change, &moved, &Value::Null, &Value::Null).is_err());
    }

    #[test]
    fn merges_only_what_lands_alone() {
        let pr = pr();
        let repository = json!({ "allowMergeCommit": true, "allowSquashMerge": false });
        let merge = |method: &str, commit: &str, mergeability: &Value| {
            calls(
                json!({ "kind": "merge", "method": method, "commit": commit, "bypass": true }),
                &pr,
                mergeability,
                &repository,
            )
        };
        assert_eq!(
            merge("merge", &HEAD[..12], &mergeable_now()).unwrap(),
            [(
                "POST".into(),
                "/repos/acme/rocket/pulls/17/merge".into(),
                format!(r#"{{"expectedHeadSha":"{HEAD}","mergeMethod":"merge"}}"#)
            )]
        );
        assert!(
            merge("squash", HEAD, &mergeable_now())
                .unwrap_err()
                .contains("doesn't allow")
        );
        assert!(
            merge("merge", "0123456789abcdef", &mergeable_now())
                .unwrap_err()
                .contains("pushed since")
        );
        let mut stack = mergeable_now();
        stack["evaluatedPullRequests"] = json!([{ "number": "16" }, { "number": "17" }]);
        assert!(
            merge("merge", HEAD, &stack)
                .unwrap_err()
                .contains("stacked on")
        );
        let blocked = json!({ "verdict": "blocked", "evaluatedPullRequests": [{}], "blockers": [{ "kind": "required_approvals" }] });
        // `bypass` never gets past a blocker.
        assert!(
            merge("merge", HEAD, &blocked)
                .unwrap_err()
                .contains("approvals")
        );
        assert!(
            merge("merge", HEAD, &Value::Null)
                .unwrap_err()
                .contains("still checking")
        );
    }

    #[test]
    fn passes_paths_and_bodies_without_flags() {
        let request = Request::send(
            "POST",
            "/repos/acme/rocket/pulls/17/reviews".into(),
            json!({}),
        );
        assert_eq!(
            request.args(),
            [
                "api",
                "/repos/acme/rocket/pulls/17/reviews",
                "--method=POST",
                "--input=-"
            ]
        );
        assert_eq!(
            Request::get("/namespaces".into()).args(),
            ["api", "/namespaces", "--method=GET"]
        );
        assert_eq!(
            parent_path(&pr()).as_deref(),
            Some("/repos/acme/rocket/pulls/16")
        );
        let mut hostile = pr();
        hostile["stack"]["parentPullRequest"]["repository"]["owner"]["slug"] = json!("{owner}");
        assert_eq!(parent_path(&hostile), None);
    }

    #[test]
    #[ignore = "asks Origin with the account origin is signed in to here, and only reads"]
    fn live_origin() {
        let inbox = inbox().unwrap();
        println!(
            "{}: {} to review, {} mine, {} closed, {:?}",
            inbox.login,
            inbox.review.len(),
            inbox.mine.len(),
            inbox.closed.len(),
            inbox.notice
        );
        let Ok(url) = std::env::var("RCODE_ORIGIN_URL") else {
            return;
        };
        let Ok(Link::Origin(link)) = Link::parse(&url) else {
            panic!("RCODE_ORIGIN_URL isn't an Origin link");
        };
        let pr = detail(&link).unwrap();
        println!(
            "{} {} {} files, {:?}",
            pr.title,
            pr.state,
            pr.files.len(),
            pr.merging.status
        );
        println!("diff: {} bytes", diff(&link).unwrap().len());
    }

    #[test]
    fn comments_with_and_without_files() {
        let none = Value::Null;
        let change = json!({ "kind": "comment", "body": "Hi" });
        assert_eq!(
            calls(change, &none, &none, &none).unwrap(),
            [(
                "POST".into(),
                "/repos/acme/rocket/pulls/17/comments".into(),
                r#"{"body":"Hi"}"#.into()
            )]
        );
        let link = OriginLink {
            org: "acme".into(),
            name: "rocket".into(),
            number: 17,
        };
        let file = NewFile {
            path: "/data/shot #1.png".into(),
            name: "shot #1.png".into(),
            mime: "image/png".into(),
        };
        let args = |has_body| comment_args(&link, has_body, std::slice::from_ref(&file)).join(" ");
        assert_eq!(
            args(true),
            "pr comment 17 --repo=acme/rocket --body-file=- --attach=/data/shot #1.png"
        );
        assert!(!args(false).contains("--body-file"));
    }

    #[test]
    fn comments_on_lines_and_answers() {
        let pr = pr();
        let none = Value::Null;
        let edit = |change: Value| calls(change, &pr, &none, &none);
        let sent = edit(json!({
            "kind": "review", "verdict": "comment", "body": "", "commit": HEAD,
            "comments": [
                {
                    "path": "a.rs", "body": "Why?",
                    "start": { "kind": "added", "old": 2, "new": 4 },
                    "end": { "kind": "added", "old": 2, "new": 6 },
                },
                {
                    "path": "a.rs", "oldPath": "b.rs", "body": "Gone",
                    "start": { "kind": "context", "old": 1, "new": 1 },
                    "end": { "kind": "removed", "old": 2, "new": 2 },
                },
            ],
        }))
        .unwrap();
        let body: Value = serde_json::from_str(&sent[0].2).unwrap();
        assert_eq!(
            body["comments"],
            json!([
                { "body": "Why?", "inline": { "path": "a.rs", "side": "right", "startLine": 4, "endLine": 6 } },
                { "body": "Gone", "inline": { "path": "b.rs", "side": "left", "startLine": 2, "endLine": 2 } },
            ])
        );
        assert_eq!(
            edit(json!({ "kind": "reply", "thread": "thr_1", "body": "Ok" })).unwrap()[0].2,
            r#"{"body":"Ok","threadId":"thr_1"}"#
        );
        assert_eq!(
            edit(json!({ "kind": "resolve", "thread": "thr_1", "on": false })).unwrap()[0],
            (
                "PATCH".into(),
                "/repos/acme/rocket/pulls/threads/thr_1".into(),
                r#"{"resolved":false}"#.into()
            )
        );
        assert!(edit(json!({ "kind": "reply", "thread": "-x", "body": "Ok" })).is_err());
    }
}
