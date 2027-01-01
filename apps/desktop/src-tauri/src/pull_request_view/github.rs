//! GitHub, through its own CLI. GraphQL for reads, REST for writes.
use super::{
    Attaches, AutoMerge, COMMENTS_GO_TOGETHER, Change, ChangedFile, Check, CheckLog, Cli, Commit,
    Event, Extra, Host, Label, LineComments, Merging, Method, NewFile, Person, Position,
    PullRequestChoices, PullRequestDetail, PullRequestInbox, PullRequestSummary, Reviewer,
    StackedOn, Supports, Thread, ThreadComment, Verdict, attach_args, encode, files,
    is_commit, is_same_text, optional, reply_text, run_blocking, text,
};
use crate::cli::{environment, process};
use serde_json::{Value, json};
use std::collections::HashSet;

use super::{LISTED, LISTED_CLOSED};

mod stack;
pub(super) use stack::{RebaseProgress, RebaseReport, SeenHead, StackPlan};

/// Reads the whole stack a pull request is in.
pub(super) fn stack_plan(link: &Link) -> Result<StackPlan, String> {
    stack::plan(&stack::Cli, link)
}

/// Merges one pull request of a stack, after the ones below it.
pub(super) fn stack_merge(
    link: &Link,
    method: Method,
    commit: &str,
    bypass: bool,
    base: Option<&str>,
) -> Result<(), String> {
    stack::merge_one(&stack::Cli, link, method, commit, bypass, base)
}

/// Merges GitHub's own stack up to `link` in one request. Returns whether it
/// went into the merge queue.
pub(super) fn stack_merge_native(
    link: &Link,
    method: Method,
    heads: &[SeenHead],
    bypass: bool,
) -> Result<bool, String> {
    stack::merge_native(&stack::Cli, link, method, heads, bypass)
}

/// Rebases every pull request of the stack onto the one below it.
pub(super) fn stack_rebase(
    link: &Link,
    heads: &[SeenHead],
    on_progress: impl FnMut(RebaseProgress),
) -> Result<RebaseReport, String> {
    let git = || {
        let folder = tempfile::Builder::new()
            .prefix("rcode-stack-")
            .tempdir()
            .map_err(|_| "A folder for the rebase couldn't be made.".to_owned())?;
        let env = environment::get(false);
        let git = super::stack_rebase::Git::new(
            folder.path(),
            "https",
            crate::projects::gh_credentials(&env),
            Vec::new(),
        )?;
        Ok((folder, git))
    };
    stack::rebase(&stack::Cli, git, stack::remote_url, link, heads, on_progress)
}

const HOST: Host = Host::Github;

/// What GitHub can do, all of it.
const SUPPORTS: Supports = Supports {
    labels: true,
    assignees: true,
    reviewers: true,
    drafts: true,
    reopen: true,
    approve: true,
    request_changes: true,
    comment: true,
    cubic: true,
    line_comments: LineComments::Together,
    line_ranges: true,
    check_logs: true,
    rerun: true,
    auto_merge: true,
    viewed_files: true,
};

const SUMMARY_FIELDS: &str = "... on PullRequest { number title url state isDraft body createdAt updatedAt mergedAt closedAt additions deletions changedFiles baseRefName headRefName headRefOid isCrossRepository reviewDecision mergeable \
     author { login avatarUrl } repository { nameWithOwner } \
     commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }";

const PERSON: &str = "author { __typename login avatarUrl }";

impl Method {
    /// The name GitHub's REST API has for it.
    fn name(self) -> &'static str {
        match self {
            Self::Merge => "merge",
            Self::Squash => "squash",
            Self::Rebase => "rebase",
        }
    }

    /// The name its GraphQL API has for it.
    fn graphql(self) -> &'static str {
        match self {
            Self::Merge => "MERGE",
            Self::Squash => "SQUASH",
            Self::Rebase => "REBASE",
        }
    }

    /// Reads the name its GraphQL API has for it.
    fn parse(value: &Value) -> Option<Self> {
        match value.as_str()? {
            "MERGE" => Some(Self::Merge),
            "SQUASH" => Some(Self::Squash),
            "REBASE" => Some(Self::Rebase),
            _ => None,
        }
    }
}

/// The pull requests this account has something to do with, each in the first
/// list it fits and the latest first. Each list is a request of its own, all
/// at once: together in one, GitHub takes twice as long.
pub(super) async fn read_inbox() -> Result<PullRequestInbox, String> {
    run_blocking(HOST, move || {
        let answers = read_together(&inbox_queries(), &[])?;
        parse_inbox(&merge_inbox(answers))
    })
    .await
}

fn inbox_queries() -> Vec<String> {
    let search = |name: &str, filter: &str, first: usize| {
        format!(
            "query {{ {name}: search(query: \"is:pr archived:false {filter} sort:updated-desc\", type: ISSUE, first: {first}) {{ nodes {{ {SUMMARY_FIELDS} }} }} }}"
        )
    };
    vec![
        format!(
            "query {{ viewer {{ login watching(first: 100) {{ nodes {{ isArchived \
             pullRequests(states: OPEN, first: 10, orderBy: {{ field: UPDATED_AT, direction: DESC }}) {{ nodes {{ {SUMMARY_FIELDS} }} }} }} }} }} }}"
        ),
        search("review", "is:open review-requested:@me", LISTED),
        search("mine", "is:open author:@me", LISTED),
        search("assigned", "is:open assignee:@me", LISTED),
        search("involved", "is:open involves:@me", LISTED),
        search("reviewed", "is:open reviewed-by:@me", LISTED),
        search("closed", "is:closed involves:@me", LISTED_CLOSED),
    ]
}

/// Puts the lists back together as if they came in one answer.
fn merge_inbox(answers: Vec<Value>) -> Value {
    let mut data = serde_json::Map::new();
    for mut answer in answers {
        if let Some(part) = answer["data"].as_object_mut() {
            data.append(part);
        }
    }
    json!({ "data": data })
}

/// What the list knows about one pull request, for one opened from elsewhere:
/// enough to show it while the rest is read, in half the time.
pub(super) async fn read_preview(
    url: String,
) -> Result<PullRequestSummary, String> {
    run_blocking(HOST, move || {
        let link = Link::parse(&url).ok_or("That isn't a GitHub pull request link.")?;
        let answer = read_answer(&gh_query(
            &pull_request_query(SUMMARY_FIELDS),
            &link.variables(),
        )?)?;
        summary(&answer["data"]["repository"]["pullRequest"])
            .ok_or_else(|| "GitHub doesn't know that pull request.".into())
    })
    .await
}

/// One pull request, with its conversation, checks, commits and files. The
/// slow parts are requests of their own, at the same time as the rest.
pub(super) async fn read_detail(
    url: String,
) -> Result<PullRequestDetail, String> {
    run_blocking(HOST, move || {
        let link = Link::parse(&url).ok_or("That isn't a GitHub pull request link.")?;
        let variables = link.variables();
        let read = |fields: &str| -> Result<Value, String> {
            let answer = gh_query(&pull_request_query(fields), &variables)?;
            Ok(read_answer(&answer)?["data"]["repository"]["pullRequest"].take())
        };
        let (main, threads, rules) = std::thread::scope(|scope| {
            let threads = scope.spawn(|| read(&threads_fields()));
            let rules = scope.spawn(|| {
                let pr = read(RULES_FIELDS)?;
                let can_bypass = can_bypass(&link, &pr);
                Ok::<_, String>((pr, can_bypass))
            });
            let main = read(&detail_fields());
            (main, threads.join(), rules.join())
        });
        let lost = |_| "GitHub didn't answer.".to_owned();
        let mut pr = main?;
        let mut threads = threads.map_err(lost)??;
        let (mut rules, can_bypass) = rules.map_err(lost)??;
        if pr.is_object() {
            pr["reviewThreads"] = threads["reviewThreads"].take();
            pr["baseRef"] = rules["baseRef"].take();
        }
        let mut detail = parse_pull_request(&pr)?;
        detail.merging.can_bypass = can_bypass;
        Ok(detail)
    })
    .await
}

/// Whether this account may merge past the rules. The rulesets are only asked
/// for when something holds the merge back.
fn can_bypass(link: &Link, pr: &Value) -> bool {
    let merging = read_merging(pr);
    merging.can_bypass
        || (merging.can_merge
            && matches!(merging.status.as_str(), "blocked" | "behind")
            && can_bypass_rulesets(link, pr))
}

/// The pull request's whole diff, as one unified patch.
pub(super) fn diff(link: &Link) -> Result<String, String> {
    let path = format!("repos/{}/{}/pulls/{}", link.owner, link.name, link.number);
    let diff = gh(&["api", &path, "-H", "Accept: application/vnd.github.v3.diff"])?;
    super::cut_diff(diff)
}

/// Who can review or be assigned, and the labels the repository has.
pub(super) fn choices(link: &Link) -> Result<PullRequestChoices, String> {
    {
        let answer = read_answer(&gh(&[
            "api",
            "graphql",
            "-f",
            "query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { \
             assignableUsers(first: 100) { nodes { login avatarUrl } } \
             labels(first: 100, orderBy: { field: NAME, direction: ASC }) { nodes { name color } } } }",
            "-f",
            &format!("owner={}", link.owner),
            "-f",
            &format!("name={}", link.name),
        ])?)?;
        let repository = &answer["data"]["repository"];
        Ok(PullRequestChoices {
            people: nodes(&repository["assignableUsers"])
                .iter()
                .filter_map(person)
                .collect(),
            labels: labels(&repository["labels"]),
        })
    }
}

/// Makes one change the person asked for.
pub(super) fn edit(link: &Link, change: &Change) -> Result<(), String> {
    if let Change::Body { expected, .. } = change {
        let path = format!("repos/{}/{}/pulls/{}", link.owner, link.name, link.number);
        let current: Value =
            serde_json::from_str(&gh(&["api", &path])?).map_err(|_| "GitHub couldn't be read.")?;
        if !is_same_text(&text(&current["body"]), expected) {
            return Err(
                "The description changed on GitHub while you were writing, so it wasn't saved."
                    .into(),
            );
        }
    }
    if let Change::Merge { bypass, .. } = change {
        check_mergeable(&merge_status(link)?, *bypass)?;
    }
    if let Change::Reply { thread, .. } | Change::Resolve { thread, .. } = change {
        check_thread(link, thread)?;
    }
    let args = change_args(link, change)?;
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let input = review_comments(change)?.map(|review| review.to_string());
    let result = run_gh(&args, input.as_deref())?;
    if result.success() {
        return Ok(());
    }
    Err(write_failure(result.status.is_none(), &result.combined()))
}

