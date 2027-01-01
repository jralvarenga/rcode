//! GitLab merge requests, through `glab api` on gitlab.com or a self-managed
//! instance. The instance is always named with `--hostname`, and only one glab
//! is signed in to is ever asked, since links come from agents' replies.
//! Bodies go in as JSON on stdin (`--input -`), so glab never reads a value as
//! a file (`@…`) or a placeholder (`:id`).
use super::link::{GitlabLink, Link, is_hostname};
use super::{
    Attaches, COMMENTS_GO_APART, Change, ChangedFile, Check, Cli, Commit, Event, Found, Host, Job,
    LISTED, LISTED_CLOSED, Label, LineComment, LineComments, LineKind, Merging, Method, NewFile,
    Person, Position, PullRequestChoices, PullRequestDetail, PullRequestInbox, PullRequestSummary,
    Reviewer, StackedOn, Supports, Thread, ThreadComment, Verdict, bounded, collect_found,
    count_lines, cut_diff, encode, files, first_list_only, is_commit, is_same_text, optional, pick,
    read_all, reply_text, same_commit, signed_in, text, wanted_number,
};
use crate::accounts::HostId;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use std::collections::{HashMap, HashSet};

const CLI: Cli = Cli {
    binary: "glab",
    host: Host::Gitlab,
};

const SUPPORTS: Supports = Supports {
    labels: true,
    assignees: true,
    reviewers: true,
    drafts: true,
    reopen: true,
    approve: true,
    // GitLab's REST API has no call that requests changes.
    request_changes: false,
    comment: true,
    cubic: false,
    line_comments: LineComments::Apart,
    line_ranges: true,
    check_logs: false,
    rerun: false,
    auto_merge: false,
    viewed_files: false,
};

/// The most pages of changed files read, 100 files each.
const MAX_DIFF_PAGES: usize = 10;
/// GitLab's Developer role, the first that may change others' merge requests.
const DEVELOPER: i64 = 30;

/// One call to GitLab's REST API.
#[derive(Debug, PartialEq)]
struct Request {
    method: &'static str,
    endpoint: String,
    body: Option<Value>,
}

impl Request {
    fn get(endpoint: String) -> Self {
        Self {
            method: "GET",
            endpoint,
            body: None,
        }
    }

    fn send(method: &'static str, endpoint: String, body: Value) -> Self {
        Self {
            method,
            endpoint,
            body: Some(body),
        }
    }

    /// glab's arguments. The endpoint is built by rcode from checked parts, and
    /// the body goes on stdin.
    fn args(&self, hostname: &str) -> Vec<String> {
        let mut args = vec![
            "api".to_owned(),
            self.endpoint.clone(),
            "--hostname".to_owned(),
            hostname.to_owned(),
            "--method".to_owned(),
            self.method.to_owned(),
        ];
        if self.body.is_some() {
            // GitLab only reads a body it's told is JSON, and one it doesn't
            // read would merge or approve without the commit it names.
            args.extend(
                ["--input", "-", "--header", "Content-Type: application/json"].map(str::to_owned),
            );
        }
        args
    }
}

/// Asks one instance, after checking glab is signed in to it.
struct Instance {
    hostname: String,
}

impl Instance {
    fn new(hostname: &str) -> Result<Self, String> {
        if !is_hostname(hostname) {
            return Err("That isn't a GitLab instance.".into());
        }
        let signed_in = signed_in(HostId::Gitlab);
        if !signed_in.iter().any(|(name, _)| name == hostname) {
            return Err(if hostname == "gitlab.com" {
                "Sign in to GitLab in Settings → Accounts.".into()
            } else {
                format!("Sign in to GitLab at {hostname} in Settings → Accounts first.")
            });
        }
        Ok(Self {
            hostname: hostname.to_owned(),
        })
    }

    fn get(&self, endpoint: String) -> Result<Value, String> {
        CLI.read_json(&Request::get(endpoint).args(&self.hostname))
    }

    fn get_text(&self, endpoint: String) -> Result<String, String> {
        CLI.read(&Request::get(endpoint).args(&self.hostname))
    }

    /// Every page of a list, up to `pages` of 100.
    fn get_pages(&self, endpoint: &str, pages: usize) -> Result<Value, String> {
        let mut rows = Vec::new();
        for page in 1..=pages {
            let joiner = if endpoint.contains('?') { '&' } else { '?' };
            let mut answer = self.get(format!("{endpoint}{joiner}per_page=100&page={page}"))?;
            let Some(batch) = answer.as_array_mut() else {
                return Err("GitLab couldn't be read.".into());
            };
            let more = batch.len() == 100;
            rows.append(batch);
            if !more {
                break;
            }
        }
        Ok(Value::Array(rows))
    }

    fn write(&self, request: &Request) -> Result<(), String> {
        let input = request.body.as_ref().map(Value::to_string);
        CLI.write(&request.args(&self.hostname), input.as_deref())
            .map(|_| ())
    }
}

fn project_path(link: &GitlabLink) -> String {
    format!("projects/{}", encode(&link.project))
}

fn merge_request_path(link: &GitlabLink) -> String {
    format!("{}/merge_requests/{}", project_path(link), link.number)
}

pub(super) fn inbox(hostname: &str) -> Result<PullRequestInbox, String> {
    let instance = Instance::new(hostname)?;
    let me = instance.get("user".into())?;
    let login = me["username"]
        .as_str()
        .ok_or("GitLab couldn't be read.")?
        .to_owned();
    let list = |filter: String, first: usize| {
        format!("merge_requests?{filter}&order_by=updated_at&sort=desc&per_page={first}")
    };
    let user = encode(&login);
    let queries = [
        list(
            format!("scope=all&state=opened&reviewer_username={user}"),
            LISTED,
        ),
        list("scope=created_by_me&state=opened".into(), LISTED),
        list("scope=assigned_to_me&state=opened".into(), LISTED),
        list("scope=created_by_me&state=merged".into(), LISTED_CLOSED),
        list("scope=created_by_me&state=closed".into(), LISTED_CLOSED),
        list(
            format!("scope=all&state=merged&reviewer_username={user}"),
            LISTED_CLOSED,
        ),
    ];
    let instance = &instance;
    let lists = read_all(
        Host::Gitlab,
        queries
            .into_iter()
            .map(|query| Box::new(move || instance.get(query)) as Job<_>)
            .collect(),
    )
    .into_iter()
    .collect::<Result<Vec<_>, _>>()?;
    Ok(parse_inbox(login, &lists))
}

/// The lists in the order `inbox` asks for them.
fn parse_inbox(login: String, lists: &[Value]) -> PullRequestInbox {
    let read = |index: usize| -> Vec<PullRequestSummary> {
        lists
            .get(index)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(summary)
            .collect()
    };
    let mut seen = HashSet::new();
    let review = first_list_only(&mut seen, read(0), LISTED);
    let mine = first_list_only(&mut seen, read(1), LISTED);
    let assigned = first_list_only(&mut seen, read(2), LISTED);
    let closed = first_list_only(
        &mut seen,
        [read(3), read(4), read(5)].concat(),
        LISTED_CLOSED,
    );
    PullRequestInbox {
        login,
        notice: None,
        review,
        mine,
        assigned,
        // GitLab can't list what an account took part in.
        watching: Vec::new(),
        closed,
    }
}

pub(super) fn preview(link: &GitlabLink) -> Result<PullRequestSummary, String> {
    let instance = Instance::new(&link.hostname)?;
    summary(&instance.get(merge_request_path(link))?)
        .ok_or_else(|| "GitLab doesn't know that merge request.".into())
}

fn person(user: &Value) -> Option<Person> {
    Some(Person {
        login: user["username"].as_str()?.to_owned(),
        id: None,
        avatar_url: optional(&user["avatar_url"]),
        is_bot: user["bot"] == true,
    })
}

fn state(mr: &Value) -> &'static str {
    match mr["state"].as_str() {
        Some("merged") => "merged",
        Some("closed" | "locked") => "closed",
        _ if mr["draft"] == true || mr["work_in_progress"] == true => "draft",
        _ => "open",
    }
}

/// `group/app`, from `group/app!17`.
fn repository(mr: &Value) -> String {
    let full = text(&mr["references"]["full"]);
    full.rsplit_once('!')
        .map_or(full.clone(), |(path, _)| path.to_owned())
}

