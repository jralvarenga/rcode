//! Azure DevOps pull requests, through `az` and its azure-devops extension,
//! after T3 Code's `AzureDevOpsPullRequestCli`, `AzureDevOpsPullRequestProvider`
//! and `azureDevOpsDiff` (MIT, see THIRD_PARTY_NOTICES).
//!
//! A pull request's number is unique in its organization, so `az repos pr
//! show` finds it by the number alone, and the repository it names must be the
//! link's. Everything after that goes by the ids Azure gave (GUIDs), never by
//! a name, through `az devops invoke`. Policies are the checks, votes are the
//! reviews, and Azure keeps no patch, so the diff is made here from the files
//! of both sides.
use super::link::AzureLink;
use super::{
    Attaches, COMMENTS_GO_APART, Change, ChangedFile, Check, Commit, Event, Extra, Found, Host,
    Job, LISTED, LISTED_CLOSED, LineComments, Merging, Method, Person, PullRequestChoices,
    PullRequestDetail, PullRequestInbox, PullRequestSummary, Reviewer, StackedOn, Supports, Thread,
    ThreadComment, Verdict, bounded, collect_found, cut_diff, first_list_only, is_commit,
    is_same_text, optional, pick, read_all, reply_text, same_commit, text, together, wanted_number,
};
use crate::cli::azure::{self as az, Invoke, Repo};
use crate::cli::{environment, process};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

const SUPPORTS: Supports = Supports {
    labels: true,
    // Azure pull requests have reviewers, not assignees.
    assignees: false,
    reviewers: true,
    drafts: true,
    reopen: true,
    approve: true,
    // "Wait for author", Azure's vote that holds a pull request back.
    request_changes: true,
    comment: true,
    cubic: false,
    // Each is a thread of its own.
    line_comments: LineComments::Apart,
    line_ranges: true,
    check_logs: false,
    rerun: false,
    auto_merge: true,
    viewed_files: false,
};

const HOSTNAME: &str = "dev.azure.com";
/// Policy types, as Azure names them.
const BUILD_POLICY: &str = "0609b952-1397-4640-95ec-e00a01b2c241";
const STATUS_POLICY: &str = "cbdc66da-9728-4af8-aada-9a5a32e4a226";
const MINIMUM_REVIEWERS_POLICY: &str = "fa4e907d-c16b-4a4c-9dfa-4906e5d171dd";
const MERGE_STRATEGY_POLICY: &str = "fa4e907d-c16b-4a4c-9dfa-4916e5d171ab";
/// The most policy evaluations read, a page of `az repos pr policy list`.
const MAX_POLICIES: usize = 100;
/// Azure's page of changed files, and the most read.
const CHANGES_PER_PAGE: usize = 2000;
const MAX_CHANGES: usize = 10_000;
/// Files past this aren't diffed, only named, as on T3 Code.
const MAX_FILE_BYTES: usize = 512 * 1024;
/// The most files one diff shows lines of.
const MAX_DIFF_FILES: usize = 300;
/// Blobs asked for in one archive.
const BLOBS_AT_ONCE: usize = 200;
/// An archive past this is left out, rather than held in memory.
const MAX_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;
/// The color labels get, since Azure's have none.
const LABEL_COLOR: &str = "8b949e";

/// Where a pull request's repository is, by the ids Azure gave.
#[derive(Clone, Debug, PartialEq)]
struct Place {
    organization: String,
    project: String,
    repository: String,
    number: u32,
}

impl Place {
    fn of(organization: &str, pr: &Value) -> Option<Self> {
        let project = pr["repository"]["project"]["id"].as_str()?;
        let repository = pr["repository"]["id"].as_str()?;
        let number = u32::try_from(pr["pullRequestId"].as_i64()?).ok()?;
        (az::is_guid(project) && az::is_guid(repository)).then(|| Self {
            organization: organization.to_owned(),
            project: project.to_owned(),
            repository: repository.to_owned(),
            number,
        })
    }

    /// A call about this pull request.
    fn call(&self, resource: &'static str) -> Invoke {
        Invoke::git(resource)
            .route("project", &self.project)
            .route("repositoryId", &self.repository)
            .route("pullRequestId", self.number.to_string())
    }

    fn get(&self, resource: &'static str) -> Result<Value, String> {
        az::invoke(&self.organization, &self.call(resource))
    }

    /// The pull request itself, to change. `az devops invoke` takes the
    /// project's read-only route for `pullRequests`, and puts route values in
    /// the address as they are, so the repository's route reaches it (as T3
    /// Code does).
    fn update(&self) -> Invoke {
        Invoke::git("repositories")
            .route("project", &self.project)
            .route(
                "repositoryId",
                format!("{}/pullRequests/{}", self.repository, self.number),
            )
    }
}

fn organization_arg(organization: &str) -> String {
    format!("--organization={}", az::organization_url(organization))
}

/// `az repos pr show`, which finds a pull request by its number alone.
fn show(organization: &str, number: u32) -> Result<Value, String> {
    az::read(&[
        "repos".into(),
        "pr".into(),
        "show".into(),
        "--detect".into(),
        "false".into(),
        "--id".into(),
        number.to_string(),
        organization_arg(organization),
    ])
}

/// The pull request a link leads to, once its repository is the link's.
fn read_pull_request(link: &AzureLink) -> Result<(Value, Place), String> {
    let pr = show(&link.repo.organization, link.number)?;
    let found = repo_of(&link.repo.organization, &pr);
    match (found, Place::of(&link.repo.organization, &pr)) {
        (Some(found), Some(place)) if found.is(&link.repo) => Ok((pr, place)),
        _ => Err("Azure DevOps doesn't know that pull request.".into()),
    }
}

/// The repository a pull request is in, as Azure names it.
fn repo_of(organization: &str, pr: &Value) -> Option<Repo> {
    let project = pr["repository"]["project"]["name"].as_str()?;
    let name = pr["repository"]["name"].as_str()?;
    (az::is_name(project) && az::is_name(name)).then(|| Repo {
        organization: organization.to_owned(),
        project: project.to_owned(),
        name: name.to_owned(),
    })
}

/// Lists pull requests of an organization, as `az repos pr list` does.
fn list(organization: &str, filters: &[String]) -> Result<Vec<Value>, String> {
    let mut args: Vec<String> = ["repos", "pr", "list", "--detect", "false"]
        .map(str::to_owned)
        .into();
    args.push(organization_arg(organization));
    args.extend(filters.iter().cloned());
    Ok(az::read(&args)?.as_array().cloned().unwrap_or_default())
}