/// Comments with pictures and videos, which `gh` uploads.
pub(super) fn comment_with_files(link: &Link, body: &str, files: &[NewFile]) -> Result<(), String> {
    let cli = Cli {
        binary: "gh",
        host: HOST,
    };
    let staged = files::stage(files)?;
    cli.upload(&comment_args(link, &staged.files), Some(body))
        .map(|_| ())
}

fn comment_args(link: &Link, files: &[NewFile]) -> Vec<String> {
    [
        "pr",
        "comment",
        &link.number.to_string(),
        "--repo",
        &format!("{}/{}", link.owner, link.name),
        "--body-file",
        "-",
    ]
    .map(str::to_owned)
    .into_iter()
    .chain(attach_args("--attach", files))
    .collect()
}

/// Makes one of the changes only some hosts have.
pub(super) fn edit_extra(link: &Link, extra: &Extra) -> Result<(), String> {
    match extra {
        Extra::Rerun { check } => rerun(link, check.as_deref()),
        Extra::AutoMerge { on, method, commit } => auto_merge(link, *on, *method, commit.as_deref()),
        Extra::Viewed { path, on } => mark_viewed(link, path, *on),
    }
}

/// What rerunning and reading logs need of the head's checks.
#[derive(Debug)]
struct HeadCheck {
    name: String,
    url: Option<String>,
    failed: bool,
    /// The GitHub Actions run and job, when it is one of this repository's.
    job: Option<(u64, u64)>,
}

/// The checks of the head commit as GitHub has them now, since the page can
/// be minutes old.
fn head_checks(link: &Link) -> Result<Vec<HeadCheck>, String> {
    let answer = read_answer(&gh_query(
        &pull_request_query(
            "lastCommit: commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename \
             ... on CheckRun { name status conclusion detailsUrl } \
             ... on StatusContext { context state targetUrl } } } } } } }",
        ),
        &link.variables(),
    )?)?;
    let pr = &answer["data"]["repository"]["pullRequest"];
    if pr.is_null() {
        return Err("GitHub doesn't know that pull request.".into());
    }
    let contexts = &pr["lastCommit"]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"];
    Ok(read_checks(contexts)
        .into_iter()
        .map(|check| HeadCheck {
            // The page counts a cancelled one as failed too, and GitHub runs it
            // again with the failed jobs.
            failed: matches!(check.status, "failed" | "cancelled"),
            job: check
                .url
                .as_deref()
                .and_then(actions_job)
                .filter(|(owner, name, _, _)| {
                    owner.eq_ignore_ascii_case(&link.owner) && name.eq_ignore_ascii_case(&link.name)
                })
                .map(|(_, _, run, job)| (run, job)),
            name: check.name,
            url: check.url,
        })
        .collect())
}

/// The checks a request is about: the one named, or every failed one.
fn chosen_checks(checks: Vec<HeadCheck>, wanted: Option<&str>) -> Result<Vec<HeadCheck>, String> {
    match wanted.map(str::trim) {
        Some(name) => {
            let found: Vec<_> = checks
                .into_iter()
                .filter(|check| check.name.eq_ignore_ascii_case(name))
                .collect();
            if found.is_empty() {
                Err(format!("The head commit has no check named {name:?}."))
            } else {
                Ok(found)
            }
        }
        None => {
            let failed: Vec<_> = checks.into_iter().filter(|check| check.failed).collect();
            if failed.is_empty() {
                Err("None of its checks failed.".into())
            } else {
                Ok(failed)
            }
        }
    }
}

/// The owner, repository, run and job of a GitHub Actions job's link:
/// `https://github.com/<owner>/<name>/actions/runs/<run>/job/<job>`.
fn actions_job(url: &str) -> Option<(String, String, u64, u64)> {
    let rest = url.strip_prefix("https://github.com/")?;
    let rest = rest.split(['?', '#']).next()?;
    let parts: Vec<&str> = rest.split('/').collect();
    let [owner, name, "actions", "runs", run, "job" | "jobs", job, ..] = parts[..] else {
        return None;
    };
    let number = |text: &str| text.parse::<u64>().ok().filter(|number| *number > 0);
    Some((owner.to_owned(), name.to_owned(), number(run)?, number(job)?))
}

/// Runs the failed checks again, or the one named. A run whose failed jobs
/// are all asked for runs them again in one call, since GitHub refuses a
/// second job of a run while the first runs again.
fn rerun(link: &Link, wanted: Option<&str>) -> Result<(), String> {
    let checks = chosen_checks(head_checks(link)?, wanted)?;
    let jobs: Vec<_> = checks.iter().filter_map(|check| check.job).collect();
    if jobs.is_empty() {
        return Err(
            "Only GitHub Actions jobs can be run again from rcode. Run the others from where they come from."
                .into(),
        );
    }
    let root = format!("repos/{}/{}/actions", link.owner, link.name);
    let mut runs: Vec<u64> = jobs.iter().map(|(run, _)| *run).collect();
    runs.sort_unstable();
    runs.dedup();
    let paths: Vec<String> = if wanted.is_some() {
        jobs.iter()
            .map(|(_, job)| format!("{root}/jobs/{job}/rerun"))
            .take(1)
            .collect()
    } else {
        runs.iter()
            .map(|run| format!("{root}/runs/{run}/rerun-failed-jobs"))
            .collect()
    };
    for path in paths {
        let result = run_gh(&["api", "-X", "POST", &path], None)?;
        if !result.success() {
            return Err(write_failure(result.status.is_none(), &result.combined()));
        }
    }
    Ok(())
}

/// Turns auto-merge on for the head the person saw, or off.
fn auto_merge(
    link: &Link,
    on: bool,
    method: Option<Method>,
    commit: Option<&str>,
) -> Result<(), String> {
    let id = node_id(link)?;
    let (query, mut variables) = if on {
        let method = method.ok_or("Choose how to merge first.")?;
        let commit = commit.filter(|commit| is_commit(commit)).ok_or("That isn't a commit.")?;
        (
            "mutation($id: ID!, $method: PullRequestMergeMethod!, $head: GitObjectID!) { \
             enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method, expectedHeadOid: $head }) \
             { pullRequest { id } } }",
            vec![
                format!("method={}", method.graphql()),
                format!("head={commit}"),
            ],
        )
    } else {
        (
            "mutation($id: ID!) { disablePullRequestAutoMerge(input: { pullRequestId: $id }) { pullRequest { id } } }",
            Vec::new(),
        )
    };
    variables.insert(0, format!("id={id}"));
    write_graphql(query, &variables)
}

/// Marks a file of the pull request as viewed by this account, or not.
fn mark_viewed(link: &Link, path: &str, on: bool) -> Result<(), String> {
    if path.is_empty() || path.len() > 4096 || path.contains('\0') {
        return Err("That isn't a file of this pull request.".into());
    }
    let id = node_id(link)?;
    let query = if on {
        "mutation($id: ID!, $path: String!) { markFileAsViewed(input: { pullRequestId: $id, path: $path }) { clientMutationId } }"
    } else {
        "mutation($id: ID!, $path: String!) { unmarkFileAsViewed(input: { pullRequestId: $id, path: $path }) { clientMutationId } }"
    };
    write_graphql(query, &[format!("id={id}"), format!("path={path}")])
}

/// The pull request's GraphQL id, which its mutations take.
fn node_id(link: &Link) -> Result<String, String> {
    let answer = read_answer(&gh_query(&pull_request_query("id"), &link.variables())?)?;
    let id = text(&answer["data"]["repository"]["pullRequest"]["id"]);
    if is_node_id(&id) {
        Ok(id)
    } else {
        Err("GitHub doesn't know that pull request.".into())
    }
}

/// Runs a mutation. `-f` takes each value as it is.
fn write_graphql(query: &str, variables: &[String]) -> Result<(), String> {
    let query = format!("query={query}");
    let mut args = vec!["api", "graphql", "-f", &query];
    for variable in variables {
        args.extend(["-f", variable.as_str()]);
    }
    let result = run_gh(&args, None)?;
    if !result.success() {
        return Err(write_failure(result.status.is_none(), &result.combined()));
    }
    // GraphQL answers its refusals with a success.
    match read_answer(&result.text()) {
        Ok(answer) if answer["errors"][0]["message"].is_string() => Err(format!(
            "GitHub didn't accept that: {}.",
            text(&answer["errors"][0]["message"]).trim_end_matches('.')
        )),
        Ok(_) => Ok(()),
        Err(message) => Err(format!("GitHub didn't accept that: {}.", message.trim_end_matches('.'))),
    }
}

/// The logs of the failed checks of the head, or of the one named.
pub(super) fn check_logs(
    link: &Link,
    wanted: Option<&str>,
    lines: usize,
) -> Result<Vec<CheckLog>, String> {
    let checks = chosen_checks(head_checks(link)?, wanted)?;
    let checks: Vec<_> = checks.into_iter().take(MAX_LOGS).collect();
    let logs = super::bounded(&checks, 4, |check| check_log(link, check, lines));
    Ok(logs
        .into_iter()
        .zip(&checks)
        .map(|(log, check)| {
            log.unwrap_or_else(|| CheckLog {
                name: check.name.clone(),
                url: check.url.clone(),
                failed_steps: Vec::new(),
                log: None,
                is_cut: false,
                detail: Some("GitHub didn't answer.".into()),
            })
        })
        .collect())
}

/// The most checks whose logs one request reads.
const MAX_LOGS: usize = 8;

fn check_log(link: &Link, check: &HeadCheck, lines: usize) -> CheckLog {
    let mut log = CheckLog {
        name: check.name.clone(),
        url: check.url.clone(),
        failed_steps: Vec::new(),
        log: None,
        is_cut: false,
        detail: None,
    };
    let Some((_, job)) = check.job else {
        log.detail = Some(
            "It isn't a GitHub Actions job of this repository, so GitHub keeps no log of it.".into(),
        );
        return log;
    };
    let root = format!("repos/{}/{}/actions/jobs/{job}", link.owner, link.name);
    let (steps, raw) = std::thread::scope(|scope| {
        let steps = scope.spawn(|| gh(&["api", &root]));
        let logs = format!("{root}/logs");
        let raw = run_gh(&["api", &logs], None);
        (steps.join().ok(), raw)
    });
    if let Some(Ok(job)) = steps
        && let Ok(job) = serde_json::from_str::<Value>(&job)
    {
        log.failed_steps = failed_steps(&job);
    }
    match raw {
        Ok(result) if result.success() => {
            let (text, is_cut) = super::cut_log(&super::clean_log(&result.text()), lines);
            log.log = Some(text);
            log.is_cut = is_cut;
            if result.stdout.len() >= super::MAX_ANSWER_BYTES {
                log.detail = Some("The log is too long to read whole, so this is from its start.".into());
            }
        }
        Ok(result) => {
            log.detail = Some(if result.combined().to_lowercase().contains("http 410") {
                "GitHub no longer keeps this log.".into()
            } else {
                failure(result.status.is_none(), &result.combined())
            });
        }
        Err(message) => log.detail = Some(message),
    }
    log
}