/// Whether it merges without conflicts, while it's open.
fn mergeable(mr: &Value) -> Option<String> {
    if !matches!(mr["state"].as_str(), Some("opened")) {
        return None;
    }
    if mr["has_conflicts"] == true {
        return Some("conflicting".into());
    }
    match mr["detailed_merge_status"].as_str() {
        Some("checking" | "unchecked" | "preparing" | "approvals_syncing") | None => {
            Some("unknown".into())
        }
        Some("conflict") => Some("conflicting".into()),
        Some(_) => Some("mergeable".into()),
    }
}

fn summary(mr: &Value) -> Option<PullRequestSummary> {
    Some(PullRequestSummary {
        host: Host::Gitlab,
        number: mr["iid"].as_i64()?,
        title: text(&mr["title"]),
        // Read like any link, and only kept when it's a merge request's.
        url: match Link::parse(mr["web_url"].as_str()?) {
            Ok(Link::Gitlab(link)) => link.url(),
            _ => return None,
        },
        state: state(mr),
        repository: repository(mr),
        author: person(&mr["author"]),
        body: text(&mr["description"]),
        created_at: text(&mr["created_at"]),
        updated_at: text(&mr["updated_at"]),
        merged_at: optional(&mr["merged_at"]),
        closed_at: optional(&mr["closed_at"]),
        // Lists don't count lines or files.
        additions: None,
        deletions: None,
        changed_files: None,
        base_ref: text(&mr["target_branch"]),
        head_ref: text(&mr["source_branch"]),
        head_sha: text(&mr["sha"]),
        is_fork: mr["source_project_id"].is_i64()
            && mr["source_project_id"] != mr["target_project_id"],
        review_decision: None,
        mergeable: mergeable(mr),
        checks: match mr["head_pipeline"]["status"].as_str() {
            Some("success") => Some("passing"),
            Some("failed") => Some("failing"),
            Some("canceled" | "skipped" | "manual") | None => None,
            Some(_) => Some("pending"),
        },
    })
}

/// Everything one merge request page shows, as GitLab answered it.
#[derive(Default)]
struct Parts {
    mr: Value,
    project: Value,
    me: Value,
    discussions: Value,
    commits: Value,
    diffs: Value,
    approvals: Value,
    reviewers: Value,
    labels: Value,
    jobs: Value,
    statuses: Value,
    parents: Value,
}

pub(super) fn detail(link: &GitlabLink) -> Result<PullRequestDetail, String> {
    let instance = Instance::new(&link.hostname)?;
    let base = merge_request_path(link);
    let project = project_path(link);
    let instance = &instance;
    let get = |endpoint: String| -> Job<Result<Value, String>> {
        Box::new(move || instance.get(endpoint))
    };
    let pages = |endpoint: String, count: usize| -> Job<Result<Value, String>> {
        Box::new(move || instance.get_pages(&endpoint, count))
    };
    let mut answers = read_all(
        Host::Gitlab,
        vec![
            get(base.clone()),
            get(project.clone()),
            get("user".into()),
            pages(format!("{base}/discussions"), 5),
            get(format!("{base}/commits?per_page=100")),
            pages(format!("{base}/diffs"), MAX_DIFF_PAGES),
            get(format!("{base}/approvals")),
            get(format!("{base}/reviewers")),
            pages(format!("{project}/labels"), 3),
        ],
    )
    .into_iter();
    let mut next = || {
        answers
            .next()
            .unwrap_or_else(|| Err("GitLab didn't answer.".into()))
    };
    let mut parts = Parts {
        mr: next()?,
        project: next()?,
        me: next()?,
        discussions: next()?,
        commits: next()?,
        diffs: next()?,
        approvals: next()?,
        reviewers: next()?,
        // Colors only: without them a label is still shown.
        labels: next().unwrap_or_default(),
        ..Parts::default()
    };
    let sha = text(&parts.mr["sha"]);
    let pipeline = parts.mr["head_pipeline"]["id"].as_i64();
    let target = text(&parts.mr["target_branch"]);
    let trunk = text(&parts.project["default_branch"]);
    let mut later: Vec<Job<Result<Value, String>>> = Vec::new();
    later.push(match pipeline {
        Some(id) => get(format!("{project}/pipelines/{id}/jobs?per_page=100")),
        None => Box::new(|| Ok(Value::Null)),
    });
    later.push(if is_commit(&sha) {
        get(format!(
            "{project}/repository/commits/{sha}/statuses?per_page=100"
        ))
    } else {
        Box::new(|| Ok(Value::Null))
    });
    later.push(if !target.is_empty() && target != trunk {
        get(format!(
            "{project}/merge_requests?state=opened&source_branch={}&per_page=5",
            encode(&target)
        ))
    } else {
        Box::new(|| Ok(Value::Null))
    });
    let mut later = read_all(Host::Gitlab, later).into_iter();
    // A pipeline or a stack that can't be read leaves its part empty.
    let mut optional = || later.next().and_then(Result::ok).unwrap_or_default();
    parts.jobs = optional();
    parts.statuses = optional();
    parts.parents = optional();
    parse_detail(&parts)
}

fn access_level(project: &Value) -> i64 {
    let permissions = &project["permissions"];
    [
        &permissions["project_access"]["access_level"],
        &permissions["group_access"]["access_level"],
    ]
    .iter()
    .filter_map(|level| level.as_i64())
    .max()
    .unwrap_or(0)
}

fn parse_detail(parts: &Parts) -> Result<PullRequestDetail, String> {
    let mr = &parts.mr;
    let number = mr["iid"]
        .as_i64()
        .ok_or("GitLab doesn't know that merge request.")?;
    let project = &parts.project;
    let state = state(mr);
    let trunk = optional(&project["default_branch"]);

    let commits: Vec<Commit> = parts
        .commits
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|commit| {
            Some(Commit {
                sha: commit["id"].as_str()?.to_owned(),
                headline: text(&commit["title"]),
                at: text(&commit["committed_date"]),
                author: Person {
                    login: text(&commit["author_name"]),
                    id: None,
                    avatar_url: None,
                    is_bot: false,
                },
            })
        })
        .collect();

    let files: Vec<ChangedFile> = parts
        .diffs
        .as_array()
        .into_iter()
        .flatten()
        .map(|diff| {
            let (additions, deletions) = count_lines(diff["diff"].as_str().unwrap_or_default());
            ChangedFile {
                viewed: None,
                path: diff["new_path"]
                    .as_str()
                    .or(diff["old_path"].as_str())
                    .unwrap_or_default()
                    .to_owned(),
                additions,
                deletions,
                change: if diff["new_file"] == true {
                    "added"
                } else if diff["deleted_file"] == true {
                    "deleted"
                } else if diff["renamed_file"] == true {
                    "renamed"
                } else {
                    "modified"
                }
                .into(),
            }
        })
        .collect();

    let (timeline, threads) =
        read_discussions(&parts.discussions, &text(&mr["diff_refs"]["head_sha"]));
    let reviewers = read_reviewers(&parts.reviewers);
    let me = parts.me["id"].as_i64();
    let is_mine = me.is_some() && mr["author"]["id"].as_i64() == me;
    let can_change = is_mine || access_level(project) >= DEVELOPER;
    let checks = read_checks(
        &parts.jobs,
        &parts.statuses,
        project["only_allow_merge_if_pipeline_succeeds"] == true,
    );
    let colors: HashMap<&str, String> = parts
        .labels
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|label| {
            Some((
                label["name"].as_str()?,
                text(&label["color"]).trim_start_matches('#').to_lowercase(),
            ))
        })
        .collect();
    let labels = mr["labels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|label| {
            // A merge request read with label details has objects, else names.
            let name = label.as_str().or(label["name"].as_str())?;
            Some(Label {
                name: name.to_owned(),
                color: label["color"]
                    .as_str()
                    .map(|color| color.trim_start_matches('#').to_lowercase())
                    .or_else(|| colors.get(name).cloned())
                    .unwrap_or_default(),
            })
        })
        .collect();
    let additions = Some(files.iter().map(|file| file.additions).sum());
    let deletions = Some(files.iter().map(|file| file.deletions).sum());
    let changed_files = mr["changes_count"]
        .as_str()
        .and_then(|count| count.parse().ok())
        .unwrap_or(files.len() as i64);
    let stacked_on = parts
        .parents
        .as_array()
        .into_iter()
        .flatten()
        .find(|parent| parent["state"] == "opened" && parent["iid"].as_i64() != Some(number))
        .and_then(|parent| {
            Some(StackedOn {
                number: parent["iid"].as_i64()?,
                title: text(&parent["title"]),
                url: parent["web_url"].as_str()?.to_owned(),
                state: self::state(parent),
            })
        });
    let base_ref = text(&mr["target_branch"]);
    Ok(PullRequestDetail {
        host: Host::Gitlab,
        number,
        title: text(&mr["title"]),
        url: text(&mr["web_url"]),
        state,
        body: text(&mr["description"]),
        repository: repository(mr),
        author: person(&mr["author"]),
        created_at: text(&mr["created_at"]),
        updated_at: text(&mr["updated_at"]),
        merged_at: optional(&mr["merged_at"]),
        closed_at: optional(&mr["closed_at"]),
        additions,
        deletions,
        changed_files,
        head_ref: text(&mr["source_branch"]),
        head_sha: text(&mr["sha"]),
        review_decision: review_decision(&parts.approvals, &parts.reviewers),
        mergeable: mergeable(mr),
        merging: read_merging(mr, project, &parts.approvals, &checks),
        commit_count: commits.len() as i64,
        commits,
        checks,
        reviewers,
        timeline,
        threads,
        files,
        labels,
        assignees: mr["assignees"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(person)
            .collect(),
        stacked_on: if trunk.as_deref() == Some(base_ref.as_str()) {
            None
        } else {
            stacked_on
        },
        base_ref,
        trunk,
        supports: SUPPORTS,
        // Any member can still comment on a locked one.
        can_comment: mr["discussion_locked"] != true || access_level(project) > 0,
        attaches: Attaches::Anything,
        can_edit: can_change,
        can_close: can_change && matches!(state, "open" | "draft"),
        can_reopen: can_change && state == "closed",
        can_manage: access_level(project) >= DEVELOPER,
        is_mine,
        can_rerun: false,
    })
}