pub(super) fn inbox(hostname: &str) -> Result<PullRequestInbox, String> {
    if hostname != HOSTNAME {
        return Err("rcode reads pull requests from Azure DevOps Services only.".into());
    }
    let login = az::me().ok_or("Sign in to Azure DevOps in Settings → Accounts.")?;
    let mut organizations = az::organizations();
    let mut notice = if organizations.is_empty() {
        Some("rcode couldn't find your Azure DevOps organizations. Set one with az devops configure --defaults organization=https://dev.azure.com/<name>.".to_owned())
    } else if organizations.len() > az::MAX_ORGANIZATIONS {
        Some(format!(
            "Pull requests are read from your first {} organizations.",
            az::MAX_ORGANIZATIONS
        ))
    } else {
        None
    };
    organizations.truncate(az::MAX_ORGANIZATIONS);
    let mut jobs: Vec<Job<Result<Value, String>>> = Vec::new();
    for organization in &organizations {
        // `me` is the signed-in account, which `az` looks up itself.
        for filters in [
            ["--reviewer=me", "--status=active"].as_slice(),
            &["--creator=me", "--status=active"],
            &["--creator=me", "--status=all"],
        ] {
            let mut filters: Vec<String> =
                filters.iter().map(|filter| (*filter).to_owned()).collect();
            let top = if filters[1] == "--status=all" {
                LISTED_CLOSED * 2
            } else {
                LISTED
            };
            filters.push(format!("--top={top}"));
            let organization = organization.clone();
            jobs.push(Box::new(move || {
                list(&organization, &filters)
                    .map(|rows| json!({ "organization": organization, "rows": rows }))
            }));
        }
    }
    let mut review = Vec::new();
    let mut mine = Vec::new();
    let mut closed = Vec::new();
    let mut failed = 0;
    for (index, answer) in read_all(Host::Azure, jobs).into_iter().enumerate() {
        let Ok(answer) = answer else {
            failed += 1;
            continue;
        };
        let organization = text(&answer["organization"]);
        let rows = answer["rows"].as_array().into_iter().flatten();
        let summaries = rows.filter_map(|pr| summary(&organization, pr));
        match index % 3 {
            0 => review.extend(summaries),
            1 => mine.extend(summaries),
            _ => closed.extend(summaries.filter(|pr| matches!(pr.state, "merged" | "closed"))),
        }
    }
    if failed > 0 && failed == organizations.len() * 3 {
        return Err("Couldn't read Azure DevOps. Try again in a moment.".into());
    }
    if failed > 0 {
        notice =
            Some("Some organizations couldn't be read, so pull requests may be missing.".into());
    }
    let mut seen = HashSet::new();
    let mut latest = |list: Vec<PullRequestSummary>, limit| first_list_only(&mut seen, list, limit);
    let review = latest(review, LISTED);
    let mine = latest(mine, LISTED);
    let closed = latest(closed, LISTED_CLOSED);
    Ok(PullRequestInbox {
        login,
        notice,
        review,
        mine,
        // Azure has no assignees.
        assigned: Vec::new(),
        // Nor a list of what an account took part in.
        watching: Vec::new(),
        closed,
    })
}

pub(super) fn preview(link: &AzureLink) -> Result<PullRequestSummary, String> {
    let (pr, _) = read_pull_request(link)?;
    summary(&link.repo.organization, &pr)
        .ok_or_else(|| "Azure DevOps doesn't know that pull request.".into())
}

/// A person, as Azure's identities name them. Their pictures need Azure's
/// sign-in, so none is shown.
fn person(identity: &Value) -> Option<Person> {
    let login = identity["displayName"]
        .as_str()
        .or(identity["uniqueName"].as_str())
        .map(str::trim)
        .filter(|name| !name.is_empty())?;
    let unique = text(&identity["uniqueName"]).to_lowercase();
    Some(Person {
        login: login.to_owned(),
        id: identity["id"]
            .as_str()
            .filter(|id| az::is_guid(id))
            .map(str::to_owned),
        avatar_url: None,
        is_bot: unique.contains("build\\") || login.ends_with("Build Service"),
    })
}

/// Whether an identity is the signed-in account, by the email `az` names it.
fn is_me(identity: &Value, me: &str) -> bool {
    !me.is_empty() && text(&identity["uniqueName"]).eq_ignore_ascii_case(me)
}

fn state(pr: &Value) -> &'static str {
    match pr["status"].as_str() {
        Some("completed") => "merged",
        Some("abandoned") => "closed",
        _ if pr["isDraft"] == true => "draft",
        _ => "open",
    }
}

/// `succeeded`, `conflicts`, or Azure still working it out. A merge that
/// failed or a policy that turned it down reads as a conflict, as on T3 Code.
fn mergeable(pr: &Value) -> Option<String> {
    if pr["status"] != "active" {
        return None;
    }
    Some(
        match pr["mergeStatus"].as_str().map(str::to_lowercase).as_deref() {
            Some("succeeded") => "mergeable",
            Some("conflicts" | "failure" | "rejectedbypolicy") => "conflicting",
            _ => "unknown",
        }
        .into(),
    )
}

/// A vote as a review: 10 approved, 5 approved with suggestions, -5 waiting
/// for the author, -10 rejected.
fn vote_state(vote: i64) -> Option<&'static str> {
    match vote {
        5.. => Some("approved"),
        ..0 => Some("changes_requested"),
        _ => None,
    }
}

fn summary(organization: &str, pr: &Value) -> Option<PullRequestSummary> {
    let repo = repo_of(organization, pr)?;
    let number = u32::try_from(pr["pullRequestId"].as_i64()?)
        .ok()
        .filter(|n| *n > 0)?;
    let url = AzureLink {
        repo: repo.clone(),
        number,
    }
    .url();
    let state = state(pr);
    let closed = optional(&pr["closedDate"]).filter(|_| matches!(state, "merged" | "closed"));
    let created = text(&pr["creationDate"]);
    Some(PullRequestSummary {
        host: Host::Azure,
        number: i64::from(number),
        title: text(&pr["title"]),
        url,
        state,
        repository: repo.full_name(),
        author: person(&pr["createdBy"]),
        body: text(&pr["description"]),
        // Azure says when it was opened and closed, not when it last changed.
        updated_at: closed.clone().unwrap_or_else(|| created.clone()),
        created_at: created,
        merged_at: closed.clone().filter(|_| state == "merged"),
        closed_at: closed,
        additions: None,
        deletions: None,
        changed_files: None,
        base_ref: az::branch(&text(&pr["targetRefName"])),
        head_ref: az::branch(&text(&pr["sourceRefName"])),
        head_sha: text(&pr["lastMergeSourceCommit"]["commitId"]),
        is_fork: pr["forkSource"].is_object(),
        review_decision: review_decision(&pr["reviewers"], 0),
        mergeable: mergeable(pr),
        checks: None,
    })
}

/// Everything one pull request page shows, as Azure answered it.
#[derive(Default)]
struct Parts {
    organization: String,
    pr: Value,
    me: String,
    threads: Value,
    labels: Value,
    commits: Value,
    changes: Vec<Value>,
    policies: Value,
    repository: Value,
    parents: Vec<Value>,
}