/// The names of a job's steps that failed, from its REST answer.
fn failed_steps(job: &Value) -> Vec<String> {
    job["steps"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .filter(|step| matches!(step["conclusion"].as_str(), Some("failure" | "timed_out" | "cancelled")))
        .filter_map(|step| optional(&step["name"]))
        .collect()
}

/// Refuses a conversation that isn't on this pull request.
fn check_thread(link: &Link, thread: &str) -> Result<(), String> {
    if !is_node_id(thread) {
        return Err("That isn't a conversation.".into());
    }
    let answer = read_answer(&gh(&[
        "api",
        "graphql",
        "-f",
        "query=query($thread: ID!) { node(id: $thread) { ... on PullRequestReviewThread { \
         pullRequest { number repository { nameWithOwner } } } } }",
        "-f",
        &format!("thread={thread}"),
    ])?)?;
    let found = &answer["data"]["node"]["pullRequest"];
    let repository = format!("{}/{}", link.owner, link.name);
    if found["number"] == link.number
        && text(&found["repository"]["nameWithOwner"]).eq_ignore_ascii_case(&repository)
    {
        Ok(())
    } else {
        Err("That conversation isn't on this pull request anymore.".into())
    }
}

/// An id GitHub gives, which never needs quoting.
fn is_node_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 200
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_=+/".contains(&byte))
}

/// How GitHub sees the merge right now, since the page can be minutes old.
fn merge_status(link: &Link) -> Result<String, String> {
    let answer = read_answer(&gh(&[
        "api",
        "graphql",
        "-f",
        "query=query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { \
         pullRequest(number: $number) { mergeStateStatus } } }",
        "-f",
        &format!("owner={}", link.owner),
        "-f",
        &format!("name={}", link.name),
        "-F",
        &format!("number={}", link.number),
    ])?)?;
    Ok(text(
        &answer["data"]["repository"]["pullRequest"]["mergeStateStatus"],
    ))
}

fn check_mergeable(status: &str, bypass: bool) -> Result<(), String> {
    match status {
        "CLEAN" | "UNSTABLE" | "HAS_HOOKS" => Ok(()),
        "DIRTY" => Err("The branch has conflicts, so it wasn't merged.".into()),
        "DRAFT" => Err("It's still a draft, so it wasn't merged.".into()),
        "BLOCKED" | "BEHIND" if bypass => Ok(()),
        "BLOCKED" => Err("The branch's rules aren't met, so it wasn't merged.".into()),
        "BEHIND" => Err("The branch is behind its base, so it wasn't merged.".into()),
        _ => Err("GitHub is still checking if it can merge. Try again in a moment.".into()),
    }
}

fn change_args(link: &Link, change: &Change) -> Result<Vec<String>, String> {
    let repo = format!("repos/{}/{}", link.owner, link.name);
    let number = link.number;
    let method = |add: bool| if add { "POST" } else { "DELETE" };
    let is_login = |login: &str| {
        !login.is_empty()
            && login.len() <= 100
            && login
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
    };
    if let Change::Review {
        verdict,
        body,
        commit,
        comments,
    } = change
    {
        if !comments.is_empty() {
            review_event(*verdict, body, commit, true)?;
            // They don't fit in fields, so the whole review goes on stdin.
            return Ok([
                "api",
                "-X",
                "POST",
                &format!("{repo}/pulls/{number}/reviews"),
                "--input",
                "-",
            ]
            .map(str::to_owned)
            .into());
        }
        return review_args(&repo, number, *verdict, body, commit);
    }
    if let Change::Reply { thread, body } = change {
        return thread_args(
            "mutation($thread: ID!, $body: String!) { addPullRequestReviewThreadReply(input: \
             { pullRequestReviewThreadId: $thread, body: $body }) { comment { id } } }",
            thread,
            Some(reply_text(body)?),
        );
    }
    if let Change::Resolve { thread, on } = change {
        let query = if *on {
            "mutation($thread: ID!) { resolveReviewThread(input: { threadId: $thread }) { thread { id } } }"
        } else {
            "mutation($thread: ID!) { unresolveReviewThread(input: { threadId: $thread }) { thread { id } } }"
        };
        return thread_args(query, thread, None);
    }
    if let Change::Merge { method, commit, .. } = change {
        if !is_commit(commit) {
            return Err("That isn't a commit.".into());
        }
        return Ok([
            "api",
            "-X",
            "PUT",
            &format!("{repo}/pulls/{number}/merge"),
            "-f",
            &format!("merge_method={}", method.name()),
            // GitHub refuses when something was pushed since.
            "-f",
            &format!("sha={commit}"),
        ]
        .map(str::to_owned)
        .into());
    }
    if let Change::Draft { on } = change {
        // The REST API can't do this one.
        let repo = format!("{}/{}", link.owner, link.name);
        let mut args = vec!["pr", "ready", "--repo", &repo];
        if *on {
            args.push("--undo");
        }
        let mut args: Vec<_> = args.into_iter().map(str::to_owned).collect();
        args.push(number.to_string());
        return Ok(args);
    }
    // `-f` takes a value as it is, so a text can't name a file to send.
    let (method, path, field) = match change {
        Change::Body { body, .. } => (
            "PATCH",
            format!("{repo}/pulls/{number}"),
            Some(format!("body={body}")),
        ),
        Change::Label { name, add: true } => (
            "POST",
            format!("{repo}/issues/{number}/labels"),
            Some(format!("labels[]={name}")),
        ),
        // Without a name this path would remove every label.
        Change::Label { name, .. } if name.trim().is_empty() => {
            return Err("That label has no name.".into());
        }
        Change::Label { name, .. } => (
            "DELETE",
            format!("{repo}/issues/{number}/labels/{}", encode(name)),
            None,
        ),
        Change::Assignee { login, .. } | Change::Reviewer { login, .. } if !is_login(login) => {
            return Err("That isn't a GitHub account.".into());
        }
        Change::Assignee { login, add } => (
            method(*add),
            format!("{repo}/issues/{number}/assignees"),
            Some(format!("assignees[]={login}")),
        ),
        Change::Reviewer { login, add } => (
            method(*add),
            format!("{repo}/pulls/{number}/requested_reviewers"),
            Some(format!("reviewers[]={login}")),
        ),
        Change::Close { on } => (
            "PATCH",
            format!("{repo}/pulls/{number}"),
            Some(format!("state={}", if *on { "closed" } else { "open" })),
        ),
        Change::AskCubic => (
            "POST",
            format!("{repo}/issues/{number}/comments"),
            Some("body=@cubic-dev-ai review this PR".into()),
        ),
        Change::Comment { body } => (
            "POST",
            format!("{repo}/issues/{number}/comments"),
            Some(format!("body={}", reply_text(body)?)),
        ),
        Change::LineComment { .. } => return Err(COMMENTS_GO_TOGETHER.into()),
        Change::Review { .. }
        | Change::Merge { .. }
        | Change::Draft { .. }
        | Change::Reply { .. }
        | Change::Resolve { .. } => {
            unreachable!("they have their own arguments")
        }
    };
    let mut args = vec!["api".into(), "-X".into(), method.into(), path];
    if let Some(field) = field {
        args.extend(["-f".into(), field]);
    }
    Ok(args)
}

fn review_args(
    repo: &str,
    number: u32,
    verdict: Verdict,
    body: &str,
    commit: &str,
) -> Result<Vec<String>, String> {
    let event = review_event(verdict, body, commit, false)?;
    let body = body.trim();
    let mut args: Vec<String> = vec![
        "api".into(),
        "-X".into(),
        "POST".into(),
        format!("{repo}/pulls/{number}/reviews"),
        "-f".into(),
        format!("event={event}"),
        "-f".into(),
        format!("commit_id={commit}"),
    ];
    if !body.is_empty() {
        args.extend(["-f".into(), format!("body={body}")]);
    }
    Ok(args)
}

/// What GitHub calls a verdict, once the review can be sent. Comments on lines
/// say enough, except to request changes.
fn review_event(
    verdict: Verdict,
    body: &str,
    commit: &str,
    has_comments: bool,
) -> Result<&'static str, String> {
    if !is_commit(commit) {
        return Err("That isn't a commit.".into());
    }
    let needs_body = match verdict {
        Verdict::Approve => false,
        Verdict::Comment => !has_comments,
        Verdict::RequestChanges => true,
    };
    if needs_body && body.trim().is_empty() {
        return Err("Write something first.".into());
    }
    Ok(match verdict {
        Verdict::Approve => "APPROVE",
        Verdict::Comment => "COMMENT",
        Verdict::RequestChanges => "REQUEST_CHANGES",
    })
}

/// The arguments of a change to one conversation.
fn thread_args(query: &str, thread: &str, body: Option<&str>) -> Result<Vec<String>, String> {
    if !is_node_id(thread) {
        return Err("That isn't a conversation.".into());
    }
    let mut args = vec![
        "api".into(),
        "graphql".into(),
        "-f".into(),
        format!("query={query}"),
        "-f".into(),
        format!("thread={thread}"),
    ];
    if let Some(body) = body {
        args.extend(["-f".into(), format!("body={body}")]);
    }
    Ok(args)
}

/// A review with comments on lines, as GitHub takes it, or `None` for any
/// other change.
fn review_comments(change: &Change) -> Result<Option<Value>, String> {
    let Change::Review {
        verdict,
        body,
        commit,
        comments,
    } = change
    else {
        return Ok(None);
    };
    if comments.is_empty() {
        return Ok(None);
    }
    let side = |at: Position| if at.is_removed() { "LEFT" } else { "RIGHT" };
    let mut sent: Vec<Value> = Vec::new();
    for comment in comments {
        let body = comment.checked()?;
        let mut anchor = json!({
            "path": comment.path,
            "line": comment.end.line(),
            "side": side(comment.end),
        });
        if let Some(start) = comment.first() {
            anchor["start_line"] = json!(start.line());
            anchor["start_side"] = json!(side(start));
        }
        // GitHub fails on two comments about the very same lines.
        let same = sent.iter_mut().find(|sent| {
            ["path", "line", "side", "start_line", "start_side"]
                .iter()
                .all(|field| sent[*field] == anchor[*field])
        });
        if let Some(same) = same {
            same["body"] = json!(format!("{}\n\n{body}", text(&same["body"])));
        } else {
            anchor["body"] = json!(body);
            sent.push(anchor);
        }
    }
    let mut review = json!({
        "event": review_event(*verdict, body, commit, true)?,
        "commit_id": commit,
        "comments": sent,
    });
    if !body.trim().is_empty() {
        review["body"] = json!(body.trim());
    }
    Ok(Some(review))
}