/// Comments and approvals for the conversation, and threads on lines.
fn read_discussions(discussions: &Value, head: &str) -> (Vec<Event>, Vec<Thread>) {
    let mut timeline = Vec::new();
    let mut threads = Vec::new();
    for discussion in discussions.as_array().into_iter().flatten() {
        let notes: Vec<&Value> = discussion["notes"]
            .as_array()
            .into_iter()
            .flatten()
            .collect();
        let Some(first) = notes.first() else {
            continue;
        };
        let position = &first["position"];
        if first["type"] == "DiffNote" && position.is_object() {
            let comments: Vec<ThreadComment> = notes
                .iter()
                .filter(|note| note["system"] != true)
                .map(|note| ThreadComment {
                    id: note["id"].to_string(),
                    person: person(&note["author"]),
                    body: text(&note["body"]),
                    at: text(&note["created_at"]),
                })
                .collect();
            let resolvable: Vec<_> = notes
                .iter()
                .filter(|note| note["resolvable"] == true)
                .collect();
            let new_line = position["new_line"].as_i64();
            let seen_at = text(&position["head_sha"]);
            threads.push(Thread {
                id: text(&discussion["id"]),
                path: position["new_path"]
                    .as_str()
                    .or(position["old_path"].as_str())
                    .unwrap_or_default()
                    .to_owned(),
                line: new_line.or(position["old_line"].as_i64()),
                side: if new_line.is_some() {
                    "additions"
                } else {
                    "deletions"
                },
                resolved: !resolvable.is_empty()
                    && resolvable.iter().all(|note| note["resolved"] == true),
                // Written on a version of the diff that a push replaced.
                outdated: !seen_at.is_empty() && !head.is_empty() && seen_at != head,
                can_reply: true,
                can_resolve: !resolvable.is_empty(),
                comment_count: comments.len(),
                comments,
            });
            continue;
        }
        for note in notes {
            let at = text(&note["created_at"]);
            if note["system"] == true {
                // Approvals are only system notes.
                let state = match note["body"].as_str().map(str::trim) {
                    Some("approved this merge request") => "approved",
                    Some("requested changes") => "changes_requested",
                    Some("unapproved this merge request") => "dismissed",
                    _ => continue,
                };
                timeline.push(Event {
                    id: note["id"].to_string(),
                    kind: "review",
                    person: person(&note["author"]),
                    state: Some(state.into()),
                    body: String::new(),
                    at,
                });
                continue;
            }
            timeline.push(Event {
                id: note["id"].to_string(),
                kind: "comment",
                person: person(&note["author"]),
                state: None,
                body: text(&note["body"]),
                at,
            });
        }
    }
    timeline.sort_by(|a, b| a.at.cmp(&b.at));
    (timeline, threads)
}

fn read_reviewers(reviewers: &Value) -> Vec<Reviewer> {
    reviewers
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|reviewer| {
            Some(Reviewer {
                person: person(&reviewer["user"])?,
                state: match reviewer["state"].as_str() {
                    Some("approved") => "approved",
                    Some("requested_changes") => "changes_requested",
                    Some("reviewed") => "commented",
                    Some("unapproved") => "dismissed",
                    _ => "requested",
                }
                .into(),
                members: Vec::new(),
                more_members: 0,
            })
        })
        .collect()
}

fn review_decision(approvals: &Value, reviewers: &Value) -> Option<String> {
    let requested_changes = reviewers
        .as_array()
        .into_iter()
        .flatten()
        .any(|reviewer| reviewer["state"] == "requested_changes");
    if requested_changes {
        return Some("changes_requested".into());
    }
    let required = approvals["approvals_required"].as_i64().unwrap_or(0);
    let approved = approvals["approved_by"]
        .as_array()
        .is_some_and(|list| !list.is_empty());
    if required > 0 {
        let met = approvals["approvals_left"].as_i64() == Some(0) || approvals["approved"] == true;
        return Some(if met { "approved" } else { "review_required" }.into());
    }
    approved.then(|| "approved".into())
}

/// `detailed_merge_status`, as GitHub's `mergeStateStatus`.
fn merge_status(mr: &Value) -> &'static str {
    match mr["detailed_merge_status"].as_str() {
        Some("mergeable") => "clean",
        Some("conflict" | "broken_status") => "dirty",
        Some("need_rebase") => "behind",
        Some("draft_status") => "draft",
        Some("checking" | "unchecked" | "preparing" | "approvals_syncing" | "not_open") | None => {
            "unknown"
        }
        Some(_) => "blocked",
    }
}

fn read_merging(mr: &Value, project: &Value, approvals: &Value, checks: &[Check]) -> Merging {
    let base = match project["merge_method"].as_str() {
        Some("merge" | "rebase_merge") => Some(Method::Merge),
        Some("ff") => Some(Method::Rebase),
        _ => None,
    };
    let squash = project["squash_option"].as_str();
    let methods: Vec<Method> = match (base, squash) {
        (None, _) => Vec::new(),
        (Some(_), Some("always")) => vec![Method::Squash],
        (Some(base), Some("never")) => vec![base],
        (Some(base), _) => vec![base, Method::Squash],
    };
    let default_method = match squash {
        Some("always" | "default_on") if base.is_some() => Some(Method::Squash),
        _ => base,
    };
    let mut status = merge_status(mr);
    if status == "clean" && checks.iter().any(|check| check.status == "failed") {
        status = "unstable";
    }
    Merging {
        auto_merge: None,
        can_auto_merge: false,
        can_cancel_auto_merge: false,
        status: status.into(),
        methods,
        default_method,
        required_approvals: approvals["approvals_required"].as_i64().unwrap_or(0),
        can_merge: mr["user"]["can_merge"] == true,
        can_bypass: false,
    }
}