pub(super) fn detail(link: &AzureLink) -> Result<PullRequestDetail, String> {
    let (pr, place) = read_pull_request(link)?;
    let place = &place;
    let base = text(&pr["targetRefName"]);
    let get = |resource: &'static str| -> Job<Result<Value, String>> {
        Box::new(move || place.get(resource))
    };
    let mut answers = read_all(
        Host::Azure,
        vec![
            get("pullRequestThreads"),
            get("pullRequestLabels"),
            Box::new(move || {
                az::invoke(
                    &place.organization,
                    &place.call("pullRequestCommits").query("$top", "100"),
                )
            }),
            Box::new(move || changes(place).map(Value::Array)),
            Box::new(move || policies(place)),
            Box::new(move || {
                az::invoke(
                    &place.organization,
                    &Invoke::git("repositories")
                        .route("project", &place.project)
                        .route("repositoryId", &place.repository),
                )
            }),
            Box::new(move || parents(place, &base).map(Value::Array)),
            Box::new(|| Ok(Value::String(az::me().unwrap_or_default()))),
        ],
    )
    .into_iter();
    let mut next = || {
        answers
            .next()
            .unwrap_or_else(|| Err("Azure DevOps didn't answer.".into()))
    };
    let parts = Parts {
        organization: place.organization.clone(),
        pr,
        threads: next()?,
        labels: next().unwrap_or_default(),
        commits: next()?,
        changes: next()?.as_array().cloned().unwrap_or_default(),
        // Without them there are no checks, and whether it can merge is unknown.
        policies: next().unwrap_or_default(),
        repository: next().unwrap_or_default(),
        parents: next()
            .ok()
            .and_then(|value| value.as_array().cloned())
            .unwrap_or_default(),
        me: next().ok().map(|value| text(&value)).unwrap_or_default(),
    };
    parse_detail(&parts)
}

/// The changed files of the latest push, against where the branch started.
fn changes(place: &Place) -> Result<Vec<Value>, String> {
    let iterations = place.get("pullRequestIterations")?;
    let Some(iteration) = latest_iteration(&iterations) else {
        return Ok(Vec::new());
    };
    let mut entries = Vec::new();
    let mut skip = 0;
    loop {
        let page = az::invoke(
            &place.organization,
            &place
                .call("pullRequestIterationChanges")
                .route("iterationId", iteration.to_string())
                .query("$top", CHANGES_PER_PAGE.to_string())
                .query("$skip", skip.to_string()),
        )?;
        entries.extend(
            page["changeEntries"]
                .as_array()
                .cloned()
                .unwrap_or_default(),
        );
        match page["nextSkip"].as_u64().map(|next| next as usize) {
            Some(next) if next > skip && next < MAX_CHANGES => skip = next,
            _ => return Ok(entries),
        }
    }
}

/// The id of the last push.
fn latest_iteration(iterations: &Value) -> Option<i64> {
    rows(iterations)
        .filter_map(|iteration| iteration["id"].as_i64())
        .max()
}

fn rows(list: &Value) -> impl Iterator<Item = &Value> {
    list["value"].as_array().into_iter().flatten()
}

/// The branch's policies for this pull request.
fn policies(place: &Place) -> Result<Value, String> {
    az::read(&[
        "repos".into(),
        "pr".into(),
        "policy".into(),
        "list".into(),
        "--detect".into(),
        "false".into(),
        "--id".into(),
        place.number.to_string(),
        format!("--top={MAX_POLICIES}"),
        organization_arg(&place.organization),
    ])
}

/// Open pull requests whose branch is this one's base.
fn parents(place: &Place, base: &str) -> Result<Vec<Value>, String> {
    // A branch from Azure starts with `refs/heads/`, so `az` never reads it
    // as a file or an option.
    if !base.starts_with("refs/heads/") {
        return Ok(Vec::new());
    }
    list(
        &place.organization,
        &[
            format!("--project={}", place.project),
            format!("--repository={}", place.repository),
            format!("--source-branch={base}"),
            "--status=active".into(),
            "--top=5".into(),
        ],
    )
}