/// Why a change wasn't made, in GitHub's words when it gives them.
fn write_failure(timed_out: bool, output: &str) -> String {
    if timed_out {
        return "GitHub took too long to answer. The change may have been made.".into();
    }
    let reason = output
        .lines()
        .find_map(|line| {
            let line = line.trim();
            line.strip_prefix("gh: ")
                .or_else(|| line.strip_prefix("GraphQL: "))
        })
        .map(|line| line.split(" (HTTP").next().unwrap_or(line).trim());
    let lower = output.to_lowercase();
    if lower.contains("http 401") || lower.contains("gh auth login") {
        return failure(false, output);
    }
    match reason {
        Some(reason) if !reason.is_empty() => {
            format!(
                "GitHub didn't accept that: {}",
                reason.trim_end_matches('.')
            ) + "."
        }
        _ => "Couldn't change it on GitHub. Try again in a moment.".into(),
    }
}

fn gh(args: &[&str]) -> Result<String, String> {
    let result = run_gh(args, None)?;
    if result.success() {
        return Ok(result.text());
    }
    Err(failure(result.status.is_none(), &result.combined()))
}

/// Runs a query. `-f` takes a value as it is, so a name can't mean anything
/// else, and `-F` reads a number.
fn gh_query(query: &str, variables: &[(&str, String)]) -> Result<String, String> {
    let query = format!("query={query}");
    let mut args = vec!["api", "graphql", "-f", &query];
    for (flag, value) in variables {
        args.extend([*flag, value.as_str()]);
    }
    gh(&args)
}

/// Runs several queries at the same time, and answers in their order.
fn read_together(queries: &[String], variables: &[(&str, String)]) -> Result<Vec<Value>, String> {
    std::thread::scope(|scope| {
        let answers: Vec<_> = queries
            .iter()
            .map(|query| scope.spawn(move || read_answer(&gh_query(query, variables)?)))
            .collect();
        answers
            .into_iter()
            .map(|answer| {
                answer
                    .join()
                    .map_err(|_| "GitHub didn't answer.".to_owned())?
            })
            .collect()
    })
}

fn run_gh(args: &[&str], input: Option<&str>) -> Result<process::Capture, String> {
    let env = environment::get(false);
    let gh = env.resolve("gh").ok_or("GitHub's CLI isn't installed.")?;
    let mut command = env.command(&gh);
    command.env("GH_PROMPT_DISABLED", "1").args(args);
    if let Some(home) = std::env::var_os("HOME") {
        command.current_dir(home);
    }
    super::feed(command, input).ok_or_else(|| "GitHub's CLI couldn't start.".into())
}

/// Says why a read failed, and only sends a missing login to Settings.
fn failure(timed_out: bool, output: &str) -> String {
    if timed_out {
        return "GitHub took too long to answer.".into();
    }
    let output = output.to_lowercase();
    if [
        "gh auth login",
        "not logged in",
        "http 401",
        "bad credentials",
    ]
    .iter()
    .any(|sign| output.contains(sign))
    {
        "Sign in to GitHub in Settings → Accounts.".into()
    } else if output.contains("http 404") || output.contains("could not resolve") {
        "GitHub doesn't know that pull request, or this account can't see it.".into()
    } else if output.contains("http 406") {
        "It changes too much for GitHub to send its diff. Open it on GitHub instead.".into()
    } else {
        "Couldn't read GitHub. Try again in a moment.".into()
    }
}

/// `https://github.com/owner/name/pull/17`, and nothing else.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Link {
    owner: String,
    name: String,
    number: u32,
}

impl Link {
    #[cfg(test)]
    pub(crate) fn url(&self) -> String {
        format!(
            "https://github.com/{}/{}/pull/{}",
            self.owner, self.name, self.number
        )
    }

    /// Itself, as the variables of a query.
    fn variables(&self) -> Vec<(&'static str, String)> {
        vec![
            ("-f", format!("owner={}", self.owner)),
            ("-f", format!("name={}", self.name)),
            ("-F", format!("number={}", self.number)),
        ]
    }

    pub(crate) fn parse(url: &str) -> Option<Self> {
        let rest = url.strip_prefix("https://github.com/")?;
        let rest = rest.split(['?', '#']).next()?;
        let parts: Vec<&str> = rest.split('/').collect();
        let [owner, name, "pull", number, ..] = parts[..] else {
            return None;
        };
        let is_name = |part: &str| {
            !part.is_empty()
                && part.len() <= 100
                && !part.starts_with(['-', '.'])
                && part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte))
        };
        if !is_name(owner) || !is_name(name) {
            return None;
        }
        Some(Self {
            owner: owner.into(),
            name: name.into(),
            number: number.parse().ok().filter(|number| *number > 0)?,
        })
    }
}

/// A query for some fields of one pull request.
fn pull_request_query(fields: &str) -> String {
    format!(
        "query($owner: String!, $name: String!, $number: Int!) {{ repository(owner: $owner, name: $name) {{ \
         pullRequest(number: $number) {{ {fields} }} }} }}"
    )
}

/// Everything but the inline threads and the base branch's rules.
fn detail_fields() -> String {
    format!(
        "number title url state isDraft body createdAt updatedAt mergedAt closedAt additions deletions changedFiles \
         baseRefName headRefName headRefOid reviewDecision mergeable mergeStateStatus viewerCanMergeAsAdmin isMergeQueueEnabled viewerCanEnableAutoMerge viewerCanDisableAutoMerge autoMergeRequest {{ mergeMethod enabledAt enabledBy {{ login avatarUrl }} }} viewerCanUpdate viewerCanClose viewerCanReopen viewerDidAuthor locked {PERSON} repository {{ nameWithOwner viewerPermission defaultBranchRef {{ name }} mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed autoMergeAllowed viewerDefaultMergeMethod }} \
         labels(first: 20) {{ nodes {{ name color }} }} assignees(first: 10) {{ nodes {{ login avatarUrl }} }} \
         commits(last: 100) {{ totalCount nodes {{ commit {{ oid messageHeadline committedDate author {{ name avatarUrl user {{ login avatarUrl }} }} }} }} }} \
         lastCommit: commits(last: 1) {{ nodes {{ commit {{ statusCheckRollup {{ contexts(first: 100) {{ nodes {{ __typename \
           ... on CheckRun {{ name status conclusion detailsUrl startedAt completedAt isRequired(pullRequestNumber: $number) checkSuite {{ workflowRun {{ workflow {{ name }} }} }} }} \
           ... on StatusContext {{ context state targetUrl createdAt isRequired(pullRequestNumber: $number) }} }} }} }} }} }} }} \
         reviewRequests(first: 20) {{ nodes {{ requestedReviewer {{ __typename ... on User {{ login avatarUrl }} ... on Team {{ name members(first: 30) {{ totalCount nodes {{ login avatarUrl }} }} }} }} }} }} \
         latestOpinionatedReviews(first: 20) {{ nodes {{ {PERSON} state }} }} \
         reviews(last: 50) {{ nodes {{ id {PERSON} state body submittedAt }} }} \
         comments(last: 100) {{ nodes {{ id {PERSON} body createdAt }} }} \
         files(first: 100) {{ nodes {{ path additions deletions changeType viewerViewedState }} }}"
    )
}

/// By far the slowest part.
fn threads_fields() -> String {
    format!(
        "reviewThreads(last: 100) {{ nodes {{ id path line originalLine diffSide isResolved isOutdated viewerCanReply viewerCanResolve viewerCanUnresolve comments(first: 30) {{ totalCount nodes {{ id {PERSON} body createdAt }} }} }} }}"
    )
}

/// The base branch, with what `read_merging` needs to say who gets past it.
const RULES_FIELDS: &str = "mergeStateStatus viewerCanMergeAsAdmin repository { viewerPermission } \
     baseRef { branchProtectionRule { requiredApprovingReviewCount isAdminEnforced } \
     rules(first: 50) { nodes { type repositoryRuleset { databaseId } parameters { ... on PullRequestParameters { requiredApprovingReviewCount allowedMergeMethods } } } } \
     associatedPullRequests(first: 5, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number title url state isDraft } } }";

fn read_answer(json: &str) -> Result<Value, String> {
    let answer: Value = serde_json::from_str(json).map_err(|_| "GitHub couldn't be read.")?;
    if answer["data"].is_null()
        && let Some(message) = answer["errors"][0]["message"].as_str()
    {
        return Err(message.to_owned());
    }
    Ok(answer)
}

fn nodes(value: &Value) -> &[Value] {
    value["nodes"].as_array().map(Vec::as_slice).unwrap_or(&[])
}

fn person(value: &Value) -> Option<Person> {
    Some(Person {
        login: value["login"].as_str()?.to_owned(),
        id: None,
        avatar_url: optional(&value["avatarUrl"]),
        is_bot: value["__typename"] == "Bot",
    })
}

fn labels(value: &Value) -> Vec<Label> {
    nodes(value)
        .iter()
        .filter_map(|node| {
            Some(Label {
                name: node["name"].as_str()?.to_owned(),
                color: text(&node["color"]),
            })
        })
        .collect()
}

fn state(node: &Value) -> &'static str {
    match node["state"].as_str() {
        Some("MERGED") => "merged",
        Some("CLOSED") => "closed",
        _ if node["isDraft"] == true => "draft",
        _ => "open",
    }
}

fn parse_inbox(answer: &Value) -> Result<PullRequestInbox, String> {
    let data = &answer["data"];
    let mut seen = HashSet::new();
    let mut list = |found: Vec<&Value>| {
        let mut list: Vec<_> = found
            .into_iter()
            .filter_map(summary)
            .filter(|pr| seen.insert(pr.url.clone()))
            .collect();
        // Every date is in the same UTC format, so they sort as text.
        list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        list
    };
    let review = list(nodes(&data["review"]).iter().collect());
    let mine = list(nodes(&data["mine"]).iter().collect());
    let assigned = list(nodes(&data["assigned"]).iter().collect());
    let watched = nodes(&data["viewer"]["watching"])
        .iter()
        .filter(|repository| repository["isArchived"] != true)
        .flat_map(|repository| nodes(&repository["pullRequests"]));
    let mut watching = list(
        nodes(&data["involved"])
            .iter()
            .chain(nodes(&data["reviewed"]))
            .chain(watched)
            .collect(),
    );
    watching.truncate(LISTED);
    let closed = list(nodes(&data["closed"]).iter().collect());
    Ok(PullRequestInbox {
        notice: None,
        login: data["viewer"]["login"]
            .as_str()
            .ok_or("GitHub couldn't be read.")?
            .to_owned(),
        review,
        mine,
        assigned,
        watching,
        closed,
    })
}