/// The head pipeline's jobs, then any other CI that reported on the commit.
fn read_checks(jobs: &Value, statuses: &Value, pipeline_required: bool) -> Vec<Check> {
    let status = |row: &Value| match row["status"].as_str() {
        Some("success") => "passed",
        Some("running") => "running",
        // A job allowed to fail doesn't fail the pipeline.
        Some("failed") if row["allow_failure"] == true => "skipped",
        Some("failed") => "failed",
        Some("canceled" | "canceling") => "cancelled",
        Some("skipped" | "manual") => "skipped",
        _ => "queued",
    };
    let mut checks: Vec<Check> = Vec::new();
    for job in jobs.as_array().into_iter().flatten() {
        let Some(name) = job["name"].as_str() else {
            continue;
        };
        checks.push(Check {
            has_log: false,
            name: name.to_owned(),
            workflow: optional(&job["stage"]),
            status: status(job),
            url: optional(&job["web_url"]),
            started_at: optional(&job["started_at"]),
            completed_at: optional(&job["finished_at"]),
            is_required: pipeline_required && job["allow_failure"] != true,
        });
    }
    let mut rows: Vec<&Value> = statuses.as_array().into_iter().flatten().collect();
    // The latest of each name wins.
    rows.sort_by_key(|row| std::cmp::Reverse(row["id"].as_i64().unwrap_or_default()));
    let mut named: HashSet<String> = checks.iter().map(|check| check.name.clone()).collect();
    for row in rows {
        let Some(name) = row["name"].as_str() else {
            continue;
        };
        if !named.insert(name.to_owned()) {
            continue;
        }
        checks.push(Check {
            has_log: false,
            name: name.to_owned(),
            workflow: None,
            status: status(row),
            url: optional(&row["target_url"]),
            started_at: optional(&row["started_at"]),
            completed_at: optional(&row["finished_at"]),
            is_required: false,
        });
    }
    checks
}

pub(super) fn diff(link: &GitlabLink) -> Result<String, String> {
    let instance = Instance::new(&link.hostname)?;
    cut_diff(instance.get_text(format!("{}/raw_diffs", merge_request_path(link)))?)
}

pub(super) fn choices(link: &GitlabLink) -> Result<PullRequestChoices, String> {
    let instance = Instance::new(&link.hostname)?;
    let project = project_path(link);
    let instance = &instance;
    let mut answers = read_all(
        Host::Gitlab,
        vec![
            Box::new(|| instance.get(format!("{project}/members/all?per_page=100"))),
            Box::new(|| instance.get(format!("{project}/labels?per_page=100"))),
        ],
    )
    .into_iter();
    let people = answers
        .next()
        .unwrap_or_else(|| Err("GitLab didn't answer.".into()))?;
    let labels = answers
        .next()
        .unwrap_or_else(|| Err("GitLab didn't answer.".into()))?;
    Ok(PullRequestChoices {
        people: people
            .as_array()
            .into_iter()
            .flatten()
            .filter(|member| {
                member["state"]
                    .as_str()
                    .is_none_or(|state| state == "active")
            })
            .filter_map(person)
            .collect(),
        labels: labels
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|label| {
                Some(Label {
                    name: label["name"].as_str()?.to_owned(),
                    color: text(&label["color"]).trim_start_matches('#').to_lowercase(),
                })
            })
            .collect(),
    })
}

/// What a change needs to know from GitLab before it's made.
#[derive(Default)]
struct Current {
    mr: Value,
    project: Value,
    /// The account a login names, for assignees and reviewers.
    user: Value,
}

pub(super) fn edit(link: &GitlabLink, change: &Change) -> Result<(), String> {
    let instance = Instance::new(&link.hostname)?;
    let base = merge_request_path(link);
    let mut current = Current::default();
    let needs_mr = !matches!(
        change,
        Change::Label { .. }
            | Change::Close { .. }
            | Change::AskCubic
            | Change::Comment { .. }
            | Change::Reply { .. }
            | Change::Resolve { .. }
    ) && !matches!(
        change,
        Change::Review {
            verdict: Verdict::Approve,
            ..
        }
    );
    if needs_mr {
        current.mr = instance.get(base.clone())?;
    }
    if matches!(change, Change::Merge { .. }) {
        current.project = instance.get(project_path(link))?;
    }
    if let Change::Assignee { login, .. } | Change::Reviewer { login, .. } = change {
        if !is_username(login) {
            return Err("That isn't a GitLab account.".into());
        }
        let found = instance.get(format!("users?username={}", encode(login)))?;
        current.user = found
            .as_array()
            .into_iter()
            .flatten()
            .find(|user| user["username"] == login.as_str())
            .cloned()
            .ok_or("GitLab doesn't know that account.")?;
    }
    for request in writes(&base, change, &current)? {
        instance.write(&request)?;
    }
    Ok(())
}

/// Comments with any files, which the project keeps.
pub(super) fn comment_with_files(
    link: &GitlabLink,
    url: &str,
    body: &str,
    files: &[NewFile],
) -> Result<(), String> {
    let instance = Instance::new(&link.hostname)?;
    let links = files::upload_all(url, files, |file| {
        let endpoint = format!("{}/uploads", project_path(link));
        let mut args = Request {
            method: "POST",
            endpoint,
            body: None,
        }
        .args(&instance.hostname);
        // The last form of a value: what follows `@` is the file's path.
        let staged = files::stage(std::slice::from_ref(file))?;
        let path = staged.files[0].path.display();
        args.extend(["--form".into(), format!("file=@{path}")]);
        let answer: Value = serde_json::from_str(&CLI.upload(&args, None)?).unwrap_or_default();
        // GitLab's own Markdown for it, which its pages can show.
        optional(&answer["markdown"]).ok_or_else(|| "GitLab didn't keep the file.".into())
    })?;
    let body = files::append(body, &links);
    edit(link, &Change::Comment { body })
}

/// The calls a change makes, in order, after checking what it was made from
/// still holds.
fn writes(base: &str, change: &Change, current: &Current) -> Result<Vec<Request>, String> {
    let mr = &current.mr;
    let update = |body: Value| Ok(vec![Request::send("PUT", base.to_owned(), body)]);
    match change {
        Change::Body { body, expected } => {
            if !is_same_text(&text(&mr["description"]), expected) {
                return Err(
                    "The description changed on GitLab while you were writing, so it wasn't saved."
                        .into(),
                );
            }
            update(json!({ "description": body }))
        }
        Change::Label { name, .. } if name.trim().is_empty() => {
            Err("That label has no name.".into())
        }
        // GitLab reads a comma as two labels.
        Change::Label { name, .. } if name.contains(',') => {
            Err("GitLab can't take a label with a comma in its name.".into())
        }
        Change::Label { name, add: true } => update(json!({ "add_labels": name })),
        Change::Label { name, add: false } => update(json!({ "remove_labels": name })),
        Change::Assignee { add, .. } => {
            update(json!({ "assignee_ids": people_after(&mr["assignees"], &current.user, *add)? }))
        }
        Change::Reviewer { add, .. } => {
            update(json!({ "reviewer_ids": people_after(&mr["reviewers"], &current.user, *add)? }))
        }
        Change::AskCubic => Err("cubic only reviews pull requests on GitHub.".into()),
        Change::Comment { body } => Ok(vec![Request::send(
            "POST",
            format!("{base}/notes"),
            json!({ "body": reply_text(body)? }),
        )]),
        Change::Review { comments, .. } if !comments.is_empty() => Err(COMMENTS_GO_APART.into()),
        Change::LineComment { comment, commit } => {
            if !is_commit(commit) {
                return Err("That isn't a commit.".into());
            }
            check_head(mr, commit)?;
            Ok(vec![Request::send(
                "POST",
                format!("{base}/discussions"),
                json!({ "body": comment.checked()?, "position": position(comment, &mr["diff_refs"])? }),
            )])
        }
        Change::Reply { thread, body } => Ok(vec![Request::send(
            "POST",
            format!("{base}/discussions/{}/notes", discussion_id(thread)?),
            json!({ "body": reply_text(body)? }),
        )]),
        Change::Resolve { thread, on } => Ok(vec![Request::send(
            "PUT",
            format!("{base}/discussions/{}", discussion_id(thread)?),
            json!({ "resolved": on }),
        )]),
        Change::Review {
            verdict,
            body,
            commit,
            ..
        } => {
            if !is_commit(commit) {
                return Err("That isn't a commit.".into());
            }
            let body = body.trim();
            let note = Request::send("POST", format!("{base}/notes"), json!({ "body": body }));
            match verdict {
                // GitLab refuses an approval when `sha` isn't the head anymore.
                Verdict::Approve => {
                    let mut calls = vec![Request::send(
                        "POST",
                        format!("{base}/approve"),
                        json!({ "sha": commit }),
                    )];
                    if !body.is_empty() {
                        calls.push(note);
                    }
                    Ok(calls)
                }
                Verdict::Comment if body.is_empty() => Err("Write something first.".into()),
                Verdict::Comment => {
                    check_head(mr, commit)?;
                    Ok(vec![note])
                }
                Verdict::RequestChanges => {
                    Err("GitLab doesn't let rcode request changes. Comment instead.".into())
                }
            }
        }
        Change::Draft { on } => {
            if mr["state"] != "opened" {
                return Err("Only an open merge request can change that.".into());
            }
            let title = text(&mr["title"]);
            let bare = without_draft(&title);
            let wanted = if *on {
                format!("Draft: {bare}")
            } else {
                bare.to_owned()
            };
            if wanted == title {
                return Ok(Vec::new());
            }
            update(json!({ "title": wanted }))
        }
        Change::Close { on } => {
            update(json!({ "state_event": if *on { "close" } else { "reopen" } }))
        }
        Change::Merge { method, commit, .. } => {
            if !is_commit(commit) {
                return Err("That isn't a commit.".into());
            }
            check_head(mr, commit)?;
            let project = &current.project;
            // A merge train lands other merge requests with this one.
            if project["merge_trains_enabled"] == true {
                return Err(
                    "This project merges through a merge train, which rcode doesn't start. Merge it on GitLab."
                        .into(),
                );
            }
            check_mergeable(mr)?;
            let allowed = read_merging(mr, project, &Value::Null, &[]).methods;
            if !allowed.contains(method) {
                return Err("The project doesn't allow that way of merging.".into());
            }
            Ok(vec![Request::send(
                "PUT",
                format!("{base}/merge"),
                json!({
                    // GitLab refuses when something was pushed since.
                    "sha": text(&mr["sha"]),
                    "squash": *method == Method::Squash,
                    // Never left to merge on its own later.
                    "auto_merge": false,
                    "merge_when_pipeline_succeeds": false,
                }),
            )])
        }
    }
}