fn parse_detail(parts: &Parts) -> Result<PullRequestDetail, String> {
    let pr = &parts.pr;
    let summary =
        summary(&parts.organization, pr).ok_or("Azure DevOps doesn't know that pull request.")?;
    let open = matches!(summary.state, "open" | "draft");
    let commits: Vec<Commit> = rows(&parts.commits)
        .filter_map(|commit| {
            let author = &commit["author"];
            Some(Commit {
                sha: commit["commitId"]
                    .as_str()
                    .filter(|sha| is_commit(sha))?
                    .to_owned(),
                headline: text(&commit["comment"])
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
    let files: Vec<ChangedFile> = parts
        .changes
        .iter()
        .filter_map(Change_::read)
        .map(|change| ChangedFile {
            change: match change.kind {
                Kind::Added => "added",
                Kind::Deleted => "deleted",
                Kind::Renamed { .. } => "renamed",
                Kind::Modified => "modified",
            }
            .into(),
            path: change.path,
            // Azure doesn't count lines: the diff does.
            additions: 0,
            deletions: 0,
            viewed: None,
        })
        .collect();
    let (mut timeline, threads) = read_threads(&parts.threads, open);
    timeline.sort_by(|a, b| a.at.cmp(&b.at));
    let policies = parts.policies.as_array().cloned().unwrap_or_default();
    let checks = read_checks(&policies, pr["isDraft"] == true);
    let mut merging = read_merging(pr, &policies, &parts.me);
    // Unmet ones could be among those that weren't read.
    if !parts.policies.is_array() && merging.status == "clean" {
        merging.status = "unknown".into();
    }
    let labels = rows(&parts.labels)
        .filter(|label| label["active"] != false)
        .filter_map(|label| {
            Some(super::Label {
                name: label["name"].as_str()?.to_owned(),
                color: LABEL_COLOR.into(),
            })
        })
        .collect();
    let number = summary.number;
    let stacked_on = parts
        .parents
        .iter()
        .filter(|parent| parent["pullRequestId"].as_i64() != Some(number))
        .find_map(|parent| {
            let parent = self::summary(&parts.organization, parent)?;
            Some(StackedOn {
                number: parent.number,
                title: parent.title,
                url: parent.url,
                state: parent.state,
            })
        });
    let is_mine = is_me(&pr["createdBy"], &parts.me);
    Ok(PullRequestDetail {
        host: Host::Azure,
        number,
        title: summary.title,
        url: summary.url,
        state: summary.state,
        body: summary.body,
        repository: summary.repository,
        author: summary.author,
        created_at: summary.created_at,
        updated_at: summary.updated_at,
        merged_at: summary.merged_at,
        closed_at: summary.closed_at,
        additions: None,
        deletions: None,
        changed_files: files.len() as i64,
        base_ref: summary.base_ref,
        head_ref: summary.head_ref,
        head_sha: summary.head_sha,
        review_decision: review_decision(&pr["reviewers"], merging.required_approvals),
        mergeable: summary.mergeable,
        merging,
        commit_count: commits.len() as i64,
        commits,
        checks,
        reviewers: read_reviewers(&pr["reviewers"]),
        timeline,
        threads,
        files,
        labels,
        assignees: Vec::new(),
        trunk: optional(&parts.repository["defaultBranch"]).map(|branch| az::branch(&branch)),
        stacked_on,
        supports: SUPPORTS,
        can_comment: true,
        attaches: Attaches::Nothing,
        // Azure doesn't say what the account may do: it refuses, and says why.
        can_edit: open,
        can_close: open,
        can_reopen: summary.state == "closed",
        can_manage: open,
        is_mine,
        can_rerun: false,
    })
}

/// A string property of a thread: `{"$type": "System.String", "$value": "…"}`.
fn property<'a>(thread: &'a Value, name: &str) -> Option<&'a str> {
    thread["properties"][name]["$value"].as_str()
}

/// Conversations and comments on lines, with votes as reviews.
fn read_threads(threads: &Value, open: bool) -> (Vec<Event>, Vec<Thread>) {
    let mut timeline = Vec::new();
    let mut found = Vec::new();
    for thread in rows(threads).filter(|thread| thread["isDeleted"] != true) {
        let id = thread["id"].as_i64().unwrap_or_default();
        let comments: Vec<&Value> = thread["comments"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|comment| comment["isDeleted"] != true)
            .collect();
        // Azure writes a vote as a system thread.
        if property(thread, "CodeReviewThreadType") == Some("VoteUpdate") {
            let vote = property(thread, "CodeReviewVoteResult").and_then(|vote| vote.parse().ok());
            let state = vote.and_then(vote_state).unwrap_or("commented");
            if let Some(comment) = comments.first() {
                timeline.push(Event {
                    id: format!("{id}-vote"),
                    kind: "review",
                    person: person(&comment["author"]),
                    state: Some(state.into()),
                    body: String::new(),
                    at: text(&comment["publishedDate"]),
                });
            }
            continue;
        }
        let written: Vec<&Value> = comments
            .into_iter()
            .filter(|comment| {
                comment["commentType"] != "system" && !text(&comment["content"]).trim().is_empty()
            })
            .collect();
        if written.is_empty() {
            continue;
        }
        let context = &thread["threadContext"];
        let Some(path) =
            optional(&context["filePath"]).map(|path| path.trim_start_matches('/').to_owned())
        else {
            for comment in written {
                timeline.push(Event {
                    id: format!("{id}:{}", comment["id"]),
                    kind: "comment",
                    person: person(&comment["author"]),
                    state: None,
                    body: text(&comment["content"]),
                    at: text(&comment["publishedDate"]),
                });
            }
            continue;
        };
        let right = context["rightFileEnd"]["line"]
            .as_i64()
            .or(context["rightFileStart"]["line"].as_i64());
        let left = context["leftFileEnd"]["line"]
            .as_i64()
            .or(context["leftFileStart"]["line"].as_i64());
        let comments: Vec<ThreadComment> = written
            .iter()
            .map(|comment| ThreadComment {
                id: format!("{id}:{}", comment["id"]),
                person: person(&comment["author"]),
                body: text(&comment["content"]),
                at: text(&comment["publishedDate"]),
            })
            .collect();
        found.push(Thread {
            id: id.to_string(),
            path,
            line: right.or(left),
            side: if right.is_some() || left.is_none() {
                "additions"
            } else {
                "deletions"
            },
            resolved: matches!(
                thread["status"].as_str(),
                Some("fixed" | "closed" | "byDesign" | "wontFix")
            ),
            outdated: false,
            can_reply: open,
            can_resolve: open,
            comment_count: comments.len(),
            comments,
        });
    }
    (timeline, found)
}

/// Who was asked, and how each voted.
fn read_reviewers(reviewers: &Value) -> Vec<Reviewer> {
    reviewers
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|reviewer| {
            let state = vote_state(reviewer["vote"].as_i64().unwrap_or(0)).unwrap_or(
                if reviewer["hasDeclined"] == true {
                    "dismissed"
                } else {
                    "requested"
                },
            );
            Some(Reviewer {
                person: person(reviewer)?,
                state: state.into(),
                members: Vec::new(),
                more_members: 0,
            })
        })
        .collect()
}

/// GitHub's review decision, from the votes and how many approvals the
/// branch's policy asks for.
fn review_decision(reviewers: &Value, required: i64) -> Option<String> {
    let all: Vec<&Value> = reviewers.as_array().into_iter().flatten().collect();
    let vote = |reviewer: &Value| reviewer["vote"].as_i64().unwrap_or(0);
    if all.iter().any(|reviewer| vote(reviewer) < 0) {
        return Some("changes_requested".into());
    }
    let approvals = all.iter().filter(|reviewer| vote(reviewer) >= 5).count() as i64;
    let waiting = all
        .iter()
        .any(|reviewer| reviewer["isRequired"] == true && vote(reviewer) < 5);
    if waiting || (required > 0 && approvals < required) {
        return Some("review_required".into());
    }
    (approvals > 0).then(|| "approved".into())
}

fn policy_type(evaluation: &Value) -> String {
    text(&evaluation["configuration"]["type"]["id"]).to_lowercase()
}

/// Whether a policy is on, and holds the merge back while unmet.
fn is_blocking(evaluation: &Value) -> bool {
    let configuration = &evaluation["configuration"];
    configuration["isBlocking"] == true
        && configuration["isEnabled"] != false
        && configuration["isDeleted"] != true
}

/// Builds and status policies as checks, as T3 Code reads them. A build
/// nobody queues stays `queued`, since Azure won't start it on its own.
fn read_checks(policies: &[Value], is_draft: bool) -> Vec<Check> {
    policies
        .iter()
        .filter(|evaluation| {
            let configuration = &evaluation["configuration"];
            matches!(
                policy_type(evaluation).as_str(),
                BUILD_POLICY | STATUS_POLICY
            ) && configuration["isEnabled"] != false
                && configuration["isDeleted"] != true
        })
        // A build Azure holds back on a draft would never finish.
        .filter(|evaluation| {
            !(is_draft
                && evaluation["status"] == "queued"
                && evaluation["context"]["buildId"].is_null())
        })
        .map(|evaluation| {
            let configuration = &evaluation["configuration"];
            let settings = &configuration["settings"];
            let context = &evaluation["context"];
            let name = [
                &settings["displayName"],
                &settings["defaultDisplayName"],
                &context["buildDefinitionName"],
                &settings["statusName"],
                &configuration["type"]["displayName"],
            ]
            .into_iter()
            .find_map(optional)
            .unwrap_or_else(|| "Policy".into());
            let status = match evaluation["status"]
                .as_str()
                .map(str::to_lowercase)
                .as_deref()
            {
                Some("approved") => "passed",
                Some("rejected" | "broken") => "failed",
                Some("notapplicable") => "skipped",
                Some("running") => "running",
                _ => "queued",
            };
            Check {
                name,
                workflow: None,
                status,
                url: build_url(evaluation),
                started_at: None,
                completed_at: None,
                is_required: is_blocking(evaluation),
                has_log: false,
            }
        })
        .collect()
}

/// A build's page, under the project the policy's configuration names.
fn build_url(evaluation: &Value) -> Option<String> {
    let build = evaluation["context"]["buildId"].as_i64()?;
    let configuration = text(&evaluation["configuration"]["url"]);
    let (project, _) = configuration.split_once("/_apis/")?;
    project
        .starts_with("https://")
        .then(|| format!("{project}/_build/results?buildId={build}"))
}

/// Azure's merge strategy for each way of merging.
fn strategy(method: Method) -> &'static str {
    match method {
        Method::Merge => "noFastForward",
        Method::Squash => "squash",
        Method::Rebase => "rebase",
    }
}

fn method(strategy: &str) -> Option<Method> {
    match strategy.to_lowercase().as_str() {
        "nofastforward" => Some(Method::Merge),
        "squash" => Some(Method::Squash),
        "rebase" | "rebasemerge" => Some(Method::Rebase),
        _ => None,
    }
}