fn summary(node: &Value) -> Option<PullRequestSummary> {
    Some(PullRequestSummary {
        host: HOST,
        number: node["number"].as_i64()?,
        title: text(&node["title"]),
        url: node["url"].as_str()?.to_owned(),
        state: state(node),
        repository: text(&node["repository"]["nameWithOwner"]),
        author: person(&node["author"]),
        body: text(&node["body"]),
        created_at: text(&node["createdAt"]),
        updated_at: text(&node["updatedAt"]),
        merged_at: optional(&node["mergedAt"]),
        closed_at: optional(&node["closedAt"]),
        additions: node["additions"].as_i64(),
        deletions: node["deletions"].as_i64(),
        changed_files: node["changedFiles"].as_i64(),
        base_ref: text(&node["baseRefName"]),
        head_ref: text(&node["headRefName"]),
        head_sha: text(&node["headRefOid"]),
        is_fork: node["isCrossRepository"].as_bool().unwrap_or(false),
        review_decision: optional(&node["reviewDecision"]).map(|value| value.to_lowercase()),
        mergeable: optional(&node["mergeable"]).map(|value| value.to_lowercase()),
        checks: match node["commits"]["nodes"][0]["commit"]["statusCheckRollup"]["state"].as_str() {
            Some("SUCCESS") => Some("passing"),
            Some("FAILURE" | "ERROR") => Some("failing"),
            Some(_) => Some("pending"),
            None => None,
        },
    })
}

fn parse_pull_request(pr: &Value) -> Result<PullRequestDetail, String> {
    if pr.is_null() {
        return Err("GitHub doesn't know that pull request.".into());
    }

    let commits = nodes(&pr["commits"])
        .iter()
        .rev()
        .filter_map(|node| {
            let commit = &node["commit"];
            let author = &commit["author"];
            Some(Commit {
                sha: commit["oid"].as_str()?.to_owned(),
                headline: text(&commit["messageHeadline"]),
                at: text(&commit["committedDate"]),
                author: person(&author["user"]).unwrap_or(Person {
                    login: text(&author["name"]),
                    id: None,
                    avatar_url: optional(&author["avatarUrl"]),
                    is_bot: false,
                }),
            })
        })
        .collect();

    let mut reviewers: Vec<Reviewer> = nodes(&pr["latestOpinionatedReviews"])
        .iter()
        .filter_map(|node| {
            Some(Reviewer {
                person: person(&node["author"])?,
                state: text(&node["state"]).to_lowercase(),
                members: Vec::new(),
                more_members: 0,
            })
        })
        .collect();
    for node in nodes(&pr["reviewRequests"]) {
        let requested = &node["requestedReviewer"];
        let found = person(requested).or_else(|| {
            Some(Person {
                login: requested["name"].as_str()?.to_owned(),
                id: None,
                avatar_url: None,
                is_bot: false,
            })
        });
        if let Some(found) = found
            && !reviewers
                .iter()
                .any(|reviewer| reviewer.person.login == found.login)
        {
            let members: Vec<_> = nodes(&requested["members"])
                .iter()
                .filter_map(person)
                .collect();
            let total = requested["members"]["totalCount"].as_u64().unwrap_or(0) as usize;
            reviewers.push(Reviewer {
                person: found,
                state: "requested".into(),
                more_members: total.saturating_sub(members.len()),
                members,
            });
        }
    }

    let mut timeline: Vec<Event> = nodes(&pr["comments"])
        .iter()
        .map(|node| Event {
            id: text(&node["id"]),
            kind: "comment",
            person: person(&node["author"]),
            state: None,
            body: text(&node["body"]),
            at: text(&node["createdAt"]),
        })
        .collect();
    timeline.extend(
        nodes(&pr["reviews"])
            .iter()
            // A pending review is a draft only its author sees, and a bare
            // "commented" review only holds comments on lines, shown in the diff.
            .filter(|node| {
                node["state"] != "PENDING"
                    && !(node["state"] == "COMMENTED" && text(&node["body"]).trim().is_empty())
            })
            .map(|node| Event {
                id: text(&node["id"]),
                kind: "review",
                person: person(&node["author"]),
                state: Some(text(&node["state"]).to_lowercase()),
                body: text(&node["body"]),
                at: text(&node["submittedAt"]),
            }),
    );
    timeline.sort_by(|a, b| a.at.cmp(&b.at));

    let threads = nodes(&pr["reviewThreads"])
        .iter()
        .map(|node| Thread {
            id: text(&node["id"]),
            path: text(&node["path"]),
            line: node["line"].as_i64().or(node["originalLine"].as_i64()),
            side: if node["diffSide"] == "LEFT" {
                "deletions"
            } else {
                "additions"
            },
            resolved: node["isResolved"] == true,
            outdated: node["isOutdated"] == true,
            can_reply: node["viewerCanReply"] == true,
            can_resolve: node[if node["isResolved"] == true {
                "viewerCanUnresolve"
            } else {
                "viewerCanResolve"
            }] == true,
            comment_count: node["comments"]["totalCount"]
                .as_u64()
                .map_or_else(|| nodes(&node["comments"]).len(), |count| count as usize),
            comments: nodes(&node["comments"])
                .iter()
                .map(|comment| ThreadComment {
                    id: text(&comment["id"]),
                    person: person(&comment["author"]),
                    body: text(&comment["body"]),
                    at: text(&comment["createdAt"]),
                })
                .collect(),
        })
        .collect();

    let files = nodes(&pr["files"])
        .iter()
        .map(|node| ChangedFile {
            path: text(&node["path"]),
            additions: node["additions"].as_i64().unwrap_or(0),
            deletions: node["deletions"].as_i64().unwrap_or(0),
            change: text(&node["changeType"]).to_lowercase(),
            viewed: match node["viewerViewedState"].as_str() {
                Some("VIEWED") => Some("viewed"),
                Some("DISMISSED") => Some("dismissed"),
                Some("UNVIEWED") => Some("unviewed"),
                _ => None,
            },
        })
        .collect();

    let trunk = optional(&pr["repository"]["defaultBranchRef"]["name"]);
    let can_write = matches!(
        pr["repository"]["viewerPermission"].as_str(),
        Some("ADMIN" | "MAINTAIN" | "WRITE")
    );
    Ok(PullRequestDetail {
        host: HOST,
        supports: SUPPORTS,
        can_comment: pr["locked"] != true || can_write,
        attaches: if can_write {
            Attaches::Media
        } else {
            // GitHub only takes files from who can write to the repository.
            Attaches::Nothing
        },
        number: pr["number"].as_i64().ok_or("GitHub couldn't be read.")?,
        title: text(&pr["title"]),
        url: text(&pr["url"]),
        state: state(pr),
        body: text(&pr["body"]),
        repository: text(&pr["repository"]["nameWithOwner"]),
        author: person(&pr["author"]),
        created_at: text(&pr["createdAt"]),
        updated_at: text(&pr["updatedAt"]),
        merged_at: optional(&pr["mergedAt"]),
        closed_at: optional(&pr["closedAt"]),
        additions: pr["additions"].as_i64(),
        deletions: pr["deletions"].as_i64(),
        changed_files: pr["changedFiles"].as_i64().unwrap_or(0),
        base_ref: text(&pr["baseRefName"]),
        head_ref: text(&pr["headRefName"]),
        head_sha: text(&pr["headRefOid"]),
        review_decision: optional(&pr["reviewDecision"]).map(|value| value.to_lowercase()),
        mergeable: optional(&pr["mergeable"]).map(|value| value.to_lowercase()),
        merging: read_merging(pr),
        commit_count: pr["commits"]["totalCount"].as_i64().unwrap_or(0),
        commits,
        checks: read_checks(
            &pr["lastCommit"]["nodes"][0]["commit"]["statusCheckRollup"]["contexts"],
        ),
        reviewers,
        timeline,
        threads,
        files,
        labels: labels(&pr["labels"]),
        can_edit: pr["viewerCanUpdate"] == true,
        can_close: pr["viewerCanClose"] == true,
        can_reopen: pr["viewerCanReopen"] == true,
        can_manage: matches!(
            pr["repository"]["viewerPermission"].as_str(),
            Some("ADMIN" | "MAINTAIN" | "WRITE" | "TRIAGE")
        ),
        is_mine: pr["viewerDidAuthor"] == true,
        // Running Actions again takes write access to the repository.
        can_rerun: matches!(
            pr["repository"]["viewerPermission"].as_str(),
            Some("ADMIN" | "MAINTAIN" | "WRITE")
        ),
        assignees: nodes(&pr["assignees"]).iter().filter_map(person).collect(),
        // Based on the default branch, nothing is below it but trunk: a pull
        // request from it (a release) isn't a parent. Otherwise an open
        // parent first, since a merged one no longer holds this one up.
        stacked_on: if trunk.as_deref() == Some(pr["baseRefName"].as_str().unwrap_or_default()) {
            None
        } else {
            let parents = nodes(&pr["baseRef"]["associatedPullRequests"]);
            parents
                .iter()
                .find(|node| node["state"] == "OPEN")
                .or(parents.first())
                .and_then(|node| {
                    Some(StackedOn {
                        number: node["number"].as_i64()?,
                        title: text(&node["title"]),
                        url: node["url"].as_str()?.to_owned(),
                        state: state(node),
                    })
                })
        },
        trunk,
    })
}

/// Whether this account may merge past the rulesets of the base branch.
/// `viewerCanMergeAsAdmin` misses those that let an organization's admins, a
/// team or a role past them, and only the REST API answers for the account.
fn can_bypass_rulesets(link: &Link, pr: &Value) -> bool {
    let Some(ids) = blocking_rulesets(pr) else {
        return false;
    };
    std::thread::scope(|scope| {
        let answers: Vec<_> = ids
            .iter()
            .map(|id| {
                let path = format!(
                    "repos/{}/{}/rulesets/{id}?includes_parents=true",
                    link.owner, link.name
                );
                scope.spawn(move || gh(&["api", &path]).is_ok_and(|answer| lets_past(&answer)))
            })
            .collect();
        // One that can't be read counts as one that doesn't let it past.
        answers
            .into_iter()
            .all(|answer| answer.join().unwrap_or(false))
    })
}

fn lets_past(ruleset: &str) -> bool {
    serde_json::from_str::<Value>(ruleset).is_ok_and(|ruleset| {
        matches!(
            ruleset["current_user_can_bypass"].as_str(),
            Some("always" | "pull_requests_only" | "exempt")
        )
    })
}

/// The rulesets that can hold a merge back. `None` when there are none, or
/// when the branch's older kind of protection holds admins to it as well.
fn blocking_rulesets(pr: &Value) -> Option<HashSet<i64>> {
    let base = &pr["baseRef"];
    if base["branchProtectionRule"]["isAdminEnforced"] == true {
        return None;
    }
    let ids: HashSet<_> = nodes(&base["rules"])
        .iter()
        // These are about pushing to the branch, not merging into it.
        .filter(|rule| {
            !matches!(
                rule["type"].as_str(),
                Some("NON_FAST_FORWARD" | "DELETION" | "CREATION")
            )
        })
        .filter_map(|rule| rule["repositoryRuleset"]["databaseId"].as_i64())
        .collect();
    (!ids.is_empty()).then_some(ids)
}