/// A discussion's id, which GitLab makes of hex digits.
fn discussion_id(id: &str) -> Result<&str, String> {
    if is_commit(id) {
        Ok(id)
    } else {
        Err("That isn't a conversation.".into())
    }
}

/// Where a comment goes, as GitLab names lines: by both versions' numbers when
/// both have the line, and by the commits the diff is made of.
fn position(comment: &LineComment, refs: &Value) -> Result<Value, String> {
    let commits = ["base_sha", "head_sha", "start_sha"].map(|name| text(&refs[name]));
    if !commits.iter().all(|sha| is_commit(sha)) {
        return Err("GitLab is still working out the diff. Try again in a moment.".into());
    }
    let [base, head, start] = commits;
    let mut position = json!({
        "position_type": "text",
        "base_sha": base,
        "head_sha": head,
        "start_sha": start,
        "old_path": comment.old_path.as_deref().unwrap_or(&comment.path),
        "new_path": comment.path,
    });
    let number = |fields: &mut Value, at: Position| {
        if at.kind != LineKind::Added {
            fields["old_line"] = json!(at.old);
        }
        if at.kind != LineKind::Removed {
            fields["new_line"] = json!(at.new);
        }
    };
    number(&mut position, comment.end);
    if let Some(first) = comment.first() {
        let hash: String = Sha1::digest(comment.path.as_bytes())
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let end_of_range = |at: Position| {
            let mut fields = json!({
                "line_code": format!("{hash}_{}_{}", at.old, at.new),
                "type": match at.kind {
                    LineKind::Added => json!("new"),
                    LineKind::Removed => json!("old"),
                    LineKind::Context => Value::Null,
                },
            });
            number(&mut fields, at);
            fields
        };
        position["line_range"] = json!({
            "start": end_of_range(first),
            "end": end_of_range(comment.end),
        });
    }
    Ok(position)
}

/// Refuses when something was pushed since the person looked.
fn check_head(mr: &Value, commit: &str) -> Result<(), String> {
    if same_commit(&text(&mr["sha"]), commit) {
        Ok(())
    } else {
        Err("Something was pushed since you looked. Look at it again first.".into())
    }
}

fn check_mergeable(mr: &Value) -> Result<(), String> {
    if mr["state"] != "opened" {
        return Err("Only an open merge request can be merged.".into());
    }
    match mr["detailed_merge_status"].as_str() {
        Some("mergeable") => Ok(()),
        Some("conflict" | "broken_status") => {
            Err("The branch has conflicts, so it wasn't merged.".into())
        }
        Some("draft_status") => Err("It's still a draft, so it wasn't merged.".into()),
        Some("need_rebase") => {
            Err("The branch has to be rebased first, so it wasn't merged.".into())
        }
        Some("not_approved") => Err("It still needs approvals, so it wasn't merged.".into()),
        Some("discussions_not_resolved") => {
            Err("Some threads aren't resolved, so it wasn't merged.".into())
        }
        Some("ci_must_pass" | "ci_still_running") => {
            Err("Its pipeline has to pass first, so it wasn't merged.".into())
        }
        Some("requested_changes") => {
            Err("A reviewer asked for changes, so it wasn't merged.".into())
        }
        Some("checking" | "unchecked" | "preparing" | "approvals_syncing") | None => {
            Err("GitLab is still checking if it can merge. Try again in a moment.".into())
        }
        Some(_) => Err("The project's rules aren't met, so it wasn't merged.".into()),
    }
}

/// The ids of the people after adding or removing one.
fn people_after(people: &Value, user: &Value, add: bool) -> Result<Vec<i64>, String> {
    let id = user["id"]
        .as_i64()
        .ok_or("GitLab doesn't know that account.")?;
    let mut ids: Vec<i64> = people
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|person| person["id"].as_i64())
        .filter(|other| *other != id)
        .collect();
    if add {
        ids.push(id);
    }
    Ok(ids)
}

/// A title without the prefixes GitLab reads as a draft.
fn without_draft(title: &str) -> &str {
    let mut rest = title.trim_start();
    loop {
        let lower = rest.to_lowercase();
        let Some(prefix) = ["[draft]", "(draft)", "draft:"]
            .iter()
            .find(|prefix| lower.starts_with(*prefix))
        else {
            return rest;
        };
        rest = rest[prefix.len()..].trim_start();
    }
}

fn is_username(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= 255
        && !login.starts_with(['-', '.'])
        && login
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte))
}

/// The merge request a link leads to, for a chat.
pub(super) fn find(link: &GitlabLink, wanted: &str) -> Result<Option<Found>, String> {
    let instance = Instance::new(&link.hostname)?;
    let me = username(&link.hostname);
    let mr = instance.get(merge_request_path(link))?;
    Ok(found(wanted, &mr, me.as_deref()))
}

/// The merge request of each branch and `#n` of a project, for chats.
pub(super) fn find_in(
    hostname: &str,
    project: &str,
    wanted: &[String],
) -> Result<Vec<Found>, String> {
    let instance = Instance::new(hostname)?;
    let me = username(hostname);
    let me = me.as_deref();
    let base = format!("projects/{}", encode(project));
    let trunk = text(&instance.get(base.clone())?["default_branch"]);
    let instance = &instance;
    let answers = bounded(wanted, 4, |value| -> Result<Option<Found>, String> {
        if let Some(number) = wanted_number(value) {
            let mr = instance.get(format!("{base}/merge_requests/{number}"))?;
            return Ok(found(value, &mr, me));
        }
        // Merge requests out of the main branch aren't a chat's work.
        if *value == trunk {
            return Ok(None);
        }
        let list = instance.get(format!(
            "{base}/merge_requests?source_branch={}&state=all&order_by=created_at&sort=desc&per_page=20",
            encode(value)
        ))?;
        Ok(pick(
            list.as_array()
                .into_iter()
                .flatten()
                .filter_map(|mr| {
                    let found = found(value, mr, me)?;
                    let is_stranger =
                        mr["source_project_id"] != mr["target_project_id"] && !found.is_mine;
                    Some((found, is_stranger))
                })
                .collect(),
        ))
    });
    collect_found(answers)
}

/// The account glab is signed in with on an instance.
fn username(hostname: &str) -> Option<String> {
    signed_in(HostId::Gitlab)
        .into_iter()
        .find(|(name, _)| name == hostname)
        .and_then(|(_, login)| login)
}