/// The strategies a blocking merge strategy policy leaves out. One that
/// allows nothing is in a form rcode doesn't know, so it rules out nothing.
fn forbidden(policies: &[Value]) -> HashSet<&'static str> {
    let mut out = HashSet::new();
    for evaluation in policies {
        if policy_type(evaluation) != MERGE_STRATEGY_POLICY || !is_blocking(evaluation) {
            continue;
        }
        let settings = &evaluation["configuration"]["settings"];
        let left_out: Vec<&'static str> = [
            ("noFastForward", "allowNoFastForward"),
            ("squash", "allowSquash"),
            ("rebase", "allowRebase"),
            ("rebaseMerge", "allowRebaseMerge"),
        ]
        .into_iter()
        .filter(|(_, setting)| settings[setting] != true)
        .map(|(strategy, _)| strategy)
        .collect();
        if left_out.len() < 4 {
            out.extend(left_out);
        }
    }
    out
}

/// The strategy a way of merging is sent as: rebase is a fast-forward unless
/// only a rebase with a merge commit is allowed (as T3 Code picks it).
fn strategy_for(method: Method, policies: &[Value]) -> Option<&'static str> {
    let forbidden = forbidden(policies);
    match method {
        Method::Rebase if forbidden.contains("rebase") => {
            (!forbidden.contains("rebaseMerge")).then_some("rebaseMerge")
        }
        method => (!forbidden.contains(strategy(method))).then(|| strategy(method)),
    }
}

/// A blocking policy that isn't met, which holds the merge back.
fn unmet(policies: &[Value]) -> Option<&Value> {
    policies.iter().find(|evaluation| {
        is_blocking(evaluation)
            && !matches!(
                evaluation["status"]
                    .as_str()
                    .map(str::to_lowercase)
                    .as_deref(),
                Some("approved" | "notapplicable")
            )
    })
}

fn merge_status(pr: &Value, policies: &[Value]) -> &'static str {
    if pr["status"] != "active" {
        return "unknown";
    }
    if pr["isDraft"] == true {
        return "draft";
    }
    match pr["mergeStatus"].as_str().map(str::to_lowercase).as_deref() {
        Some("conflicts" | "failure" | "rejectedbypolicy") => return "dirty",
        Some("succeeded") => {}
        _ => return "unknown",
    }
    if unmet(policies).is_some() {
        return "blocked";
    }
    let failed = policies
        .iter()
        .any(|evaluation| matches!(evaluation["status"].as_str(), Some("rejected" | "broken")));
    if failed { "unstable" } else { "clean" }
}

fn read_merging(pr: &Value, policies: &[Value], me: &str) -> Merging {
    let methods: Vec<Method> = [Method::Merge, Method::Squash, Method::Rebase]
        .into_iter()
        .filter(|method| strategy_for(*method, policies).is_some())
        .collect();
    let options = &pr["completionOptions"];
    let chosen = options["mergeStrategy"]
        .as_str()
        .and_then(method)
        .or_else(|| (options["squashMerge"] == true).then_some(Method::Squash));
    let required_approvals = policies
        .iter()
        .filter(|evaluation| {
            policy_type(evaluation) == MINIMUM_REVIEWERS_POLICY && is_blocking(evaluation)
        })
        .filter_map(|evaluation| {
            evaluation["configuration"]["settings"]["minimumApproverCount"].as_i64()
        })
        .max()
        .unwrap_or(0);
    let open = pr["status"] == "active";
    let set_by = &pr["autoCompleteSetBy"];
    let auto_merge = set_by.is_object().then(|| super::AutoMerge {
        method: chosen,
        by: person(set_by),
        at: None,
    });
    Merging {
        status: merge_status(pr, policies).into(),
        default_method: chosen.filter(|method| methods.contains(method)),
        methods,
        required_approvals,
        can_merge: open,
        // Azure's bypass needs a permission it doesn't report.
        can_bypass: false,
        can_auto_merge: open && pr["isDraft"] != true && auto_merge.is_none(),
        can_cancel_auto_merge: open
            && (auto_merge.is_some() && (is_me(set_by, me) || !me.is_empty())),
        auto_merge,
    }
}

/// What changed in one file, from Azure's list of changes.
#[derive(Debug, PartialEq)]
struct Change_ {
    path: String,
    kind: Kind,
    /// The file's blob after and before, when that side has one.
    new: Option<String>,
    old: Option<String>,
}

#[derive(Debug, PartialEq)]
enum Kind {
    Added,
    Deleted,
    Modified,
    Renamed { from: String, edited: bool },
}

impl Change_ {
    /// A file's entry. Folders and submodules are left out.
    fn read(entry: &Value) -> Option<Self> {
        let item = &entry["item"];
        if item["isFolder"] == true
            || !matches!(item["gitObjectType"].as_str(), None | Some("blob"))
        {
            return None;
        }
        let path = |value: &Value| {
            optional(value)
                .map(|path| path.trim_start_matches('/').to_owned())
                .filter(|path| !path.is_empty())
        };
        let types: HashSet<String> = text(&entry["changeType"])
            .split(',')
            .map(|part| part.trim().to_lowercase())
            .collect();
        let source = path(&entry["sourceServerItem"]).or_else(|| path(&entry["originalPath"]));
        let blob = |value: &Value| {
            optional(value)
                .filter(|id| id.len() == 40 && is_commit(id))
                .map(|id| id.to_lowercase())
        };
        if types.contains("delete") {
            return Some(Self {
                path: path(&item["path"]).or(source)?,
                kind: Kind::Deleted,
                new: None,
                old: blob(&item["originalObjectId"]).or_else(|| blob(&item["objectId"])),
            });
        }
        let file = path(&item["path"])?;
        let kind = match source {
            Some(from) if from != file || types.contains("rename") => Kind::Renamed {
                from,
                edited: types.contains("edit"),
            },
            _ if types.contains("rename") => Kind::Renamed {
                from: file.clone(),
                edited: types.contains("edit"),
            },
            _ if types.contains("add") => Kind::Added,
            _ => Kind::Modified,
        };
        Some(Self {
            path: file,
            old: match kind {
                Kind::Added => None,
                _ => blob(&item["originalObjectId"]),
            },
            new: blob(&item["objectId"]),
            kind,
        })
    }

    fn old_path(&self) -> &str {
        match &self.kind {
            Kind::Renamed { from, .. } => from,
            _ => &self.path,
        }
    }
}

pub(super) fn diff(link: &AzureLink) -> Result<String, String> {
    let (_, place) = read_pull_request(link)?;
    let changes: Vec<Change_> = changes(&place)?.iter().filter_map(Change_::read).collect();
    let wanted: Vec<String> = changes
        .iter()
        .take(MAX_DIFF_FILES)
        .flat_map(|change| [change.old.clone(), change.new.clone()])
        .flatten()
        .collect();
    let blobs = read_blobs(&place, &wanted)?;
    let blob = |id: &Option<String>| id.as_ref().and_then(|id| blobs.get(id)).map(Vec::as_slice);
    let sections = bounded(&changes, 8, |change| {
        let index = changes
            .iter()
            .position(|other| std::ptr::eq(other, change))
            .unwrap_or(0);
        if index >= MAX_DIFF_FILES {
            return header(change) + "\n";
        }
        let missing = |id: &Option<String>| id.is_some() && blob(id).is_none();
        if missing(&change.old) || missing(&change.new) {
            return header(change) + "\n";
        }
        file_patch(
            change,
            blob(&change.old).unwrap_or_default(),
            blob(&change.new).unwrap_or_default(),
        )
    });
    cut_diff(
        sections
            .into_iter()
            .map(Option::unwrap_or_default)
            .collect(),
    )
}