fn read_merging(pr: &Value) -> Merging {
    let repository = &pr["repository"];
    let base = &pr["baseRef"];
    let rules: Vec<_> = nodes(&base["rules"])
        .iter()
        .map(|rule| &rule["parameters"])
        .collect();
    let methods = [
        (Method::Merge, "mergeCommitAllowed"),
        (Method::Squash, "squashMergeAllowed"),
        (Method::Rebase, "rebaseMergeAllowed"),
    ]
    .into_iter()
    .filter(|(method, field)| {
        repository[field] == true
            && rules.iter().all(|rule| {
                rule["allowedMergeMethods"]
                    .as_array()
                    .is_none_or(|allowed| {
                        allowed
                            .iter()
                            .any(|value| Method::parse(value) == Some(*method))
                    })
            })
    })
    .map(|(method, _)| method)
    .collect();
    Merging {
        status: text(&pr["mergeStateStatus"]).to_lowercase(),
        methods,
        default_method: Method::parse(&repository["viewerDefaultMergeMethod"]),
        required_approvals: rules
            .iter()
            .chain([&&base["branchProtectionRule"]])
            .filter_map(|rule| rule["requiredApprovingReviewCount"].as_i64())
            .max()
            .unwrap_or(0),
        can_merge: matches!(
            repository["viewerPermission"].as_str(),
            Some("ADMIN" | "MAINTAIN" | "WRITE")
        ),
        can_bypass: pr["viewerCanMergeAsAdmin"] == true,
        auto_merge: pr["autoMergeRequest"]
            .is_object()
            .then(|| AutoMerge {
                method: Method::parse(&pr["autoMergeRequest"]["mergeMethod"]),
                by: person(&pr["autoMergeRequest"]["enabledBy"]),
                at: optional(&pr["autoMergeRequest"]["enabledAt"]),
            }),
        // A merge queue chooses the method and order itself, which rcode
        // doesn't follow yet, so it isn't offered there.
        can_auto_merge: pr["viewerCanEnableAutoMerge"] == true
            && pr["isMergeQueueEnabled"] != true
            && repository["autoMergeAllowed"] != false,
        can_cancel_auto_merge: pr["viewerCanDisableAutoMerge"] == true,
    }
}