fn found(wanted: &str, mr: &Value, me: Option<&str>) -> Option<Found> {
    Some(Found {
        wanted: wanted.to_owned(),
        summary: summary(mr)?,
        is_mine: me.is_some() && mr["author"]["username"].as_str() == me,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const MR: &str = include_str!("tests/gitlab-mr.json");
    const DISCUSSIONS: &str = include_str!("tests/gitlab-discussions.json");

    fn value(json: &str) -> Value {
        serde_json::from_str(json).unwrap()
    }

    fn parts() -> Parts {
        Parts {
            mr: value(MR),
            project: json!({
                "default_branch": "main", "merge_method": "merge", "squash_option": "default_on",
                "only_allow_merge_if_pipeline_succeeds": true,
                "permissions": { "project_access": null, "group_access": { "access_level": 30 } },
            }),
            me: json!({ "id": 99, "username": "rigo" }),
            discussions: value(DISCUSSIONS),
            commits: json!([
                { "id": "a7e272d6f71cfb12807c6419bbd8198a79b19431", "title": "Second", "committed_date": "2026-12-22T17:34:50.000+05:30", "author_name": "Arpit Gogia" },
                { "id": "900a9270f2f05e32ff5c3428fe3394cd16bee950", "title": "First", "committed_date": "2026-12-21T10:00:00.000+05:30", "author_name": "Arpit Gogia" },
            ]),
            diffs: json!([
                { "diff": "@@ -1,2 +1,3 @@\n-a\n+b\n+c\n", "new_path": "docs/a.md", "old_path": "docs/a.md", "new_file": false, "renamed_file": false, "deleted_file": false },
                { "diff": "@@ -0,0 +1 @@\n+new\n", "new_path": "b.go", "old_path": "b.go", "new_file": true, "renamed_file": false, "deleted_file": false },
                { "diff": "", "new_path": "big.lock", "old_path": "big.lock", "too_large": true, "new_file": false, "renamed_file": false, "deleted_file": true },
            ]),
            approvals: json!({ "approvals_required": 3, "approvals_left": 1, "approved": false,
                "approved_by": [{ "user": { "username": "GitLabDuo" } }] }),
            reviewers: json!([
                { "user": { "username": "GitLabDuo", "avatar_url": "https://a/duo", "bot": true }, "state": "approved" },
                { "user": { "username": "hbaker" }, "state": "unreviewed" },
            ]),
            labels: json!([{ "name": "type::feature", "color": "#428BCA" }]),
            jobs: json!([
                { "name": "lint", "stage": "test", "status": "failed", "allow_failure": true, "web_url": "https://gitlab.com/j/1" },
                { "name": "unit", "stage": "test", "status": "running", "allow_failure": false, "started_at": "s" },
            ]),
            statuses: json!([
                { "id": 1, "name": "unit", "status": "success" },
                { "id": 2, "name": "danger", "status": "failed", "target_url": "https://ci/2" },
                { "id": 3, "name": "danger", "status": "success", "target_url": "https://ci/3" },
            ]),
            parents: Value::Null,
        }
    }

    #[test]
    fn reads_a_merge_request() {
        let pr = parse_detail(&parts()).unwrap();
        assert_eq!(pr.host, Host::Gitlab);
        assert_eq!((pr.number, pr.state), (4698, "open"));
        assert_eq!(pr.repository, "gitlab-org/cli");
        assert_eq!(
            pr.url,
            "https://gitlab.com/gitlab-org/cli/-/merge_requests/4698"
        );
        assert_eq!(pr.author.as_ref().unwrap().login, "arpitgogia");
        assert_eq!(pr.author.as_ref().unwrap().id, None);
        assert_eq!(
            (pr.base_ref.as_str(), pr.head_ref.as_str()),
            ("main", "df-upstream-proxy-from-pnpm-config")
        );
        // Counted from the patches, and the file count from GitLab.
        assert_eq!(
            (pr.additions, pr.deletions, pr.changed_files),
            (Some(3), Some(1), 18)
        );
        let files: Vec<_> = pr
            .files
            .iter()
            .map(|f| (f.path.as_str(), f.change.as_str()))
            .collect();
        assert_eq!(
            files,
            [
                ("docs/a.md", "modified"),
                ("b.go", "added"),
                ("big.lock", "deleted")
            ]
        );
        assert_eq!(pr.commits[0].headline, "Second");
        assert_eq!(pr.commit_count, 2);
        assert_eq!(pr.review_decision.as_deref(), Some("review_required"));
        let reviewers: Vec<_> = pr
            .reviewers
            .iter()
            .map(|r| (r.person.login.as_str(), r.state.as_str()))
            .collect();
        assert_eq!(
            reviewers,
            [("GitLabDuo", "approved"), ("hbaker", "requested")]
        );
        assert!(pr.reviewers[0].person.is_bot);
        let checks: Vec<_> = pr
            .checks
            .iter()
            .map(|c| (c.name.as_str(), c.status, c.is_required))
            .collect();
        assert_eq!(
            checks,
            [
                ("lint", "skipped", false),
                ("unit", "running", true),
                ("danger", "passed", false)
            ]
        );
        assert_eq!(pr.labels[0].name, "type::feature");
        assert_eq!(pr.labels[0].color, "428bca");
        assert_eq!(pr.labels[1].color, "");
        assert_eq!(pr.assignees[0].login, "arpitgogia");
        assert_eq!(pr.trunk.as_deref(), Some("main"));
        assert_eq!(pr.stacked_on, None);
        assert_eq!(pr.mergeable.as_deref(), Some("mergeable"));
        assert_eq!(pr.merging.status, "blocked");
        assert_eq!(pr.merging.methods, [Method::Merge, Method::Squash]);
        assert_eq!(pr.merging.default_method, Some(Method::Squash));
        assert_eq!(pr.merging.required_approvals, 3);
        assert!(!pr.merging.can_merge && !pr.merging.can_bypass);
        // A Developer who didn't open it.
        assert!(!pr.is_mine && pr.can_edit && pr.can_manage && pr.can_close && !pr.can_reopen);
        assert!(!pr.supports.request_changes && !pr.supports.cubic && pr.supports.labels);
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
                ("comment", None, "Thanks! Looks good overall."),
                ("comment", None, "A reply"),
                ("review", Some("approved"), ""),
            ]
        );
        assert_eq!(pr.threads.len(), 2);
        let first = &pr.threads[0];
        assert_eq!(
            (first.path.as_str(), first.line, first.side),
            ("internal/a.go", Some(12), "additions")
        );
        assert!(first.resolved && !first.outdated);
        assert_eq!(first.comment_count, 2);
        let second = &pr.threads[1];
        assert_eq!((second.line, second.side), (Some(7), "deletions"));
        assert!(!second.resolved && second.outdated);
    }

    #[test]
    fn maps_every_merge_status() {
        let status = |detailed: &str| merge_status(&json!({ "detailed_merge_status": detailed }));
        assert_eq!(status("mergeable"), "clean");
        assert_eq!(status("conflict"), "dirty");
        assert_eq!(status("need_rebase"), "behind");
        assert_eq!(status("draft_status"), "draft");
        assert_eq!(status("checking"), "unknown");
        for blocked in [
            "not_approved",
            "ci_must_pass",
            "discussions_not_resolved",
            "merge_request_blocked",
            "new_kind",
        ] {
            assert_eq!(status(blocked), "blocked");
        }
        let mut detail = parts();
        detail.mr["detailed_merge_status"] = json!("mergeable");
        detail.jobs = json!([{ "name": "unit", "status": "failed" }]);
        assert_eq!(parse_detail(&detail).unwrap().merging.status, "unstable");
        detail.project["merge_method"] = json!("ff");
        detail.project["squash_option"] = json!("always");
        let merging = parse_detail(&detail).unwrap().merging;
        assert_eq!(
            (merging.methods, merging.default_method),
            (vec![Method::Squash], Some(Method::Squash))
        );
        detail.project["squash_option"] = json!("never");
        assert_eq!(
            parse_detail(&detail).unwrap().merging.methods,
            [Method::Rebase]
        );
    }

    #[test]
    fn reads_the_inbox() {
        let mr = value(MR);
        let mut draft = mr.clone();
        draft["iid"] = json!(5);
        draft["web_url"] = json!("https://gitlab.com/gitlab-org/cli/-/merge_requests/5");
        draft["draft"] = json!(true);
        draft["updated_at"] = json!("2026-12-30T00:00:00Z");
        draft["source_project_id"] = json!(1);
        draft["has_conflicts"] = json!(true);
        let mut merged = mr.clone();
        merged["iid"] = json!(6);
        merged["web_url"] = json!("https://gitlab.com/gitlab-org/cli/-/merge_requests/6");
        merged["state"] = json!("merged");
        let inbox = parse_inbox(
            "rigo".into(),
            &[
                json!([mr.clone()]),
                json!([draft, mr]),
                json!([]),
                json!([merged]),
                json!([]),
                json!([{ "iid": "x" }]),
            ],
        );
        assert_eq!(inbox.login, "rigo");
        assert_eq!(inbox.review[0].number, 4698);
        // Each is only in its first list.
        assert_eq!(inbox.mine.len(), 1);
        let mine = &inbox.mine[0];
        assert_eq!(
            (mine.state, mine.is_fork, mine.mergeable.as_deref()),
            ("draft", true, Some("conflicting"))
        );
        assert_eq!((mine.additions, mine.changed_files), (None, None));
        assert_eq!(inbox.closed[0].state, "merged");
        assert!(inbox.watching.is_empty() && inbox.notice.is_none());
    }

    fn current() -> Current {
        Current {
            mr: value(MR),
            project: json!({ "merge_method": "merge", "squash_option": "default_off" }),
            user: json!({ "id": 7, "username": "ana" }),
        }
    }

    fn calls(change: Value, current: &Current) -> Result<Vec<(String, String, String)>, String> {
        let change: Change = serde_json::from_value(change).unwrap();
        Ok(
            writes("projects/g%2Fapp/merge_requests/3", &change, current)?
                .into_iter()
                .map(|r| {
                    (
                        r.method.to_owned(),
                        r.endpoint,
                        r.body.map(|b| b.to_string()).unwrap_or_default(),
                    )
                })
                .collect(),
        )
    }

    #[test]
    fn writes_only_what_was_asked() {
        let mut current = current();
        let expected = text(&current.mr["description"]);
        let body = calls(
            json!({ "kind": "body", "body": "@file :id -x", "expected": expected }),
            &current,
        )
        .unwrap();
        assert_eq!(
            body,
            [(
                "PUT".into(),
                "projects/g%2Fapp/merge_requests/3".into(),
                r#"{"description":"@file :id -x"}"#.into()
            )]
        );
        assert!(
            calls(
                json!({ "kind": "body", "body": "x", "expected": "old" }),
                &current
            )
            .unwrap_err()
            .contains("changed on GitLab")
        );
        assert_eq!(
            calls(
                json!({ "kind": "label", "name": "bug", "add": true }),
                &current
            )
            .unwrap()[0]
                .2,
            r#"{"add_labels":"bug"}"#
        );
        assert_eq!(
            calls(
                json!({ "kind": "label", "name": "bug", "add": false }),
                &current
            )
            .unwrap()[0]
                .2,
            r#"{"remove_labels":"bug"}"#
        );
        assert!(
            calls(
                json!({ "kind": "label", "name": "a,b", "add": true }),
                &current
            )
            .is_err()
        );
        assert!(
            calls(
                json!({ "kind": "label", "name": " ", "add": true }),
                &current
            )
            .is_err()
        );
        current.mr["assignees"] = json!([{ "id": 1 }, { "id": 7 }]);
        assert_eq!(
            calls(
                json!({ "kind": "assignee", "login": "ana", "add": false }),
                &current
            )
            .unwrap()[0]
                .2,
            r#"{"assignee_ids":[1]}"#
        );
        assert_eq!(
            calls(
                json!({ "kind": "reviewer", "login": "ana", "add": true }),
                &current
            )
            .unwrap()[0]
                .2,
            r#"{"reviewer_ids":[21826781,24917650,7]}"#
        );
        assert_eq!(
            calls(json!({ "kind": "close", "on": true }), &current).unwrap()[0].2,
            r#"{"state_event":"close"}"#
        );
        assert_eq!(
            calls(json!({ "kind": "close", "on": false }), &current).unwrap()[0].2,
            r#"{"state_event":"reopen"}"#
        );
        assert!(calls(json!({ "kind": "askCubic" }), &current).is_err());
    }

    #[test]
    fn reviews_only_the_commit_that_was_seen() {
        let current = current();
        let head = "a7e272d6f71cfb12807c6419bbd8198a79b19431";
        let review = |verdict: &str, body: &str, commit: &str| {
            calls(
                json!({ "kind": "review", "verdict": verdict, "body": body, "commit": commit }),
                &current,
            )
        };
        let approve = review("approve", " Nice \n", head).unwrap();
        assert_eq!(
            approve[0],
            (
                "POST".into(),
                "projects/g%2Fapp/merge_requests/3/approve".into(),
                format!(r#"{{"sha":"{head}"}}"#)
            )
        );
        assert_eq!(approve[1].2, r#"{"body":"Nice"}"#);
        assert_eq!(review("approve", "", head).unwrap().len(), 1);
        assert_eq!(
            review("comment", "Hm", head).unwrap()[0].1,
            "projects/g%2Fapp/merge_requests/3/notes"
        );
        assert!(
            review("comment", "Hm", "0123456789abcdef")
                .unwrap_err()
                .contains("pushed since")
        );
        assert!(review("comment", " ", head).is_err());
        assert!(review("requestChanges", "No", head).is_err());
        assert!(review("approve", "", "main").is_err());
    }

    #[test]
    fn drafts_by_title() {
        let mut current = current();
        current.mr["state"] = json!("opened");
        current.mr["title"] = json!("[Draft] (draft) Fix it");
        assert_eq!(
            calls(json!({ "kind": "draft", "on": false }), &current).unwrap()[0].2,
            r#"{"title":"Fix it"}"#
        );
        assert_eq!(
            calls(json!({ "kind": "draft", "on": true }), &current).unwrap()[0].2,
            r#"{"title":"Draft: Fix it"}"#
        );
        current.mr["title"] = json!("Draft: Fix it");
        assert!(
            calls(json!({ "kind": "draft", "on": true }), &current)
                .unwrap()
                .is_empty()
        );
        assert_eq!(without_draft("draft:x"), "x");
        assert_eq!(without_draft("Drafting"), "Drafting");
        current.mr["state"] = json!("merged");
        assert!(calls(json!({ "kind": "draft", "on": true }), &current).is_err());
    }

    #[test]
    fn merges_only_a_clean_head_that_was_seen() {
        let mut current = current();
        let head = "a7e272d6f71cfb12807c6419bbd8198a79b19431";
        current.mr["state"] = json!("opened");
        current.mr["detailed_merge_status"] = json!("mergeable");
        let merge = |current: &Current, method: &str, commit: &str| {
            calls(
                json!({ "kind": "merge", "method": method, "commit": commit, "bypass": true }),
                current,
            )
        };
        assert_eq!(
            merge(&current, "squash", head).unwrap(),
            [(
                "PUT".into(),
                "projects/g%2Fapp/merge_requests/3/merge".into(),
                format!(
                    r#"{{"auto_merge":false,"merge_when_pipeline_succeeds":false,"sha":"{head}","squash":true}}"#
                )
            )]
        );
        assert!(
            merge(&current, "rebase", head)
                .unwrap_err()
                .contains("doesn't allow")
        );
        assert!(
            merge(&current, "merge", "0123456789abcdef")
                .unwrap_err()
                .contains("pushed since")
        );
        current.mr["detailed_merge_status"] = json!("not_approved");
        // `bypass` never gets past GitLab's rules.
        assert!(
            merge(&current, "merge", head)
                .unwrap_err()
                .contains("approvals")
        );
        current.mr["detailed_merge_status"] = json!("mergeable");
        current.project["merge_trains_enabled"] = json!(true);
        assert!(
            merge(&current, "merge", head)
                .unwrap_err()
                .contains("merge train")
        );
    }

    #[test]
    fn sends_bodies_on_stdin_and_names_the_instance() {
        let request = Request::send("PUT", "projects/g%2Fapp".into(), json!({ "a": 1 }));
        assert_eq!(
            request.args("code.acme.dev"),
            [
                "api",
                "projects/g%2Fapp",
                "--hostname",
                "code.acme.dev",
                "--method",
                "PUT",
                "--input",
                "-",
                "--header",
                "Content-Type: application/json"
            ]
        );
        assert_eq!(
            Request::get("user".into()).args("gitlab.com"),
            ["api", "user", "--hostname", "gitlab.com", "--method", "GET"]
        );
        let link = GitlabLink {
            hostname: "gitlab.com".into(),
            project: "g/sub.x/app".into(),
            number: 3,
        };
        assert_eq!(
            merge_request_path(&link),
            "projects/g%2Fsub%2Ex%2Fapp/merge_requests/3"
        );
        assert!(is_username("a.b-c_d") && !is_username("-x") && !is_username("a b"));
    }

    #[test]
    #[ignore = "reads public GitLab payloads saved by a script in RCODE_GITLAB_FIXTURES"]
    fn live_gitlab_payloads() {
        let root = std::path::PathBuf::from(std::env::var("RCODE_GITLAB_FIXTURES").unwrap());
        let read = |dir: &std::path::Path, name: &str| -> Value {
            std::fs::read_to_string(dir.join(name))
                .ok()
                .and_then(|text| serde_json::from_str(&text).ok())
                .unwrap_or_default()
        };
        let mut dirs: Vec<_> = std::fs::read_dir(&root)
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .collect();
        dirs.sort();
        for dir in dirs {
            let parts = Parts {
                mr: read(&dir, "mr.json"),
                project: read(&dir, "project.json"),
                me: Value::Null,
                discussions: read(&dir, "discussions.json"),
                commits: read(&dir, "commits.json"),
                diffs: read(&dir, "diffs.json"),
                approvals: read(&dir, "approvals.json"),
                reviewers: read(&dir, "reviewers.json"),
                labels: read(&dir, "labels.json"),
                jobs: read(&dir, "jobs.json"),
                statuses: read(&dir, "statuses.json"),
                parents: read(&dir, "parents.json"),
            };
            let pr = parse_detail(&parts).unwrap();
            let summary = summary(&parts.mr).unwrap();
            let raw = std::fs::read_to_string(dir.join("raw.diff")).unwrap_or_default();
            let cut = cut_diff(raw.clone()).unwrap();
            println!(
                "{}: !{} {:?} {:?} fork={} mergeable={:?} merging={} decision={:?} +{} -{} files={} commits={} checks={} reviewers={} threads={} events={} labels={:?} stacked={:?} diff={}B",
                dir.file_name().unwrap().to_string_lossy(),
                pr.number,
                pr.state,
                summary.state,
                summary.is_fork,
                pr.mergeable,
                pr.merging.status,
                pr.review_decision,
                pr.additions.unwrap_or(0),
                pr.deletions.unwrap_or(0),
                pr.changed_files,
                pr.commits.len(),
                pr.checks.len(),
                pr.reviewers.len(),
                pr.threads.len(),
                pr.timeline.len(),
                pr.labels
                    .iter()
                    .map(|l| format!("{}#{}", l.name, l.color))
                    .collect::<Vec<_>>(),
                pr.stacked_on.as_ref().map(|s| s.number),
                cut.len(),
            );
            assert_eq!(pr.files.len(), parts.diffs.as_array().map_or(0, Vec::len));
            let (added, removed) = count_lines(&raw);
            assert!(
                raw.is_empty()
                    || (Some(added), Some(removed)) == (pr.additions, pr.deletions)
                    || pr.files.iter().any(|f| f.additions + f.deletions == 0),
                "line counts differ from raw_diffs"
            );
        }
    }

    #[test]
    #[ignore = "asks GitLab with the account glab is signed in to here, and only reads"]
    fn live_gitlab() {
        let url = std::env::var("RCODE_GITLAB_URL")
            .unwrap_or("https://gitlab.com/gitlab-org/cli/-/merge_requests/4698".into());
        let Ok(Link::Gitlab(link)) = Link::parse(&url) else {
            panic!("RCODE_GITLAB_URL isn't a GitLab link");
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
        let choices = choices(&link).unwrap();
        println!(
            "{} people, {} labels",
            choices.people.len(),
            choices.labels.len()
        );
        let inbox = inbox(&link.hostname).unwrap();
        println!(
            "{}: {} to review, {} mine, {} closed",
            inbox.login,
            inbox.review.len(),
            inbox.mine.len(),
            inbox.closed.len()
        );
    }

    #[test]
    fn comments_without_needing_the_head() {
        let comment = |body: &str| {
            let change = json!({ "kind": "comment", "body": body });
            calls(change, &Current::default())
        };
        assert_eq!(
            comment(" Hi ").unwrap(),
            [(
                "POST".into(),
                "projects/g%2Fapp/merge_requests/3/notes".into(),
                r#"{"body":"Hi"}"#.into()
            )]
        );
        assert!(comment("").is_err());
    }

    #[test]
    fn comments_on_lines_and_answers() {
        let mut current = current();
        let (base, head, start) = (
            "ba5e001",
            "a7e272d6f71cfb12807c6419bbd8198a79b19431",
            "57a7001",
        );
        current.mr["diff_refs"] = json!({ "base_sha": base, "head_sha": head, "start_sha": start });
        let comment = |commit: &str, comment: Value| {
            calls(
                json!({ "kind": "lineComment", "commit": commit, "comment": comment }),
                &current,
            )
        };
        let sent = comment(
            head,
            json!({
                "path": "a.rs", "oldPath": "b.rs", "body": " Why? ",
                "start": { "kind": "context", "old": 3, "new": 4 },
                "end": { "kind": "added", "old": 4, "new": 5 },
            }),
        )
        .unwrap();
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].1, "projects/g%2Fapp/merge_requests/3/discussions");
        // SHA-1 of `a.rs`, then both versions' counters.
        let hash = "0973b0b779533bb9fb584987e16ebcddbfe706f1";
        let body: Value = serde_json::from_str(&sent[0].2).unwrap();
        assert_eq!(body["body"], "Why?");
        let position = &body["position"];
        assert_eq!(position["old_path"], "b.rs");
        assert_eq!(position["new_path"], "a.rs");
        assert_eq!(position["new_line"], 5);
        assert!(position["old_line"].is_null());
        assert_eq!(
            position["line_range"]["end"]["line_code"],
            format!("{hash}_4_5")
        );
        assert_eq!(position["line_range"]["end"]["type"], "new");
        assert_eq!(position["line_range"]["start"]["old_line"], 3);
        assert_eq!(position["line_range"]["start"]["new_line"], 4);

        let one = json!({ "path": "a.rs", "body": "Hm", "end": { "kind": "removed", "old": 2, "new": 2 } });
        let sent = comment(head, one.clone()).unwrap();
        let body: Value = serde_json::from_str(&sent[0].2).unwrap();
        assert_eq!(body["position"]["old_line"], 2);
        assert!(body["position"]["line_range"].is_null());
        assert!(
            comment("0123456789abcdef", one.clone())
                .unwrap_err()
                .contains("pushed since")
        );
        // A review can't carry them, or a failed call would send some twice.
        assert!(
            calls(
                json!({ "kind": "review", "verdict": "comment", "body": "Hi", "commit": head, "comments": [one] }),
                &current,
            )
            .is_err()
        );

        let thread = "6a9c1750b37d513a43987b574953fceb50b03ce7";
        assert_eq!(
            calls(
                json!({ "kind": "reply", "thread": thread, "body": " Ok " }),
                &current
            )
            .unwrap()[0],
            (
                "POST".into(),
                format!("projects/g%2Fapp/merge_requests/3/discussions/{thread}/notes"),
                r#"{"body":"Ok"}"#.into()
            )
        );
        assert_eq!(
            calls(
                json!({ "kind": "resolve", "thread": thread, "on": true }),
                &current
            )
            .unwrap()[0],
            (
                "PUT".into(),
                format!("projects/g%2Fapp/merge_requests/3/discussions/{thread}"),
                r#"{"resolved":true}"#.into()
            )
        );
        assert!(
            calls(
                json!({ "kind": "resolve", "thread": "../x", "on": true }),
                &current
            )
            .is_err()
        );
    }
}