/// The files of `ids`, by blob id, a few hundred to an archive. A file past
/// the limit, or an archive too big to hold, is left out.
fn read_blobs(place: &Place, ids: &[String]) -> Result<HashMap<String, Vec<u8>>, String> {
    let mut unique: Vec<String> = ids.to_vec();
    unique.sort();
    unique.dedup();
    let mut found = HashMap::new();
    for chunk in unique.chunks(BLOBS_AT_ONCE) {
        let folder = az::scratch()?;
        let archive = folder.path().join("blobs.zip");
        let request = Invoke::git("blobs")
            .route("project", &place.project)
            .route("repositoryId", &place.repository)
            .send("POST", Some(json!(chunk)));
        az::invoke_to_file(&place.organization, &request, "application/zip", &archive)?;
        found.extend(unzip(&archive, chunk)?);
    }
    Ok(found)
}

/// The entries of an archive Azure sent, named by their lowercase blob ids.
fn unzip(archive: &Path, wanted: &[String]) -> Result<HashMap<String, Vec<u8>>, String> {
    let unreadable = || "Azure DevOps sent files rcode couldn't read.".to_owned();
    let file = std::fs::File::open(archive).map_err(|_| unreadable())?;
    if file.metadata().map(|meta| meta.len()).unwrap_or(u64::MAX) > MAX_ARCHIVE_BYTES {
        return Ok(HashMap::new());
    }
    let mut zip = zip::ZipArchive::new(file).map_err(|_| unreadable())?;
    let wanted: HashSet<&str> = wanted.iter().map(String::as_str).collect();
    let mut found = HashMap::new();
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|_| unreadable())?;
        let name = entry.name().map_err(|_| unreadable())?.to_lowercase();
        if !wanted.contains(name.as_str()) || entry.size() > MAX_FILE_BYTES as u64 {
            continue;
        }
        let mut bytes = Vec::new();
        (&mut entry)
            .take(MAX_FILE_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| unreadable())?;
        if bytes.len() <= MAX_FILE_BYTES {
            found.insert(name, bytes);
        }
    }
    Ok(found)
}