/// Reads GitHub's check runs and commit statuses as one kind of check.
fn read_checks(contexts: &Value) -> Vec<Check> {
    nodes(contexts)
        .iter()
        .filter_map(|node| {
            if node["__typename"] == "StatusContext" {
                return Some(Check {
                    name: node["context"].as_str()?.to_owned(),
                    workflow: None,
                    status: match node["state"].as_str() {
                        Some("SUCCESS") => "passed",
                        Some("FAILURE" | "ERROR") => "failed",
                        Some("PENDING") => "running",
                        _ => "queued",
                    },
                    url: optional(&node["targetUrl"]),
                    started_at: optional(&node["createdAt"]),
                    completed_at: None,
                    is_required: node["isRequired"] == true,
                    has_log: false,
                });
            }
            let status = match (node["status"].as_str(), node["conclusion"].as_str()) {
                (Some("COMPLETED"), Some("SUCCESS")) => "passed",
                (
                    Some("COMPLETED"),
                    Some("FAILURE" | "TIMED_OUT" | "ACTION_REQUIRED" | "STARTUP_FAILURE"),
                ) => "failed",
                (Some("COMPLETED"), Some("CANCELLED")) => "cancelled",
                (Some("COMPLETED"), _) => "skipped",
                (Some("IN_PROGRESS"), _) => "running",
                _ => "queued",
            };
            Some(Check {
                name: node["name"].as_str()?.to_owned(),
                workflow: optional(&node["checkSuite"]["workflowRun"]["workflow"]["name"]),
                status,
                url: optional(&node["detailsUrl"]),
                started_at: optional(&node["startedAt"]),
                completed_at: optional(&node["completedAt"]),
                is_required: node["isRequired"] == true,
                has_log: node["detailsUrl"].as_str().and_then(actions_job).is_some(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_detail(json: &str) -> Result<PullRequestDetail, String> {
        parse_pull_request(&read_answer(json)?["data"]["repository"]["pullRequest"])
    }

    #[test]
    fn reads_only_github_pull_request_links() {
        let link = Link::parse("https://github.com/me/app/pull/17/files?w=1").unwrap();
        assert_eq!(
            link,
            Link {
                owner: "me".into(),
                name: "app".into(),
                number: 17
            }
        );
        for bad in [
            "http://github.com/me/app/pull/1",
            "https://gitlab.com/me/app/pull/1",
            "https://github.com/me/app/issues/1",
            "https://github.com/-me/app/pull/1",
            "https://github.com/me/a%20b/pull/1",
            "https://github.com/me/app/pull/0",
            "https://github.com/me/app/pull/1x",
        ] {
            assert!(Link::parse(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn reads_what_a_merge_takes() {
        let merging = read_merging(&json!({
            "mergeStateStatus": "BLOCKED", "viewerCanMergeAsAdmin": true,
            "repository": { "viewerPermission": "ADMIN", "mergeCommitAllowed": true,
                "squashMergeAllowed": true, "rebaseMergeAllowed": false,
                "viewerDefaultMergeMethod": "SQUASH" },
            "baseRef": { "branchProtectionRule": { "requiredApprovingReviewCount": 1 },
                "rules": { "nodes": [{ "parameters": null }, { "parameters": {
                    "requiredApprovingReviewCount": 2,
                    "allowedMergeMethods": ["SQUASH", "REBASE"] } }] } },
        }));
        assert_eq!(
            merging,
            Merging {
                status: "blocked".into(),
                methods: vec![Method::Squash],
                default_method: Some(Method::Squash),
                required_approvals: 2,
                can_merge: true,
                can_bypass: true,
                auto_merge: None,
                can_auto_merge: false,
                can_cancel_auto_merge: false,
            }
        );
    }

    #[test]
    fn bypasses_only_rulesets_that_let_this_account_past() {
        let rule = |kind: &str, id: i64| json!({ "type": kind, "repositoryRuleset": { "databaseId": id } });
        let pr = |rules: Value, enforced: bool| {
            json!({ "baseRef": { "rules": { "nodes": rules },
                "branchProtectionRule": { "isAdminEnforced": enforced } } })
        };
        let rules = json!([
            rule("DELETION", 1),
            rule("PULL_REQUEST", 2),
            rule("WORKFLOWS", 3),
            rule("REQUIRED_STATUS_CHECKS", 2)
        ]);
        assert_eq!(
            blocking_rulesets(&pr(rules.clone(), false)),
            Some(HashSet::from([2, 3]))
        );
        assert_eq!(blocking_rulesets(&pr(rules, true)), None);
        assert_eq!(
            blocking_rulesets(&pr(json!([rule("DELETION", 1)]), false)),
            None
        );

        assert!(lets_past(
            r#"{"current_user_can_bypass":"pull_requests_only"}"#
        ));
        for no in [r#"{"current_user_can_bypass":"never"}"#, "{}", "HTTP 404"] {
            assert!(!lets_past(no));
        }
    }

    #[test]
    fn merges_only_what_was_seen_and_allowed() {
        let link = Link::parse("https://github.com/me/app/pull/17").unwrap();
        let merge = |commit: &str| Change::Merge {
            method: Method::Squash,
            commit: commit.into(),
            bypass: false,
        };
        assert_eq!(
            change_args(&link, &merge("abc123")).unwrap(),
            [
                "api",
                "-X",
                "PUT",
                "repos/me/app/pulls/17/merge",
                "-f",
                "merge_method=squash",
                "-f",
                "sha=abc123"
            ]
        );
        assert!(change_args(&link, &merge("")).is_err());
        for ready in ["CLEAN", "UNSTABLE", "HAS_HOOKS"] {
            assert!(check_mergeable(ready, false).is_ok());
        }
        for rule in ["BLOCKED", "BEHIND"] {
            assert!(check_mergeable(rule, false).is_err());
            assert!(check_mergeable(rule, true).is_ok());
        }
        for never in ["DIRTY", "DRAFT", "UNKNOWN", ""] {
            assert!(check_mergeable(never, true).is_err());
        }
    }

    #[test]
    fn drafts_and_closes_and_takes_both_back() {
        let link = Link::parse("https://github.com/me/app/pull/17").unwrap();
        let args = |change| change_args(&link, &change).unwrap().join(" ");
        assert_eq!(
            args(Change::Draft { on: true }),
            "pr ready --repo me/app --undo 17"
        );
        assert_eq!(
            args(Change::Draft { on: false }),
            "pr ready --repo me/app 17"
        );
        assert_eq!(
            args(Change::Close { on: true }),
            "api -X PATCH repos/me/app/pulls/17 -f state=closed"
        );
        assert_eq!(
            args(Change::Close { on: false }),
            "api -X PATCH repos/me/app/pulls/17 -f state=open"
        );
        assert!(write_failure(false, "GraphQL: Not allowed (x)").contains("Not allowed"));
    }

    #[test]
    fn says_when_a_diff_is_too_big() {
        let answer = "gh: Sorry, the diff exceeded the maximum number of files (300). (HTTP 406)";
        assert!(failure(false, answer).contains("too much"));
    }

    #[test]
    fn reads_the_inbox() {
        let node = |number: i64, state: &str, rollup: Value| {
            json!({
                "number": number, "title": "Fix it", "url": format!("https://github.com/me/app/pull/{number}"),
                "state": state, "isDraft": number == 3, "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-01-02T00:00:00Z", "additions": 4, "deletions": 2,
                "baseRefName": "main", "headRefName": "fix", "isCrossRepository": number == 2,
                "reviewDecision": "APPROVED", "author": { "login": "me", "avatarUrl": "https://a/me" },
                "repository": { "nameWithOwner": "me/app" },
                "commits": { "nodes": [{ "commit": { "statusCheckRollup": rollup } }] },
            })
        };
        let answer = json!({ "data": {
            "viewer": { "login": "me", "watching": { "nodes": [
                { "isArchived": false, "pullRequests": { "nodes": [node(5, "OPEN", Value::Null), node(3, "OPEN", Value::Null)] } },
                { "isArchived": true, "pullRequests": { "nodes": [node(6, "OPEN", Value::Null)] } },
            ] } },
            "assigned": { "nodes": [node(1, "OPEN", Value::Null), node(4, "OPEN", Value::Null)] },
            "involved": { "nodes": [node(4, "OPEN", Value::Null), node(7, "OPEN", Value::Null)] },
            "closed": { "nodes": [node(8, "MERGED", Value::Null)] },
            "reviewed": { "nodes": [node(7, "OPEN", Value::Null)] },
            "review": { "nodes": [node(1, "OPEN", json!({ "state": "FAILURE" }))] },
            "mine": { "nodes": [node(2, "MERGED", Value::Null), node(3, "OPEN", json!({ "state": "PENDING" })), {}] },
        }});
        // Each list comes in an answer of its own.
        let answers = answer["data"].as_object().unwrap().iter();
        let answers = answers.map(|(name, list)| json!({ "data": { name: list } }));
        let inbox = parse_inbox(&merge_inbox(answers.collect())).unwrap();
        assert_eq!(inbox.login, "me");
        assert_eq!(inbox.review[0].checks, Some("failing"));
        assert_eq!(inbox.review[0].review_decision.as_deref(), Some("approved"));
        let mine: Vec<_> = inbox
            .mine
            .iter()
            .map(|pr| (pr.number, pr.state, pr.checks))
            .collect();
        assert_eq!(inbox.mine[0].base_ref, "main");
        assert!(inbox.mine[0].is_fork && !inbox.mine[1].is_fork);
        assert_eq!(mine, [(2, "merged", None), (3, "draft", Some("pending"))]);
        // Each one is only in the first list it fits.
        let numbers =
            |list: &[PullRequestSummary]| list.iter().map(|pr| pr.number).collect::<Vec<_>>();
        assert_eq!(numbers(&inbox.assigned), [4]);
        assert_eq!(numbers(&inbox.watching), [7, 5]);
        assert_eq!(numbers(&inbox.closed), [8]);
        assert!(parse_inbox(&json!({ "data": {} })).is_err());
        assert!(read_answer("nope").is_err());
    }

    #[test]
    fn reads_a_pull_request() {
        let me = json!({ "login": "me", "avatarUrl": "https://a/me" });
        let checks = json!({ "nodes": [{ "commit": { "statusCheckRollup": { "contexts": { "nodes": [
            { "__typename": "CheckRun", "name": "test", "status": "COMPLETED", "conclusion": "FAILURE",
              "detailsUrl": "https://ci/1", "startedAt": "s", "completedAt": "c",
              "checkSuite": { "workflowRun": { "workflow": { "name": "CI" } } } },
            { "__typename": "CheckRun", "name": "lint", "status": "IN_PROGRESS", "conclusion": null,
              "detailsUrl": null, "startedAt": null, "completedAt": null, "checkSuite": null },
            { "__typename": "StatusContext", "context": "deploy", "state": "SUCCESS", "targetUrl": "https://d", "createdAt": "t" },
        ]}}}}]});
        let commits = json!({ "totalCount": 2, "nodes": [
            { "commit": { "oid": "a1", "messageHeadline": "First", "committedDate": "2026-01-01T00:00:00Z",
              "author": { "name": "Me", "avatarUrl": null, "user": me } } },
            { "commit": { "oid": "a2", "messageHeadline": "Second", "committedDate": "2026-01-02T00:00:00Z",
              "author": { "name": "Bot", "avatarUrl": "https://a/bot", "user": null } } },
        ]});
        let threads = json!({ "nodes": [
            { "id": "t1", "path": "a.rs", "line": null, "originalLine": 9, "diffSide": "LEFT",
              "isResolved": true, "isOutdated": true, "comments": { "nodes": [
                { "id": "tc1", "author": me, "body": "Why?", "createdAt": "x" } ] } },
        ]});
        let labels = json!({ "nodes": [{ "name": "bug", "color": "d73a4a" }] });
        let assignees = json!({ "nodes": [me] });
        let base = json!({ "associatedPullRequests": { "nodes": [
            { "number": 3, "title": "Old", "url": "https://github.com/me/app/pull/3", "state": "MERGED", "isDraft": false },
            { "number": 4, "title": "Base", "url": "https://github.com/me/app/pull/4", "state": "OPEN", "isDraft": true },
        ] } });
        let requests = json!({ "nodes": [
            { "requestedReviewer": { "__typename": "User", "login": "ana", "avatarUrl": "https://a/ana" } },
            { "requestedReviewer": { "__typename": "Team", "name": "core", "members": {
                "totalCount": 32, "nodes": [{ "login": "bo", "avatarUrl": null }, { "login": "cy", "avatarUrl": null }]
            } } },
            { "requestedReviewer": { "__typename": "User", "login": "bo", "avatarUrl": null } },
        ]});
        let mut answer = json!({ "data": { "repository": { "pullRequest": {
            "number": 7, "title": "Add it", "url": "https://github.com/me/app/pull/7", "state": "OPEN",
            "isDraft": false, "body": "Body", "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-03T00:00:00Z",
            "mergedAt": null, "closedAt": null, "additions": 10, "deletions": 3, "changedFiles": 2,
            "viewerDidAuthor": true, "baseRefName": "main", "headRefName": "feat/it", "headRefOid": "abc", "reviewDecision": "REVIEW_REQUIRED",
            "mergeable": "MERGEABLE", "author": me, "repository": { "nameWithOwner": "me/app" },
            "commits": commits,
            "lastCommit": checks,
            "reviewRequests": requests,
            "latestOpinionatedReviews": { "nodes": [{ "author": { "login": "bo" }, "state": "CHANGES_REQUESTED" }] },
            "reviews": { "nodes": [
                { "id": "r1", "author": me, "state": "COMMENTED", "body": "", "submittedAt": "2026-01-02T01:00:00Z" },
                { "id": "r2", "author": me, "state": "PENDING", "body": "draft", "submittedAt": null },
                { "id": "r3", "author": { "login": "bo" }, "state": "CHANGES_REQUESTED", "body": "Fix", "submittedAt": "2026-01-02T02:00:00Z" },
            ]},
            "comments": { "nodes": [{ "id": "c1", "author": null, "body": "Hi", "createdAt": "2026-01-01T05:00:00Z" }] },
            "reviewThreads": threads,
            "files": { "nodes": [{ "path": "a.rs", "additions": 10, "deletions": 3, "changeType": "MODIFIED" }] },
        }}}});
        let fields = &mut answer["data"]["repository"]["pullRequest"];
        fields["labels"] = labels;
        fields["assignees"] = assignees;
        fields["baseRef"] = base;
        fields["repository"]["defaultBranchRef"] = json!({ "name": "main" });
        let pr = parse_detail(&answer.to_string()).unwrap();
        assert_eq!(pr.state, "open");
        assert_eq!(pr.review_decision.as_deref(), Some("review_required"));
        // The latest commit first, and a commit without an account keeps its name.
        assert_eq!(pr.commits[0].sha, "a2");
        assert_eq!(pr.commits[0].author.login, "Bot");
        let checks: Vec<_> = pr
            .checks
            .iter()
            .map(|c| (c.name.as_str(), c.status))
            .collect();
        assert_eq!(
            checks,
            [
                ("test", "failed"),
                ("lint", "running"),
                ("deploy", "passed")
            ]
        );
        assert_eq!(pr.checks[0].workflow.as_deref(), Some("CI"));
        let team = pr
            .reviewers
            .iter()
            .find(|r| r.person.login == "core")
            .unwrap();
        let people: Vec<_> = team.members.iter().map(|p| p.login.as_str()).collect();
        assert_eq!((people, team.more_members), (vec!["bo", "cy"], 30));
        let reviewers: Vec<_> = pr
            .reviewers
            .iter()
            .map(|r| (r.person.login.as_str(), r.state.as_str()))
            .collect();
        assert_eq!(
            reviewers,
            [
                ("bo", "changes_requested"),
                ("ana", "requested"),
                ("core", "requested")
            ]
        );
        // Empty and pending reviews are left out, and the rest go in order.
        let timeline: Vec<_> = pr.timeline.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(timeline, ["c1", "r3"]);
        assert_eq!(pr.threads[0].line, Some(9));
        assert_eq!(pr.threads[0].side, "deletions");
        assert_eq!(pr.files[0].change, "modified");
        assert_eq!(pr.labels[0].name, "bug");
        assert_eq!(pr.assignees[0].login, "me");
        assert_eq!(pr.trunk.as_deref(), Some("main"));
        assert!(pr.is_mine);
        // Based on trunk, a pull request from trunk isn't its parent.
        assert_eq!(pr.stacked_on, None);
        answer["data"]["repository"]["pullRequest"]["baseRefName"] = json!("feat/base");
        let stacked = parse_detail(&answer.to_string()).unwrap();
        let parent = stacked.stacked_on.unwrap();
        assert_eq!((parent.number, parent.state), (4, "draft"));

        let missing = json!({ "data": { "repository": { "pullRequest": null } } });
        assert!(parse_detail(&missing.to_string()).is_err());
        let error = json!({ "data": null, "errors": [{ "message": "Nope" }] });
        assert_eq!(parse_detail(&error.to_string()).unwrap_err(), "Nope");
    }

    #[test]
    fn writes_only_what_was_asked() {
        let link = Link::parse("https://github.com/acme/app/pull/7").unwrap();
        let args = |change: Value| {
            change_args(&link, &serde_json::from_value(change).unwrap()).map(|args| args.join(" "))
        };
        assert_eq!(
            args(json!({ "kind": "body", "body": "@file {owner}", "expected": "" })).unwrap(),
            "api -X PATCH repos/acme/app/pulls/7 -f body=@file {owner}"
        );
        assert_eq!(
            args(json!({ "kind": "label", "name": "good first", "add": true })).unwrap(),
            "api -X POST repos/acme/app/issues/7/labels -f labels[]=good first"
        );
        // A name can't leave its part of the path.
        assert_eq!(
            args(json!({ "kind": "label", "name": "a/../b {owner}é", "add": false })).unwrap(),
            "api -X DELETE repos/acme/app/issues/7/labels/a%2F%2E%2E%2Fb%20%7Bowner%7D%C3%A9"
        );
        assert!(args(json!({ "kind": "label", "name": " ", "add": false })).is_err());
        assert_eq!(
            args(json!({ "kind": "reviewer", "login": "ana", "add": true })).unwrap(),
            "api -X POST repos/acme/app/pulls/7/requested_reviewers -f reviewers[]=ana"
        );
        assert_eq!(
            args(json!({ "kind": "assignee", "login": "ana", "add": false })).unwrap(),
            "api -X DELETE repos/acme/app/issues/7/assignees -f assignees[]=ana"
        );
        assert!(args(json!({ "kind": "assignee", "login": "a b", "add": true })).is_err());
        assert!(
            args(json!({ "kind": "askCubic" }))
                .unwrap()
                .contains("issues/7/comments")
        );
        let review = |verdict: &str, body: &str, commit: &str| {
            args(json!({ "kind": "review", "verdict": verdict, "body": body, "commit": commit }))
        };
        assert_eq!(
            review("requestChanges", " @file \n", "abc1").unwrap(),
            "api -X POST repos/acme/app/pulls/7/reviews -f event=REQUEST_CHANGES -f commit_id=abc1 -f body=@file"
        );
        assert_eq!(
            review("approve", "", "abc1").unwrap(),
            "api -X POST repos/acme/app/pulls/7/reviews -f event=APPROVE -f commit_id=abc1"
        );
        assert!(review("comment", " ", "abc1").is_err());
        assert!(review("approve", "", "main").is_err());
    }

    #[test]
    fn compares_texts_and_says_why_a_change_failed() {
        assert!(is_same_text("a\r\nb\r\n", "a\nb"));
        assert!(!is_same_text("a", "b"));
        assert_eq!(
            write_failure(
                false,
                "{\"message\":\"x\"}\ngh: Must have triage rights. (HTTP 403)"
            ),
            "GitHub didn't accept that: Must have triage rights."
        );
        assert!(write_failure(false, "gh: Bad credentials (HTTP 401)").contains("Settings"));
    }

    async fn timed<T>(name: &str, read: impl Future<Output = T>) -> T {
        let start = std::time::Instant::now();
        let answer = read.await;
        println!("{name}: {} ms", start.elapsed().as_millis());
        answer
    }

    #[test]
    #[ignore = "asks GitHub with the account signed in here"]
    fn live_pull_request_view() {
        let url = std::env::var("RCODE_PR")
            .unwrap_or("https://github.com/jralvarenga/rcode/pull/15".into());
        let runtime = crate::app::async_runtime::block_on(async {
            (
                timed("inbox", read_inbox()).await,
                timed("preview", read_preview(url.clone())).await,
                timed("detail", read_detail(url.clone())).await,
                super::super::pull_request_diff(url.clone()).await,
                super::super::pull_request_choices(url).await,
            )
        });
        let (inbox, preview, detail, diff, choices) = runtime;
        assert_eq!(preview.unwrap().url, detail.as_ref().unwrap().url);
        let inbox = inbox.unwrap();
        println!(
            "inbox: {} to review, {} mine, {} assigned, {} watching, {} closed",
            inbox.review.len(),
            inbox.mine.len(),
            inbox.assigned.len(),
            inbox.watching.len(),
            inbox.closed.len()
        );
        let detail = detail.unwrap();
        println!("{:?}", detail.merging);
        println!(
            "#{} {}: {} checks, {} threads, {} events, {} files",
            detail.number,
            detail.title,
            detail.checks.len(),
            detail.threads.len(),
            detail.timeline.len(),
            detail.files.len()
        );
        println!("diff: {} bytes", diff.unwrap().len());
        println!(
            "can edit: {}, manage: {}",
            detail.can_edit, detail.can_manage
        );
        println!("{:?}", choices.unwrap());
    }

    #[test]
    fn sends_line_comments_with_the_review() {
        let change = |verdict: &str, body: &str, comments: Value| -> Change {
            serde_json::from_value(json!({
                "kind": "review", "verdict": verdict, "body": body, "commit": "abc1",
                "comments": comments,
            }))
            .unwrap()
        };
        let added = |line: u32| json!({ "kind": "added", "old": 3, "new": line });
        let comments = json!([
            { "path": "a.rs", "body": " One ", "start": added(4), "end": added(6) },
            { "path": "a.rs", "body": "Two", "start": added(4), "end": added(6) },
            { "path": "a.rs", "body": "Gone", "end": { "kind": "removed", "old": 9, "new": 12 } },
        ]);
        let asked = change("comment", "", comments.clone());
        let link = Link::parse("https://github.com/acme/app/pull/7").unwrap();
        assert_eq!(
            change_args(&link, &asked).unwrap().join(" "),
            "api -X POST repos/acme/app/pulls/7/reviews --input -"
        );
        assert_eq!(
            review_comments(&asked).unwrap().unwrap(),
            json!({
                "event": "COMMENT",
                "commit_id": "abc1",
                "comments": [
                    // GitHub fails on two about the same lines, so they're one.
                    {
                        "path": "a.rs", "line": 6, "side": "RIGHT",
                        "start_line": 4, "start_side": "RIGHT", "body": "One\n\nTwo",
                    },
                    { "path": "a.rs", "line": 9, "side": "LEFT", "body": "Gone" },
                ],
            })
        );
        // Asking for changes still takes a reason.
        assert!(review_comments(&change("requestChanges", " ", comments)).is_err());
        let empty = json!([{ "path": "a.rs", "body": " ", "end": added(1) }]);
        assert!(review_comments(&change("comment", "Hi", empty)).is_err());
        assert!(
            review_comments(&change("comment", "Hi", json!([])))
                .unwrap()
                .is_none()
        );
    }

    #[test]
    fn answers_and_resolves_conversations() {
        let link = Link::parse("https://github.com/acme/app/pull/7").unwrap();
        let args = |change: Value| change_args(&link, &serde_json::from_value(change).unwrap());
        let reply =
            args(json!({ "kind": "reply", "thread": "PRRT_a1", "body": " @file " })).unwrap();
        assert!(reply[3].contains("addPullRequestReviewThreadReply"));
        assert_eq!(reply[4..], ["-f", "thread=PRRT_a1", "-f", "body=@file"]);
        assert!(args(json!({ "kind": "reply", "thread": "PRRT_a1", "body": " " })).is_err());
        assert!(args(json!({ "kind": "reply", "thread": "a\"b", "body": "Hi" })).is_err());
        let resolve = |on: bool| {
            args(json!({ "kind": "resolve", "thread": "PRRT_a1", "on": on })).unwrap()[3].clone()
        };
        assert!(resolve(true).contains(" resolveReviewThread"));
        assert!(resolve(false).contains(" unresolveReviewThread"));
    }

    #[test]
    fn reads_actions_jobs_of_check_links_only() {
        assert_eq!(
            actions_job("https://github.com/me/app/actions/runs/12/job/34?pr=7"),
            Some(("me".into(), "app".into(), 12, 34))
        );
        assert_eq!(
            actions_job("https://github.com/me/app/actions/runs/12/jobs/34"),
            Some(("me".into(), "app".into(), 12, 34))
        );
        for url in [
            "https://github.com/me/app/actions/runs/12",
            "https://github.com/me/app/runs/34",
            "https://ci.example.com/me/app/actions/runs/12/job/34",
            "http://github.com/me/app/actions/runs/12/job/34",
            "https://github.com/me/app/actions/runs/0/job/34",
            "https://github.com/me/app/actions/runs/x/job/34",
        ] {
            assert_eq!(actions_job(url), None, "{url}");
        }
    }

    fn head_check(name: &str, failed: bool, job: Option<(u64, u64)>) -> HeadCheck {
        HeadCheck {
            name: name.into(),
            url: None,
            failed,
            job,
        }
    }

    #[test]
    fn chooses_the_named_check_or_every_failed_one() {
        let checks = || {
            vec![
                head_check("test", true, Some((1, 2))),
                head_check("lint", false, Some((1, 3))),
                head_check("deploy", true, None),
            ]
        };
        let names = |found: Vec<HeadCheck>| found.into_iter().map(|c| c.name).collect::<Vec<_>>();
        assert_eq!(names(chosen_checks(checks(), None).unwrap()), ["test", "deploy"]);
        assert_eq!(names(chosen_checks(checks(), Some(" LINT ")).unwrap()), ["lint"]);
        assert!(chosen_checks(checks(), Some("build")).unwrap_err().contains("\"build\""));
        let passing = vec![head_check("lint", false, None)];
        assert_eq!(chosen_checks(passing, None).unwrap_err(), "None of its checks failed.");
    }

    #[test]
    fn names_the_steps_that_failed() {
        let job = json!({ "steps": [
            { "name": "Set up job", "conclusion": "success" },
            { "name": "Run tests", "conclusion": "failure" },
            { "name": "Upload", "conclusion": "skipped" },
            { "name": "Slow", "conclusion": "timed_out" },
        ]});
        assert_eq!(failed_steps(&job), ["Run tests", "Slow"]);
        assert!(failed_steps(&json!({})).is_empty());
    }

    #[test]
    fn comments_with_and_without_files() {
        let link = Link {
            owner: "me".into(),
            name: "app".into(),
            number: 7,
        };
        let comment = |body: &str| change_args(&link, &Change::Comment { body: body.into() });
        assert_eq!(
            comment(" @x\n").unwrap(),
            ["api", "-X", "POST", "repos/me/app/issues/7/comments", "-f", "body=@x"]
        );
        assert!(comment(" ").is_err());
        let file = NewFile {
            path: "/data/shot #1.png".into(),
            name: "shot #1.png".into(),
            mime: "image/png".into(),
        };
        assert_eq!(
            comment_args(&link, &[file]).join(" "),
            "pr comment 7 --repo me/app --body-file - --attach=/data/shot #1.png"
        );
    }

    #[test]
    fn reads_auto_merge_and_viewed_files() {
        let pr = json!({
            "mergeStateStatus": "BLOCKED", "viewerCanEnableAutoMerge": true, "viewerCanDisableAutoMerge": true,
            "isMergeQueueEnabled": false,
            "autoMergeRequest": { "mergeMethod": "SQUASH", "enabledAt": "2026-01-02T00:00:00Z",
                "enabledBy": { "login": "ana", "avatarUrl": null } },
            "repository": { "viewerPermission": "WRITE", "autoMergeAllowed": true, "squashMergeAllowed": true },
        });
        let merging = read_merging(&pr);
        assert!(merging.can_auto_merge && merging.can_cancel_auto_merge);
        let auto = merging.auto_merge.unwrap();
        assert_eq!(auto.method, Some(Method::Squash));
        assert_eq!(auto.by.unwrap().login, "ana");
        // A merge queue isn't followed yet, so auto-merge isn't offered there.
        let mut queued = pr.clone();
        queued["isMergeQueueEnabled"] = json!(true);
        queued["autoMergeRequest"] = Value::Null;
        let merging = read_merging(&queued);
        assert!(!merging.can_auto_merge && merging.auto_merge.is_none());
        let mut off = pr;
        off["repository"]["autoMergeAllowed"] = json!(false);
        assert!(!read_merging(&off).can_auto_merge);
        let checks = read_checks(&json!({ "nodes": [
            { "__typename": "CheckRun", "name": "test", "status": "COMPLETED", "conclusion": "FAILURE",
              "detailsUrl": "https://github.com/me/app/actions/runs/1/job/2" },
            { "__typename": "CheckRun", "name": "vercel", "status": "COMPLETED", "conclusion": "FAILURE",
              "detailsUrl": "https://vercel.com/x" },
        ]}));
        assert!(checks[0].has_log && !checks[1].has_log);
    }
}