/// A path as git writes it in a patch: quoted when it has a quote, a
/// backslash or a control character.
fn quote(path: &str) -> String {
    if !path
        .chars()
        .any(|c| c == '"' || c == '\\' || c.is_control())
    {
        return path.to_owned();
    }
    let mut out = String::from("\"");
    for c in path.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => out.push_str(&format!("\\{:03o}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// A file's header in a git patch. Azure doesn't say modes.
fn header(change: &Change_) -> String {
    let old = quote(&format!("a/{}", change.old_path()));
    let new = quote(&format!("b/{}", change.path));
    let mut lines = vec![format!("diff --git {old} {new}")];
    match &change.kind {
        Kind::Added => lines.push("new file mode 100644".into()),
        Kind::Deleted => lines.push("deleted file mode 100644".into()),
        Kind::Renamed { from, edited } => {
            lines.push(format!(
                "similarity index {}%",
                if *edited { 0 } else { 100 }
            ));
            lines.push(format!("rename from {}", quote(from)));
            lines.push(format!("rename to {}", quote(&change.path)));
        }
        Kind::Modified => {}
    }
    lines.push(format!(
        "--- {}",
        if change.kind == Kind::Added {
            "/dev/null".into()
        } else {
            old
        }
    ));
    lines.push(format!(
        "+++ {}",
        if change.kind == Kind::Deleted {
            "/dev/null".into()
        } else {
            new
        }
    ));
    lines.join("\n")
}

/// One file's part of the patch, its lines diffed by git itself.
fn file_patch(change: &Change_, old: &[u8], new: &[u8]) -> String {
    let header = header(change);
    if old.contains(&0) || new.contains(&0) {
        let old = quote(&format!("a/{}", change.old_path()));
        let new = quote(&format!("b/{}", change.path));
        return format!("{header}\nBinary files {old} and {new} differ\n");
    }
    match hunks(old, new) {
        Some(hunks) if !hunks.is_empty() => format!("{header}\n{hunks}"),
        _ => header + "\n",
    }
}

/// The hunks between two versions of a file, as `git diff --no-index` writes
/// them, or `None` when git couldn't.
fn hunks(old: &[u8], new: &[u8]) -> Option<String> {
    let folder = tempfile::Builder::new()
        .prefix("rcode-azure-diff-")
        .tempdir()
        .ok()?;
    let (a, b) = (folder.path().join("a"), folder.path().join("b"));
    std::fs::write(&a, old).ok()?;
    std::fs::write(&b, new).ok()?;
    let env = environment::get(false);
    let mut command = env.command(&env.resolve("git")?);
    command
        .args([
            "-c",
            "core.quotepath=false",
            "diff",
            "--no-index",
            "--no-color",
            "--no-ext-diff",
            "--no-renames",
            "-U3",
            "--",
        ])
        .arg(&a)
        .arg(&b)
        .current_dir(folder.path());
    let result = process::run(
        command,
        Duration::from_secs(10),
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )?;
    // git says 1 when the files differ.
    if !matches!(result.status.and_then(|status| status.code()), Some(0 | 1)) {
        return None;
    }
    let text = result.text();
    Some(match text.find("\n@@") {
        Some(start) => text[start + 1..].to_owned(),
        None if text.starts_with("@@") => text,
        None => String::new(),
    })
}

pub(super) fn choices(link: &AzureLink) -> Result<PullRequestChoices, String> {
    let (_, place) = read_pull_request(link)?;
    let place = &place;
    let mut answers = together(vec![
        Box::new(move || team_members(place)) as Job<Result<Vec<Person>, String>>,
        Box::new(move || {
            let tags = az::invoke(
                &place.organization,
                &Invoke::new("wit", "tags").route("project", &place.project),
            )?;
            Ok(rows(&tags)
                .filter(|tag| tag["active"] != false)
                .filter_map(|tag| tag["name"].as_str())
                .map(|name| Person {
                    login: name.to_owned(),
                    id: None,
                    avatar_url: None,
                    is_bot: false,
                })
                .collect())
        }),
    ])
    .into_iter()
    .map(|answer| answer.unwrap_or_else(|| Err("Azure DevOps didn't answer.".into())));
    let people = answers.next().unwrap_or_else(|| Ok(Vec::new()))?;
    let labels = answers
        .next()
        .and_then(Result::ok)
        .unwrap_or_default()
        .into_iter()
        .map(|tag| super::Label {
            name: tag.login,
            color: LABEL_COLOR.into(),
        })
        .collect();
    Ok(PullRequestChoices { people, labels })
}

/// The people of the project's default team, who can be asked to review.
fn team_members(place: &Place) -> Result<Vec<Person>, String> {
    let project = az::invoke(
        &place.organization,
        &Invoke::new("core", "projects").route("projectId", &place.project),
    )?;
    let Some(team) = project["defaultTeam"]["id"]
        .as_str()
        .filter(|id| az::is_guid(id))
    else {
        return Ok(Vec::new());
    };
    let members = az::read(&[
        "devops".into(),
        "team".into(),
        "list-member".into(),
        "--detect".into(),
        "false".into(),
        format!("--team={team}"),
        format!("--project={}", place.project),
        "--top=200".into(),
        organization_arg(&place.organization),
    ])?;
    Ok(members
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|member| person(&member["identity"]))
        .filter(|person| person.id.is_some())
        .collect())
}

pub(super) fn edit(link: &AzureLink, change: &Change) -> Result<(), String> {
    // Refused before anything is asked.
    refuse(change)?;
    let (pr, place) = read_pull_request(link)?;
    let policies = if matches!(change, Change::Merge { .. }) {
        policies(&place)?.as_array().cloned().unwrap_or_default()
    } else {
        Vec::new()
    };
    let labels = if matches!(change, Change::Label { add: false, .. }) {
        place.get("pullRequestLabels")?
    } else {
        Value::Null
    };
    for write in writes(&place, change, &pr, &policies, &labels)? {
        match write {
            Write::Rest(request) => az::invoke(&place.organization, &request).map(|_| ())?,
            Write::Vote(vote) => vote_on(&place, vote)?,
        }
    }
    Ok(())
}

/// One call a change makes.
#[derive(Debug, PartialEq)]
enum Write {
    Rest(Invoke),
    /// `az repos pr set-vote`, which knows the account's own id.
    Vote(&'static str),
}

/// What Azure can't do, said before anything is read.
fn refuse(change: &Change) -> Result<(), String> {
    match change {
        Change::Assignee { .. } => Err("Azure DevOps pull requests have no assignees.".into()),
        Change::AskCubic => Err("cubic only reviews pull requests on GitHub.".into()),
        Change::Reviewer { login, .. } if !az::is_guid(login) => {
            Err("That isn't an Azure DevOps account.".into())
        }
        Change::Review { comments, .. } if !comments.is_empty() => Err(COMMENTS_GO_APART.into()),
        Change::Review { commit, .. }
        | Change::Merge { commit, .. }
        | Change::LineComment { commit, .. }
            if !is_commit(commit) =>
        {
            Err("That isn't a commit.".into())
        }
        Change::Review {
            verdict: Verdict::Comment,
            body,
            ..
        } if body.trim().is_empty() => Err("Write something first.".into()),
        Change::Comment { body } => reply_text(body).map(|_| ()),
        Change::Merge { bypass: true, .. } => {
            Err("rcode doesn't merge past Azure DevOps' policies.".into())
        }
        Change::Reply { thread, .. } | Change::Resolve { thread, .. }
            if thread_id(thread).is_err() =>
        {
            Err("That isn't a conversation.".into())
        }
        _ => Ok(()),
    }
}

/// The calls a change makes, in order, once what it was made from still holds.
fn writes(
    place: &Place,
    change: &Change,
    pr: &Value,
    policies: &[Value],
    labels: &Value,
) -> Result<Vec<Write>, String> {
    refuse(change)?;
    let open = pr["status"] == "active";
    let rest = |request: Invoke| Ok(vec![Write::Rest(request)]);
    let thread = |body: Value| place.call("pullRequestThreads").send("POST", Some(body));
    match change {
        Change::Close { on: false } => {
            if pr["status"] != "abandoned" {
                return Err("Only an abandoned pull request can be opened again.".into());
            }
            return rest(
                place
                    .update()
                    .send("PATCH", Some(json!({ "status": "active" }))),
            );
        }
        // It takes comments once it's over too.
        Change::Comment { body } => {
            return rest(thread(json!({
                "comments": [{ "parentCommentId": 0, "content": reply_text(body)?, "commentType": 1 }],
                "status": 1,
            })));
        }
        _ if !open => return Err("Only an open pull request can change that.".into()),
        _ => {}
    }
    match change {
        Change::Body { body, expected } => {
            if !is_same_text(&text(&pr["description"]), expected) {
                return Err("The description changed on Azure DevOps while you were writing, so it wasn't saved.".into());
            }
            rest(place.update().send("PATCH", Some(json!({ "description": body }))))
        }
        Change::Label { name, add: true } => {
            let name = name.trim();
            if name.is_empty() {
                return Err("Name the label first.".into());
            }
            rest(place.call("pullRequestLabels").send("POST", Some(json!({ "name": name }))))
        }
        Change::Label { name, add: false } => {
            let id = rows(labels)
                .find(|label| text(&label["name"]).eq_ignore_ascii_case(name))
                .and_then(|label| label["id"].as_str())
                .filter(|id| az::is_guid(id))
                .ok_or("That label isn't on it anymore.")?;
            rest(place.call("pullRequestLabels").route("labelIdOrName", id).send("DELETE", None))
        }
        Change::Reviewer { login, add } => {
            let request = place.call("pullRequestReviewers").route("reviewerId", login.as_str());
            rest(if *add {
                request.send("PUT", Some(json!({ "id": login })))
            } else {
                request.send("DELETE", None)
            })
        }
        Change::Review { verdict, body, commit, .. } => {
            // A vote covers whatever the head is, so it has to be the one the
            // person saw.
            check_head(pr, commit)?;
            let mut calls = match verdict {
                Verdict::Approve => vec![Write::Vote("approve")],
                Verdict::RequestChanges => vec![Write::Vote("wait-for-author")],
                Verdict::Comment => Vec::new(),
            };
            let body = body.trim();
            if !body.is_empty() {
                calls.push(Write::Rest(thread(json!({
                    "comments": [{ "parentCommentId": 0, "content": body, "commentType": 1 }],
                    "status": 1,
                }))));
            }
            Ok(calls)
        }
        Change::LineComment { comment, commit } => {
            check_head(pr, commit)?;
            let body = comment.checked()?;
            let end = comment.end;
            // One side only: a range that crosses sides goes on the last line's.
            let start = comment.first().filter(|start| start.is_removed() == end.is_removed()).unwrap_or(end);
            let (side, path) = if end.is_removed() {
                ("left", comment.old_path.as_deref().unwrap_or(&comment.path))
            } else {
                ("right", comment.path.as_str())
            };
            let mut context = json!({ "filePath": format!("/{}", path.trim_start_matches('/')) });
            context[format!("{side}FileStart")] = json!({ "line": start.line(), "offset": 1 });
            context[format!("{side}FileEnd")] = json!({ "line": end.line(), "offset": 1 });
            rest(thread(json!({
                "comments": [{ "parentCommentId": 0, "content": body, "commentType": 1 }],
                "status": 1,
                "threadContext": context,
            })))
        }
        Change::Reply { thread, body } => rest(
            place
                .call("pullRequestThreadComments")
                .route("threadId", thread_id(thread)?.to_string())
                .send("POST", Some(json!({ "content": reply_text(body)?, "parentCommentId": 1, "commentType": 1 }))),
        ),
        Change::Resolve { thread, on } => rest(
            place
                .call("pullRequestThreads")
                .route("threadId", thread_id(thread)?.to_string())
                .send("PATCH", Some(json!({ "status": if *on { "fixed" } else { "active" } }))),
        ),
        Change::Draft { on } => {
            if pr["isDraft"] == *on {
                return Ok(Vec::new());
            }
            rest(place.update().send("PATCH", Some(json!({ "isDraft": on }))))
        }
        Change::Close { .. } => rest(place.update().send("PATCH", Some(json!({ "status": "abandoned" })))),
        Change::Merge { method, commit, .. } => {
            let head = check_head(pr, commit)?;
            check_mergeable(pr, policies)?;
            let strategy = strategy_for(*method, policies).ok_or("The branch's policy doesn't allow that way of merging.")?;
            rest(place.update().send(
                "PATCH",
                Some(json!({
                    "status": "completed",
                    // Azure refuses it when the branch moved since.
                    "lastMergeSourceCommit": { "commitId": head },
                    "completionOptions": completion(pr, strategy),
                })),
            ))
        }
        Change::Assignee { .. } | Change::AskCubic | Change::Comment { .. } => {
            unreachable!("answered above")
        },
    }
}

/// The options already set, which an update replaces as a whole, with the
/// strategy chosen.
fn completion(pr: &Value, strategy: &str) -> Value {
    let mut options: serde_json::Map<String, Value> = pr["completionOptions"]
        .as_object()
        .map(|options| {
            options
                .iter()
                .filter(|(_, value)| !value.is_null())
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect()
        })
        .unwrap_or_default();
    options.remove("squashMerge");
    options.remove("bypassPolicy");
    options.remove("bypassReason");
    options.insert("mergeStrategy".into(), json!(strategy));
    Value::Object(options)
}

/// The head the person saw, in full, when it's still the head.
fn check_head(pr: &Value, commit: &str) -> Result<String, String> {
    let head = text(&pr["lastMergeSourceCommit"]["commitId"]);
    if same_commit(&head, commit) {
        Ok(head)
    } else {
        Err("Something was pushed since you looked. Look at it again first.".into())
    }
}

/// Azure's own state, right before completing it. Nothing gets past a policy.
fn check_mergeable(pr: &Value, policies: &[Value]) -> Result<(), String> {
    if pr["isDraft"] == true {
        return Err("It's still a draft, so it wasn't merged.".into());
    }
    match pr["mergeStatus"].as_str().map(str::to_lowercase).as_deref() {
        Some("succeeded") => {}
        Some("conflicts" | "failure" | "rejectedbypolicy") => {
            return Err("The branch has conflicts, so it wasn't merged.".into());
        }
        _ => {
            return Err(
                "Azure DevOps is still checking if it can merge. Try again in a moment.".into(),
            );
        }
    }
    if unmet(policies).is_some() {
        return Err("The branch's policies aren't met, so it wasn't merged.".into());
    }
    Ok(())
}

fn thread_id(thread: &str) -> Result<u64, String> {
    thread
        .parse()
        .ok()
        .filter(|id| *id > 0)
        .ok_or_else(|| "That isn't a conversation.".into())
}

fn vote_on(place: &Place, vote: &'static str) -> Result<(), String> {
    az::write(&[
        "repos".into(),
        "pr".into(),
        "set-vote".into(),
        "--detect".into(),
        "false".into(),
        "--id".into(),
        place.number.to_string(),
        format!("--vote={vote}"),
        organization_arg(&place.organization),
    ])
    .map(|_| ())
}

/// Auto-complete, Azure's auto-merge, on for the head the person saw or off.
pub(super) fn edit_extra(link: &AzureLink, extra: &Extra) -> Result<(), String> {
    let Extra::AutoMerge { on, method, commit } = extra else {
        return Err("rcode can't do that on Azure DevOps yet.".into());
    };
    let (pr, place) = read_pull_request(link)?;
    if pr["status"] != "active" {
        return Err("Only an open pull request can change that.".into());
    }
    let update = |on: bool| {
        az::write(&[
            "repos".into(),
            "pr".into(),
            "update".into(),
            "--detect".into(),
            "false".into(),
            "--id".into(),
            place.number.to_string(),
            format!("--auto-complete={on}"),
            organization_arg(&place.organization),
        ])
        .map(|_| ())
    };
    if !on {
        return update(false);
    }
    if pr["isDraft"] == true {
        return Err("A draft can't complete by itself. Publish it first.".into());
    }
    check_head(&pr, commit.as_deref().unwrap_or_default())?;
    if let Some(method) = method {
        let policies = policies(&place)?.as_array().cloned().unwrap_or_default();
        let strategy = strategy_for(*method, &policies)
            .ok_or("The branch's policy doesn't allow that way of merging.")?;
        // `az repos pr update` only says squash or not, so the strategy goes
        // first, and auto-complete keeps it.
        az::invoke(
            &place.organization,
            &place.update().send(
                "PATCH",
                Some(json!({ "completionOptions": completion(&pr, strategy) })),
            ),
        )?;
    }
    // Auto-complete needs the account's own id, which `az` looks up.
    update(true)
}

/// The pull request a link leads to, for a chat.
pub(super) fn find(link: &AzureLink, wanted: &str) -> Result<Option<Found>, String> {
    let (pr, _) = read_pull_request(link)?;
    Ok(found(
        &link.repo.organization,
        wanted,
        &pr,
        &az::me().unwrap_or_default(),
    ))
}

/// The pull request of each branch and `#n` of a repository, for chats.
pub(super) fn find_in(repo: &Repo, wanted: &[String]) -> Result<Vec<Found>, String> {
    let me = az::me().unwrap_or_default();
    // Names were checked when the remote was read, and go joined to their
    // option, so none reads as a file or an option.
    let repository = az::read(&[
        "repos".into(),
        "show".into(),
        "--detect".into(),
        "false".into(),
        format!("--repository={}", repo.name),
        format!("--project={}", repo.project),
        organization_arg(&repo.organization),
    ])?;
    let trunk = az::branch(&text(&repository["defaultBranch"]));
    let (Some(project), Some(id)) = (
        repository["project"]["id"]
            .as_str()
            .filter(|id| az::is_guid(id)),
        repository["id"].as_str().filter(|id| az::is_guid(id)),
    ) else {
        return Err("Azure DevOps couldn't be read.".into());
    };
    let (me, trunk) = (&me, &trunk);
    let answers = bounded(wanted, 4, |value| -> Result<Option<Found>, String> {
        if let Some(number) = wanted_number(value) {
            let pr = show(&repo.organization, number)?;
            let same = repo_of(&repo.organization, &pr).is_some_and(|found| found.is(repo));
            return Ok(found(&repo.organization, value, &pr, me).filter(|_| same));
        }
        if value == trunk || value.is_empty() {
            return Ok(None);
        }
        let rows = list(
            &repo.organization,
            &[
                format!("--project={project}"),
                format!("--repository={id}"),
                format!("--source-branch=refs/heads/{value}"),
                "--status=all".into(),
                "--top=20".into(),
            ],
        )?;
        Ok(pick(
            rows.iter()
                .filter_map(|pr| {
                    let found = found(&repo.organization, value, pr, me)?;
                    let is_stranger = pr["forkSource"].is_object() && !found.is_mine;
                    Some((found, is_stranger))
                })
                .collect(),
        ))
    });
    collect_found(answers)
}

fn found(organization: &str, wanted: &str, pr: &Value, me: &str) -> Option<Found> {
    Some(Found {
        wanted: wanted.to_owned(),
        summary: summary(organization, pr)?,
        is_mine: is_me(&pr["createdBy"], me),
    })
}

#[cfg(test)]
mod tests;
