//! Bitbucket Cloud pull requests, through `bkt api`. bkt only calls the API
//! through one of its contexts, so every call names a Cloud one with
//! `--context`, never whatever is active. Bodies are a literal JSON argument
//! (`--input=`), which bkt sends as it is. Bitbucket Data Center has another
//! API, and isn't read.
use super::link::{BitbucketLink, Link, is_name};
use super::{
    Attaches, COMMENTS_GO_APART, Change, ChangedFile, Check, Cli, Commit, Event, Found, Host, Job,
    LISTED, LISTED_CLOSED, LineComments, Merging, Method, NewFile, Person, PullRequestChoices,
    PullRequestDetail, PullRequestInbox, PullRequestSummary, Reviewer, StackedOn, Supports, Thread,
    ThreadComment, Verdict, attach_args, bounded, collect_found, cut_diff, files, first_list_only,
    is_commit, is_same_text, optional, pick, read_all, reply_text, same_commit, signed_in, text,
    wanted_number,
};
use crate::accounts::HostId;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const CLI: Cli = Cli {
    binary: "bkt",
    host: Host::Bitbucket,
};

const SUPPORTS: Supports = Supports {
    // Bitbucket has neither labels nor assignees.
    labels: false,
    assignees: false,
    reviewers: true,
    drafts: true,
    // Bitbucket Cloud can't open a declined pull request again.
    reopen: false,
    approve: true,
    request_changes: true,
    comment: true,
    cubic: false,
    line_comments: LineComments::Apart,
    line_ranges: false,
    check_logs: false,
    rerun: false,
    auto_merge: false,
    viewed_files: false,
};

const HOSTNAME: &str = "bitbucket.org";
/// The most workspaces the inbox reads.
const MAX_WORKSPACES: usize = 5;
/// The most repositories looked in for review requests, the ones updated
/// last. With the workspaces' own lists that's at most 37 requests a refresh,
/// about 450 an hour every five minutes, under half of Bitbucket's 1,000.
const MAX_REPOSITORIES: usize = 20;
/// How many repositories are asked at the same time.
const AT_ONCE: usize = 4;
/// The most pages of one list read.
const MAX_PAGES: usize = 5;

/// One call to Bitbucket's REST API.
#[derive(Debug, PartialEq)]
struct Request {
    method: &'static str,
    path: String,
    params: Vec<(&'static str, String)>,
    body: Option<Value>,
}

impl Request {
    fn get(path: String) -> Self {
        Self {
            method: "GET",
            path,
            params: Vec::new(),
            body: None,
        }
    }

    fn param(mut self, key: &'static str, value: impl Into<String>) -> Self {
        self.params.push((key, value.into()));
        self
    }

    fn send(method: &'static str, path: String, body: Option<Value>) -> Self {
        Self {
            method,
            path,
            params: Vec::new(),
            body,
        }
    }

    /// bkt's arguments, each flag joined to its value so none reads as a flag.
    fn args(&self, context: &str) -> Vec<String> {
        let mut args = vec![
            "api".to_owned(),
            self.path.clone(),
            format!("--context={context}"),
            format!("--method={}", self.method),
        ];
        for (key, value) in &self.params {
            args.push(format!("--param={key}={value}"));
        }
        if let Some(body) = &self.body {
            args.push(format!("--input={body}"));
        }
        args
    }
}

/// The bkt context rcode asks through.
struct Account {
    context: String,
}

impl Account {
    fn new() -> Result<Self, String> {
        Ok(Self {
            context: crate::cli::bitbucket::context()?,
        })
    }

    fn get(&self, request: Request) -> Result<Value, String> {
        CLI.read_json(&request.args(&self.context))
    }

    /// Every page of a list, up to `pages`.
    fn get_pages(&self, request: Request, pages: usize) -> Result<Value, String> {
        let mut rows = Vec::new();
        for page in 1..=pages {
            let mut answer = self.get(Request {
                params: [request.params.clone(), vec![("page", page.to_string())]].concat(),
                ..Request::get(request.path.clone())
            })?;
            let Some(batch) = answer["values"].as_array_mut() else {
                return Err("Bitbucket couldn't be read.".into());
            };
            rows.append(batch);
            if !answer["next"].is_string() {
                return Ok(json!({ "values": rows }));
            }
        }
        Ok(json!({ "values": rows, "next": true }))
    }

    fn write(&self, request: &Request) -> Result<(), String> {
        CLI.write(&request.args(&self.context), None).map(|_| ())
    }
}

/// `{0f…}`: the only form of id rcode passes on.
fn is_uuid(id: &str) -> bool {
    id.len() == 38
        && id.starts_with('{')
        && id.ends_with('}')
        && id[1..37]
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() || byte == b'-')
}

fn repository_path(link: &BitbucketLink) -> String {
    format!("/repositories/{}/{}", link.workspace, link.name)
}

fn pull_request_path(link: &BitbucketLink) -> String {
    format!("{}/pullrequests/{}", repository_path(link), link.number)
}

pub(super) fn inbox(hostname: &str) -> Result<PullRequestInbox, String> {
    if hostname != HOSTNAME {
        return Err("rcode reads pull requests from Bitbucket Cloud only.".into());
    }
    let account = Account::new()?;
    let me = account.get(Request::get("/user".into()))?;
    let uuid = me["uuid"]
        .as_str()
        .filter(|uuid| is_uuid(uuid))
        .ok_or("Bitbucket couldn't be read.")?
        .to_owned();
    let login = signed_in(HostId::Bitbucket)
        .into_iter()
        .find_map(|(hostname, login)| (hostname == HOSTNAME).then_some(login).flatten())
        .or_else(|| optional(&me["nickname"]))
        .unwrap_or_default();
    let workspaces = account.get_pages(
        Request::get("/user/workspaces".into()).param("pagelen", "100"),
        1,
    )?;
    let mut slugs: Vec<String> = workspaces["values"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|access| access["workspace"]["slug"].as_str())
        .filter(|slug| is_name(slug))
        .map(str::to_owned)
        .collect();
    let mut left_out = workspaces["next"] == true || slugs.len() > MAX_WORKSPACES;
    slugs.truncate(MAX_WORKSPACES);

    // The account's own, and the repositories to look for review requests in.
    let account = &account;
    let uuid = &uuid;
    let mut jobs: Vec<Job<Result<Value, String>>> = Vec::new();
    for slug in &slugs {
        let mine = format!("/workspaces/{slug}/pullrequests/{uuid}");
        let closed = mine.clone();
        jobs.push(Box::new(move || {
            account.get(
                Request::get(mine)
                    .param("state", "OPEN")
                    .param("pagelen", LISTED.to_string()),
            )
        }));
        jobs.push(Box::new(move || {
            account.get(
                Request::get(closed)
                    .param("state", "MERGED")
                    .param("state", "DECLINED")
                    .param("pagelen", "50"),
            )
        }));
        let slug = slug.clone();
        jobs.push(Box::new(move || {
            account.get(
                Request::get(format!("/repositories/{slug}"))
                    .param("role", "member")
                    .param("sort", "-updated_on")
                    .param("pagelen", MAX_REPOSITORIES.to_string()),
            )
        }));
    }
    let answers = read_all(Host::Bitbucket, jobs);
    let mut mine = Vec::new();
    let mut closed = Vec::new();
    let mut repositories: Vec<Value> = Vec::new();
    for (index, answer) in answers.into_iter().enumerate() {
        let answer = answer?;
        let rows = answer["values"].as_array().cloned().unwrap_or_default();
        match index % 3 {
            0 => mine.extend(rows),
            1 => closed.extend(rows),
            _ => {
                left_out |= answer["next"].is_string();
                repositories.extend(rows);
            }
        }
    }
    let repositories = latest_repositories(repositories, &mut left_out);
    let searched = bounded(&repositories, AT_ONCE, |full_name| {
        account.get(
            Request::get(format!("/repositories/{full_name}/pullrequests"))
                .param("state", "OPEN")
                .param("q", format!("reviewers.uuid=\"{uuid}\""))
                .param("pagelen", "50"),
        )
    });
    let mut failed = false;
    let mut review = Vec::new();
    for answer in searched {
        match answer {
            Some(Ok(answer)) => {
                review.extend(answer["values"].as_array().cloned().unwrap_or_default())
            }
            _ => failed = true,
        }
    }
    let notice = if failed {
        Some("Some repositories couldn't be read, so review requests may be missing.".into())
    } else if left_out {
        Some(format!(
            "Review requests are looked for in the {MAX_REPOSITORIES} repositories updated last, of your first {MAX_WORKSPACES} workspaces."
        ))
    } else {
        None
    };
    Ok(parse_inbox(login, notice, &review, &mine, &closed))
}

/// The `workspace/name` of the repositories updated last.
fn latest_repositories(mut repositories: Vec<Value>, left_out: &mut bool) -> Vec<String> {
    repositories.sort_by(|a, b| text(&b["updated_on"]).cmp(&text(&a["updated_on"])));
    *left_out |= repositories.len() > MAX_REPOSITORIES;
    repositories
        .iter()
        .filter_map(|repository| repository["full_name"].as_str())
        .filter(|full_name| {
            full_name
                .split_once('/')
                .is_some_and(|(workspace, name)| is_name(workspace) && is_name(name))
        })
        .take(MAX_REPOSITORIES)
        .map(str::to_owned)
        .collect()
}

fn parse_inbox(
    login: String,
    notice: Option<String>,
    review: &[Value],
    mine: &[Value],
    closed: &[Value],
) -> PullRequestInbox {
    let read = |rows: &[Value]| -> Vec<PullRequestSummary> {
        let mut list: Vec<_> = rows.iter().filter_map(summary).collect();
        super::latest_first(&mut list);
        list
    };
    let mut seen = HashSet::new();
    let review = first_list_only(&mut seen, read(review), LISTED);
    let mine = first_list_only(&mut seen, read(mine), LISTED);
    let closed = first_list_only(&mut seen, read(closed), LISTED_CLOSED);
    PullRequestInbox {
        login,
        notice,
        review,
        mine,
        assigned: Vec::new(),
        // Bitbucket can't list what an account took part in.
        watching: Vec::new(),
        closed,
    }
}

pub(super) fn preview(link: &BitbucketLink) -> Result<PullRequestSummary, String> {
    let account = Account::new()?;
    summary(&account.get(Request::get(pull_request_path(link)))?)
        .ok_or_else(|| "Bitbucket doesn't know that pull request.".into())
}

fn person(user: &Value) -> Option<Person> {
    let login = user["nickname"]
        .as_str()
        .or(user["display_name"].as_str())
        .filter(|name| !name.is_empty())?;
    Some(Person {
        login: login.to_owned(),
        id: user["uuid"]
            .as_str()
            .filter(|id| is_uuid(id))
            .map(str::to_owned),
        avatar_url: optional(&user["links"]["avatar"]["href"])
            .filter(|url| url.starts_with("https://")),
        is_bot: user["type"] == "app_user" || user["type"] == "team",
    })
}

fn state(pr: &Value) -> &'static str {
    match pr["state"].as_str() {
        Some("MERGED") => "merged",
        Some("DECLINED" | "SUPERSEDED") => "closed",
        _ if pr["draft"] == true => "draft",
        _ => "open",
    }
}

fn summary(pr: &Value) -> Option<PullRequestSummary> {
    let state = state(pr);
    // Bitbucket says when a pull request last changed, not when it closed.
    let closed_on = (state == "merged" || state == "closed").then(|| text(&pr["updated_on"]));
    let source = text(&pr["source"]["repository"]["full_name"]);
    let destination = text(&pr["destination"]["repository"]["full_name"]);
    Some(PullRequestSummary {
        host: Host::Bitbucket,
        number: pr["id"].as_i64()?,
        title: text(&pr["title"]),
        // Read like any link, and only kept when it's a pull request's.
        url: match Link::parse(pr["links"]["html"]["href"].as_str()?) {
            Ok(Link::Bitbucket(link)) => link.url(),
            _ => return None,
        },
        state,
        repository: destination.clone(),
        author: person(&pr["author"]),
        body: text(&pr["description"]),
        created_at: text(&pr["created_on"]),
        updated_at: text(&pr["updated_on"]),
        merged_at: closed_on.clone().filter(|_| state == "merged"),
        closed_at: closed_on,
        additions: None,
        deletions: None,
        changed_files: None,
        base_ref: text(&pr["destination"]["branch"]["name"]),
        head_ref: text(&pr["source"]["branch"]["name"]),
        head_sha: text(&pr["source"]["commit"]["hash"]),
        is_fork: !source.is_empty() && source != destination,
        review_decision: None,
        mergeable: None,
        checks: None,
    })
}

/// Everything one pull request page shows, as Bitbucket answered it.
#[derive(Default)]
struct Parts {
    pr: Value,
    repository: Value,
    me: Value,
    comments: Value,
    commits: Value,
    diffstat: Value,
    statuses: Value,
    checks: Value,
    permission: Value,
    parents: Value,
}

pub(super) fn detail(link: &BitbucketLink) -> Result<PullRequestDetail, String> {
    let account = Account::new()?;
    let path = pull_request_path(link);
    let repository = repository_path(link);
    let account = &account;
    let get =
        |request: Request| -> Job<Result<Value, String>> { Box::new(move || account.get(request)) };
    let pages = |request: Request, count: usize| -> Job<Result<Value, String>> {
        Box::new(move || account.get_pages(request, count))
    };
    let mut answers = read_all(
        Host::Bitbucket,
        vec![
            get(read_pull_request(&path)),
            get(Request::get(repository.clone())),
            get(Request::get("/user".into())),
            pages(
                Request::get(format!("{path}/comments")).param("pagelen", "100"),
                MAX_PAGES,
            ),
            pages(
                Request::get(format!("{path}/commits")).param("pagelen", "50"),
                2,
            ),
            pages(
                Request::get(format!("{path}/diffstat")).param("pagelen", "100"),
                MAX_PAGES,
            ),
            get(Request::get(format!("{path}/statuses")).param("pagelen", "100")),
            get(Request::get(format!("{path}/mergeability/checks"))),
            get(Request::get(format!(
                "/user/workspaces/{}/permissions/repositories",
                link.workspace
            ))
            .param(
                "q",
                format!("repository.full_name=\"{}/{}\"", link.workspace, link.name),
            )),
        ],
    )
    .into_iter();
    let mut next = || {
        answers
            .next()
            .unwrap_or_else(|| Err("Bitbucket didn't answer.".into()))
    };
    let mut parts = Parts {
        pr: next()?,
        repository: next()?,
        me: next()?,
        comments: next()?,
        commits: next()?,
        diffstat: next()?,
        // Builds and merge checks that can't be read leave their part empty.
        statuses: next().unwrap_or_default(),
        checks: next().unwrap_or_default(),
        permission: next().unwrap_or_default(),
        parents: Value::Null,
    };
    let base = text(&parts.pr["destination"]["branch"]["name"]);
    let trunk = text(&parts.repository["mainbranch"]["name"]);
    if !base.is_empty() && base != trunk && !base.contains(['"', '\\']) {
        parts.parents = account
            .get(
                Request::get(format!("{repository}/pullrequests"))
                    .param("q", format!("source.branch.name=\"{base}\""))
                    .param("state", "OPEN")
                    .param("pagelen", "5"),
            )
            .unwrap_or_default();
    }
    parse_detail(&parts)
}

/// The pull request with the merge strategies its branch allows.
fn read_pull_request(path: &str) -> Request {
    Request::get(path.to_owned()).param(
        "fields",
        "+destination.branch.merge_strategies,+destination.branch.default_merge_strategy",
    )
}

fn rows(list: &Value) -> impl Iterator<Item = &Value> {
    list["values"].as_array().into_iter().flatten()
}

fn parse_detail(parts: &Parts) -> Result<PullRequestDetail, String> {
    let pr = &parts.pr;
    let summary = summary(pr).ok_or("Bitbucket doesn't know that pull request.")?;
    let head = summary.head_sha.clone();

    let commits: Vec<Commit> = rows(&parts.commits)
        .filter_map(|commit| {
            let author = &commit["author"];
            Some(Commit {
                sha: commit["hash"].as_str()?.to_owned(),
                headline: text(&commit["message"])
                    .lines()
                    .next()
                    .unwrap_or_default()
                    .to_owned(),
                at: text(&commit["date"]),
                author: person(&author["user"]).unwrap_or_else(|| Person {
                    // `Name <email>`: only the name.
                    login: text(&author["raw"])
                        .split('<')
                        .next()
                        .unwrap_or_default()
                        .trim()
                        .to_owned(),
                    id: None,
                    avatar_url: None,
                    is_bot: false,
                }),
            })
        })
        .collect();

    let files: Vec<ChangedFile> = rows(&parts.diffstat)
        .map(|file| ChangedFile {
            viewed: None,
            path: file["new"]["path"]
                .as_str()
                .or(file["old"]["path"].as_str())
                .unwrap_or_default()
                .to_owned(),
            // Bitbucket doesn't count lines of binary or excluded files.
            additions: file["lines_added"].as_i64().unwrap_or(0),
            deletions: file["lines_removed"].as_i64().unwrap_or(0),
            change: match file["status"].as_str() {
                Some("added") => "added",
                Some("removed") => "deleted",
                Some("renamed") => "renamed",
                _ => "modified",
            }
            .into(),
        })
        .collect();

    let (timeline, threads) = read_comments(&parts.comments, &pr["participants"]);
    let reviewers = read_reviewers(&pr["participants"]);
    let me = text(&parts.me["uuid"]);
    let is_mine = !me.is_empty() && text(&pr["author"]["uuid"]) == me;
    let permission = rows(&parts.permission)
        .find_map(|row| row["permission"].as_str())
        .unwrap_or("none");
    let can_write = matches!(permission, "write" | "admin");
    let checks = read_statuses(&parts.statuses, &head);
    let merging = read_merging(pr, &parts.checks, &checks, can_write);
    let trunk = optional(&parts.repository["mainbranch"]["name"]);
    let number = summary.number;
    let stacked_on = rows(&parts.parents)
        .filter(|parent| parent["id"].as_i64() != Some(number))
        .find_map(|parent| {
            let parent = self::summary(parent)?;
            Some(StackedOn {
                number: parent.number,
                title: parent.title,
                url: parent.url,
                state: parent.state,
            })
        });
    let open = matches!(summary.state, "open" | "draft");
    Ok(PullRequestDetail {
        host: Host::Bitbucket,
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
        additions: Some(files.iter().map(|file| file.additions).sum()),
        deletions: Some(files.iter().map(|file| file.deletions).sum()),
        changed_files: files.len() as i64,
        base_ref: summary.base_ref,
        head_ref: summary.head_ref,
        head_sha: head,
        review_decision: review_decision(&pr["participants"], merging.required_approvals),
        mergeable: mergeable(pr, &parts.checks),
        merging,
        commit_count: commits.len() as i64,
        commits,
        checks,
        reviewers,
        timeline,
        threads,
        files,
        labels: Vec::new(),
        assignees: Vec::new(),
        trunk,
        stacked_on,
        supports: SUPPORTS,
        can_comment: true,
        attaches: if can_write {
            Attaches::Images
        } else {
            Attaches::Nothing
        },
        can_edit: open && (is_mine || can_write),
        can_close: open && (is_mine || can_write),
        can_reopen: false,
        can_manage: open && can_write,
        is_mine,
        can_rerun: false,
    })
}

/// Comments for the conversation and threads on lines, with approvals and
/// requested changes as reviews.
fn read_comments(comments: &Value, participants: &Value) -> (Vec<Event>, Vec<Thread>) {
    let all: Vec<&Value> = rows(comments)
        .filter(|comment| comment["deleted"] != true)
        .collect();
    let by_id: HashMap<i64, &Value> = all
        .iter()
        .filter_map(|comment| Some((comment["id"].as_i64()?, *comment)))
        .collect();
    let root_of = |comment: &Value| -> i64 {
        let mut current = comment;
        // Bounded, in case a reply points back at itself.
        for _ in 0..100 {
            match current["parent"]["id"]
                .as_i64()
                .and_then(|id| by_id.get(&id))
            {
                Some(parent) => current = parent,
                None => break,
            }
        }
        current["id"].as_i64().unwrap_or_default()
    };
    let mut timeline = Vec::new();
    let mut threads: Vec<Thread> = Vec::new();
    let mut thread_of: HashMap<i64, usize> = HashMap::new();
    for comment in &all {
        let root = root_of(comment);
        let root_comment = by_id.get(&root).copied().unwrap_or(comment);
        let inline = &root_comment["inline"];
        let body = text(&comment["content"]["raw"]);
        if !inline.is_object() {
            timeline.push(Event {
                id: comment["id"].to_string(),
                kind: "comment",
                person: person(&comment["user"]),
                state: None,
                body,
                at: text(&comment["created_on"]),
            });
            continue;
        }
        let index = *thread_of.entry(root).or_insert_with(|| {
            let to = inline["to"].as_i64();
            threads.push(Thread {
                id: root.to_string(),
                path: text(&inline["path"]),
                line: to.or(inline["from"].as_i64()),
                side: if to.is_some() {
                    "additions"
                } else {
                    "deletions"
                },
                resolved: root_comment["resolution"].is_object(),
                // Bitbucket doesn't say a comment is on a replaced line.
                outdated: false,
                can_reply: true,
                can_resolve: true,
                comment_count: 0,
                comments: Vec::new(),
            });
            threads.len() - 1
        });
        let thread = &mut threads[index];
        thread.comments.push(ThreadComment {
            id: comment["id"].to_string(),
            person: person(&comment["user"]),
            body,
            at: text(&comment["created_on"]),
        });
        thread.comment_count = thread.comments.len();
    }
    for thread in &mut threads {
        thread.comments.sort_by(|a, b| a.at.cmp(&b.at));
    }
    for participant in participants.as_array().into_iter().flatten() {
        let state = match participant["state"].as_str() {
            Some("approved") => "approved",
            Some("changes_requested") => "changes_requested",
            _ => continue,
        };
        let Some(at) = optional(&participant["participated_on"]) else {
            continue;
        };
        timeline.push(Event {
            id: format!("{}-{state}", text(&participant["user"]["uuid"])),
            kind: "review",
            person: person(&participant["user"]),
            state: Some(state.into()),
            body: String::new(),
            at,
        });
    }
    timeline.sort_by(|a, b| a.at.cmp(&b.at));
    (timeline, threads)
}

/// Who was asked, and who reviewed without being asked.
fn read_reviewers(participants: &Value) -> Vec<Reviewer> {
    participants
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|participant| {
            let state = match participant["state"].as_str() {
                Some("approved") => "approved",
                Some("changes_requested") => "changes_requested",
                _ if participant["role"] == "REVIEWER" => "requested",
                _ => return None,
            };
            Some(Reviewer {
                person: person(&participant["user"])?,
                state: state.into(),
                members: Vec::new(),
                more_members: 0,
            })
        })
        .collect()
}

fn review_decision(participants: &Value, required: i64) -> Option<String> {
    let states: Vec<&str> = participants
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|participant| participant["state"].as_str())
        .collect();
    if states.contains(&"changes_requested") {
        return Some("changes_requested".into());
    }
    let approvals = states.iter().filter(|state| **state == "approved").count() as i64;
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

fn git_check(checks: &Value) -> Option<&Value> {
    rows(checks).find(|check| check["type"] == "git_mergeability_check")
}

fn mergeable(pr: &Value, checks: &Value) -> Option<String> {
    if pr["state"] != "OPEN" {
        return None;
    }
    Some(
        match git_check(checks).and_then(|check| check["reason"].as_str()) {
            Some("clean") => "mergeable",
            Some("conflicts" | "merge_impossible") => "conflicting",
            _ => "unknown",
        }
        .into(),
    )
}

/// A merge check that holds the merge back, or would if this account couldn't
/// get past it: one that failed while enforced counts even when Bitbucket
/// doesn't block it, since rcode never gets past a rule.
fn holds_back(check: &Value) -> bool {
    check["blocking"] == true || (check["status"] == "FAILED" && check["required"] == true)
}

/// The merge checks as GitHub's `mergeStateStatus`.
fn merge_status(pr: &Value, checks: &Value, builds: &[Check]) -> &'static str {
    if pr["state"] != "OPEN" {
        return "unknown";
    }
    if pr["draft"] == true {
        return "draft";
    }
    let all: Vec<&Value> = rows(checks).collect();
    if all.is_empty() {
        return "unknown";
    }
    if let Some(git) = git_check(checks) {
        match git["reason"].as_str() {
            Some("conflicts" | "merge_impossible") => return "dirty",
            Some("clean") => {}
            _ => return "unknown",
        }
    }
    if all.iter().any(|check| holds_back(check)) {
        return "blocked";
    }
    if all.iter().any(|check| {
        matches!(check["status"].as_str(), Some("PENDING" | "UNKNOWN")) && check["required"] == true
    }) {
        return "unknown";
    }
    let failed = all.iter().any(|check| check["status"] == "FAILED")
        || builds.iter().any(|build| build.status == "failed");
    if failed { "unstable" } else { "clean" }
}

fn strategy(method: Method) -> &'static str {
    match method {
        Method::Merge => "merge_commit",
        Method::Squash => "squash",
        Method::Rebase => "rebase_fast_forward",
    }
}

fn method(strategy: &str) -> Option<Method> {
    [Method::Merge, Method::Squash, Method::Rebase]
        .into_iter()
        .find(|method| self::strategy(*method) == strategy)
}

fn read_merging(pr: &Value, checks: &Value, builds: &[Check], can_write: bool) -> Merging {
    let branch = &pr["destination"]["branch"];
    let methods: Vec<Method> = branch["merge_strategies"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|strategy| method(strategy.as_str()?))
        .collect();
    let default_method = branch["default_merge_strategy"]
        .as_str()
        .and_then(method)
        .filter(|method| methods.contains(method));
    let permission = rows(checks).find(|check| check["type"] == "current_user_permission_check");
    let required_approvals = rows(checks)
        .filter(|check| check["type"] == "standard_merge_check")
        .filter_map(|check| check["requirement"]["minimum_approvals"].as_i64())
        .max()
        .unwrap_or(0);
    Merging {
        auto_merge: None,
        can_auto_merge: false,
        can_cancel_auto_merge: false,
        status: merge_status(pr, checks, builds).into(),
        methods,
        default_method,
        required_approvals,
        can_merge: match permission {
            Some(check) => check["status"] == "PASSED",
            None => can_write,
        },
        can_bypass: false,
    }
}

/// Builds that reported on the head commit, the latest of each.
fn read_statuses(statuses: &Value, head: &str) -> Vec<Check> {
    let mut seen = HashSet::new();
    let mut rows: Vec<&Value> = rows(statuses)
        .filter(|status| same_commit(&text(&status["commit"]["hash"]), head))
        .collect();
    rows.sort_by(|a, b| text(&b["updated_on"]).cmp(&text(&a["updated_on"])));
    rows.into_iter()
        .filter(|status| seen.insert(text(&status["key"])))
        .map(|status| {
            let state = match status["state"].as_str() {
                Some("SUCCESSFUL") => "passed",
                Some("FAILED") => "failed",
                Some("STOPPED") => "cancelled",
                _ => "running",
            };
            Check {
                has_log: false,
                name: status["name"]
                    .as_str()
                    .or(status["key"].as_str())
                    .unwrap_or_default()
                    .to_owned(),
                workflow: None,
                status: state,
                url: optional(&status["url"]).filter(|url| url.starts_with("https://")),
                started_at: optional(&status["created_on"]),
                completed_at: (state != "running")
                    .then(|| optional(&status["updated_on"]))
                    .flatten(),
                is_required: false,
            }
        })
        .collect()
}

pub(super) fn diff(link: &BitbucketLink) -> Result<String, String> {
    let account = Account::new()?;
    let request = Request::get(format!("{}/diff", pull_request_path(link)));
    let diff = CLI.read(&request.args(&account.context))?;
    cut_diff(without_excluded(&diff))
}

/// Bitbucket writes `File excluded by pattern "…"` where a lock file's patch
/// would be, which isn't a patch line: the file is left with its header only.
fn without_excluded(diff: &str) -> String {
    let mut out = String::with_capacity(diff.len());
    for line in diff.split_inclusive('\n') {
        if line.starts_with("File excluded by pattern") {
            continue;
        }
        out.push_str(line);
    }
    out
}

pub(super) fn choices(link: &BitbucketLink) -> Result<PullRequestChoices, String> {
    let account = Account::new()?;
    let members = account.get_pages(
        Request::get(format!("/workspaces/{}/members", link.workspace)).param("pagelen", "100"),
        2,
    )?;
    Ok(PullRequestChoices {
        people: rows(&members)
            .filter_map(|membership| person(&membership["user"]))
            .filter(|person| person.id.is_some())
            .collect(),
        labels: Vec::new(),
    })
}

pub(super) fn edit(link: &BitbucketLink, change: &Change) -> Result<(), String> {
    // Refused before anything is asked.
    writes(&pull_request_path(link), change, &Value::Null, &Value::Null).or_else(|error| {
        if error == NEEDS_STATE {
            Ok(Vec::new())
        } else {
            Err(error)
        }
    })?;
    let account = Account::new()?;
    let path = pull_request_path(link);
    let pr = account.get(read_pull_request(&path))?;
    let checks = if matches!(change, Change::Merge { .. }) {
        account.get(Request::get(format!("{path}/mergeability/checks")))?
    } else {
        Value::Null
    };
    for request in writes(&path, change, &pr, &checks)? {
        account.write(&request)?;
    }
    Ok(())
}

/// Comments with pictures, which `bkt` keeps in the repository's Downloads.
pub(super) fn comment_with_files(
    link: &BitbucketLink,
    body: &str,
    files: &[NewFile],
) -> Result<(), String> {
    if body.trim().is_empty() {
        return Err("Bitbucket needs some text with the images.".into());
    }
    let account = Account::new()?;
    let staged = files::stage(files)?;
    let args = comment_args(link, &account.context, body, &staged.files);
    CLI.upload(&args, None).map(|_| ())
}

fn comment_args(link: &BitbucketLink, context: &str, body: &str, files: &[NewFile]) -> Vec<String> {
    [
        "pr".to_owned(),
        "comment".to_owned(),
        link.number.to_string(),
        format!("--context={context}"),
        format!("--workspace={}", link.workspace),
        format!("--repo={}", link.name),
        format!("--text={}", body.trim()),
    ]
    .into_iter()
    .chain(attach_args("--attach", files))
    .collect()
}

/// Said by `writes` when it needs the pull request as it is now.
const NEEDS_STATE: &str = "needs the pull request";

/// The calls a change makes, in order, after checking what it was made from
/// still holds. `pr` is null before it was read.
fn writes(path: &str, change: &Change, pr: &Value, checks: &Value) -> Result<Vec<Request>, String> {
    match change {
        Change::Label { .. } => return Err("Bitbucket pull requests have no labels.".into()),
        Change::Assignee { .. } => return Err("Bitbucket pull requests have no assignees.".into()),
        Change::AskCubic => return Err("cubic only reviews pull requests on GitHub.".into()),
        Change::Close { on: false } => {
            return Err("Bitbucket can't open a declined pull request again.".into());
        }
        Change::Reviewer { login, .. } if !is_uuid(login) => {
            return Err("That isn't a Bitbucket account.".into());
        }
        Change::Reply { thread, body } => {
            return Ok(vec![Request::send(
                "POST",
                format!("{path}/comments"),
                Some(json!({
                    "content": { "raw": reply_text(body)? },
                    "parent": { "id": comment_id(thread)? },
                })),
            )]);
        }
        Change::Comment { body } => {
            return Ok(vec![Request::send(
                "POST",
                format!("{path}/comments"),
                Some(json!({ "content": { "raw": reply_text(body)? } })),
            )]);
        }
        Change::Resolve { thread, on } => {
            return Ok(vec![Request::send(
                if *on { "POST" } else { "DELETE" },
                format!("{path}/comments/{}/resolve", comment_id(thread)?),
                None,
            )]);
        }
        Change::Review { comments, .. } if !comments.is_empty() => {
            return Err(COMMENTS_GO_APART.into());
        }
        Change::Review { commit, .. }
        | Change::Merge { commit, .. }
        | Change::LineComment { commit, .. }
            if !is_commit(commit) =>
        {
            return Err("That isn't a commit.".into());
        }
        Change::Review {
            verdict: Verdict::Comment,
            body,
            ..
        } if body.trim().is_empty() => return Err("Write something first.".into()),
        _ if pr.is_null() => return Err(NEEDS_STATE.into()),
        _ => {}
    }
    if pr["state"] != "OPEN" {
        return Err("Only an open pull request can change that.".into());
    }
    // A PUT replaces the pull request, so what it doesn't change goes back.
    let update = |changes: Value| {
        let mut body = json!({
            "title": text(&pr["title"]),
            "description": text(&pr["description"]),
            "reviewers": reviewer_ids(pr),
        });
        for field in ["draft", "close_source_branch"] {
            if pr[field].is_boolean() {
                body[field] = pr[field].clone();
            }
        }
        if let (Some(body), Some(changes)) = (body.as_object_mut(), changes.as_object()) {
            body.extend(changes.clone());
        }
        Ok(vec![Request::send("PUT", path.to_owned(), Some(body))])
    };
    match change {
        Change::Body { body, expected } => {
            if !is_same_text(&text(&pr["description"]), expected) {
                return Err(
                    "The description changed on Bitbucket while you were writing, so it wasn't saved."
                        .into(),
                );
            }
            update(json!({ "description": body }))
        }
        Change::Reviewer { login, add } => {
            let mut ids: Vec<Value> = reviewer_ids(pr)
                .into_iter()
                .filter(|reviewer| reviewer["uuid"] != login.as_str())
                .collect();
            if *add {
                ids.push(json!({ "uuid": login }));
            }
            update(json!({ "reviewers": ids }))
        }
        Change::Draft { on } => {
            if pr["draft"] == *on {
                return Ok(Vec::new());
            }
            update(json!({ "draft": on }))
        }
        Change::Close { .. } => Ok(vec![Request::send("POST", format!("{path}/decline"), None)]),
        Change::LineComment { comment, commit } => {
            check_head(pr, commit)?;
            let body = comment.checked()?;
            // It takes one line, so a comment goes on the last of them.
            let at = comment.end;
            let (side, path_there) = if at.is_removed() {
                ("from", comment.old_path.as_deref().unwrap_or(&comment.path))
            } else {
                ("to", comment.path.as_str())
            };
            let mut inline = json!({ "path": path_there });
            inline[side] = json!(at.line());
            Ok(vec![Request::send(
                "POST",
                format!("{path}/comments"),
                Some(json!({ "content": { "raw": body }, "inline": inline })),
            )])
        }
        Change::Review {
            verdict,
            body,
            commit,
            ..
        } => {
            // Bitbucket approves whatever the head is, so it has to be the one
            // the person saw.
            check_head(pr, commit)?;
            let body = body.trim();
            let mut calls = match verdict {
                Verdict::Approve => vec![Request::send("POST", format!("{path}/approve"), None)],
                Verdict::RequestChanges => {
                    vec![Request::send(
                        "POST",
                        format!("{path}/request-changes"),
                        None,
                    )]
                }
                Verdict::Comment => Vec::new(),
            };
            if !body.is_empty() {
                calls.push(Request::send(
                    "POST",
                    format!("{path}/comments"),
                    Some(json!({ "content": { "raw": body } })),
                ));
            }
            Ok(calls)
        }
        Change::Merge { method, commit, .. } => {
            check_head(pr, commit)?;
            check_mergeable(pr, checks)?;
            let allowed = read_merging(pr, checks, &[], false).methods;
            if !allowed.contains(method) {
                return Err("The branch doesn't allow that way of merging.".into());
            }
            Ok(vec![Request::send(
                "POST",
                format!("{path}/merge"),
                Some(json!({ "merge_strategy": strategy(*method) })),
            )])
        }
        Change::Label { .. }
        | Change::Assignee { .. }
        | Change::AskCubic
        | Change::Comment { .. }
        | Change::Reply { .. }
        | Change::Resolve { .. } => {
            unreachable!("answered above")
        }
    }
}

/// The number of a conversation's first comment, which stands for all of it.
fn comment_id(thread: &str) -> Result<u64, String> {
    thread
        .parse()
        .map_err(|_| "That isn't a conversation.".into())
}

fn reviewer_ids(pr: &Value) -> Vec<Value> {
    pr["reviewers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|reviewer| reviewer["uuid"].as_str())
        .filter(|uuid| is_uuid(uuid))
        .map(|uuid| json!({ "uuid": uuid }))
        .collect()
}

/// Bitbucket gives short hashes, so the head matches by prefix.
fn check_head(pr: &Value, commit: &str) -> Result<(), String> {
    if same_commit(&text(&pr["source"]["commit"]["hash"]), commit) {
        Ok(())
    } else {
        Err("Something was pushed since you looked. Look at it again first.".into())
    }
}

/// Bitbucket's merge checks, right before merging. Nothing gets past one.
fn check_mergeable(pr: &Value, checks: &Value) -> Result<(), String> {
    if pr["draft"] == true {
        return Err("It's still a draft, so it wasn't merged.".into());
    }
    let all: Vec<&Value> = rows(checks).collect();
    if all.is_empty() {
        return Err("Bitbucket couldn't say if it can merge. Try again in a moment.".into());
    }
    // A merge queue would merge it later, with others.
    if all
        .iter()
        .any(|check| check["type"] == "merge_queue_check" && check["required"] == true)
    {
        return Err(
            "This branch merges through a merge queue, which rcode doesn't join. Merge it on Bitbucket."
                .into(),
        );
    }
    for check in &all {
        if !holds_back(check) {
            continue;
        }
        return Err(match check["type"].as_str() {
            Some("git_mergeability_check") => {
                "The branch has conflicts, so it wasn't merged.".into()
            }
            Some("current_user_permission_check") => {
                "Bitbucket doesn't let this account merge it.".into()
            }
            Some("pullrequest_state_check") => "Only an open pull request can be merged.".into(),
            _ => "The repository's merge checks aren't met, so it wasn't merged.".into(),
        });
    }
    if all.iter().any(|check| {
        check["type"] == "git_mergeability_check" && check["reason"].as_str() != Some("clean")
    }) {
        return Err("Bitbucket is still checking if it can merge. Try again in a moment.".into());
    }
    Ok(())
}

/// The pull request a link leads to, for a chat.
pub(super) fn find(link: &BitbucketLink, wanted: &str) -> Result<Option<Found>, String> {
    let account = Account::new()?;
    let pr = account.get(Request::get(pull_request_path(link)))?;
    let me = text(&account.get(Request::get("/user".into()))?["uuid"]);
    Ok(found(wanted, &pr, &me))
}

/// The pull request of each branch and `#n` of a repository, for chats.
pub(super) fn find_in(
    workspace: &str,
    name: &str,
    wanted: &[String],
) -> Result<Vec<Found>, String> {
    let account = Account::new()?;
    let repository = format!("/repositories/{workspace}/{name}");
    let full_name = format!("{workspace}/{name}");
    let me = text(&account.get(Request::get("/user".into()))?["uuid"]);
    let trunk = text(&account.get(Request::get(repository.clone()))?["mainbranch"]["name"]);
    let account = &account;
    let (me, repository) = (&me, &repository);
    let answers = bounded(wanted, 4, |value| -> Result<Option<Found>, String> {
        if let Some(number) = wanted_number(value) {
            let pr = account.get(Request::get(format!("{repository}/pullrequests/{number}")))?;
            return Ok(found(value, &pr, me));
        }
        // A quote would end the query's string.
        if *value == trunk || value.contains(['"', '\\']) {
            return Ok(None);
        }
        let list = account.get(
            Request::get(format!("{repository}/pullrequests"))
                .param("q", format!("source.branch.name=\"{value}\""))
                .param("state", "OPEN")
                .param("state", "MERGED")
                .param("state", "DECLINED")
                .param("sort", "-created_on")
                .param("pagelen", "20"),
        )?;
        Ok(pick(
            rows(&list)
                .filter_map(|pr| {
                    let found = found(value, pr, me)?;
                    let is_stranger = pr["source"]["repository"]["full_name"] != full_name.as_str()
                        && !found.is_mine;
                    Some((found, is_stranger))
                })
                .collect(),
        ))
    });
    collect_found(answers)
}

fn found(wanted: &str, pr: &Value, me: &str) -> Option<Found> {
    Some(Found {
        wanted: wanted.to_owned(),
        summary: summary(pr)?,
        is_mine: !me.is_empty() && pr["author"]["uuid"] == me,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PR: &str = include_str!("tests/bitbucket-pr.json");
    const HEAD: &str = "5425c4ac4d5e49cddf91ff8da04ca8eea9248b04";
    const ANA: &str = "{11111111-2222-3333-4444-555555555555}";

    fn value(json: &str) -> Value {
        serde_json::from_str(json).unwrap()
    }

    fn checks(extra: Value) -> Value {
        let mut values = vec![
            json!({ "type": "pullrequest_state_check", "status": "PASSED", "required": true, "blocking": false, "state": "OPEN" }),
            json!({ "type": "current_user_permission_check", "status": "PASSED", "required": true, "blocking": false }),
            json!({ "type": "git_mergeability_check", "status": "PASSED", "required": true, "blocking": false, "reason": "clean" }),
        ];
        values.extend(extra.as_array().cloned().unwrap_or_default());
        json!({ "values": values })
    }

    fn parts() -> Parts {
        Parts {
            pr: value(PR),
            repository: json!({ "mainbranch": { "name": "master" } }),
            me: json!({ "uuid": "{043857bd-bfc6-40b2-a003-0babe099f69c}" }),
            comments: json!({ "values": [
                { "id": 10, "content": { "raw": "Looks fine" }, "user": { "nickname": "ana", "uuid": ANA }, "created_on": "2026-12-27T03:40:00Z" },
                { "id": 11, "content": { "raw": "Pin it?" }, "user": { "nickname": "ana", "uuid": ANA }, "created_on": "2026-12-27T03:41:00Z",
                  "inline": { "path": "package.json", "to": 53, "from": null }, "resolution": { "type": "comment_resolution" } },
                { "id": 12, "content": { "raw": "Done" }, "user": { "nickname": "bot" }, "created_on": "2026-12-27T03:42:00Z", "parent": { "id": 11 },
                  "inline": { "path": "package.json", "to": 53 } },
                { "id": 13, "content": { "raw": "Old" }, "user": { "nickname": "ana" }, "created_on": "2026-12-27T03:43:00Z",
                  "inline": { "path": "yarn.lock", "from": 7 } },
                { "id": 14, "content": { "raw": "gone" }, "deleted": true, "created_on": "2026-12-27T03:44:00Z" },
            ] }),
            commits: json!({ "values": [{ "hash": HEAD, "date": "2026-12-27T03:29:00+00:00", "message": "Update pre-commit\n\nbody",
                "author": { "raw": "Renovate Bot <bot@example.com>" } }] }),
            diffstat: value(
                r#"{"values":[{"type":"diffstat","lines_added":1,"lines_removed":1,"status":"modified","old":{"path":"package.json"},"new":{"path":"package.json"}},{"type":"diffstat","lines_added":null,"lines_removed":null,"status":"modified","old":{"path":"yarn.lock"},"new":{"path":"yarn.lock"}},{"lines_added":3,"lines_removed":0,"status":"added","old":null,"new":{"path":"b.txt"}}]}"#,
            ),
            statuses: json!({ "values": [
                { "key": "1", "state": "FAILED", "name": "Build", "commit": { "hash": HEAD }, "url": "https://ci/1", "updated_on": "2026-12-27T03:45:00Z" },
                { "key": "1", "state": "SUCCESSFUL", "name": "Build", "commit": { "hash": HEAD }, "url": "https://ci/1", "updated_on": "2026-12-27T03:56:00Z" },
                { "key": "2", "state": "INPROGRESS", "name": "Lint", "commit": { "hash": HEAD }, "updated_on": "2026-12-27T03:50:00Z" },
                { "key": "3", "state": "FAILED", "name": "Old", "commit": { "hash": "7bc5d47bb5ac854b" } },
            ] }),
            checks: checks(json!([
                { "type": "standard_merge_check", "status": "FAILED", "required": true, "blocking": true,
                  "check": { "kind": "minimum_approvals" }, "requirement": { "minimum_approvals": 2 }, "observed": { "approval_count": 1 } },
            ])),
            permission: json!({ "values": [{ "permission": "write" }] }),
            parents: Value::Null,
        }
    }

    #[test]
    fn reads_a_pull_request() {
        let pr = parse_detail(&parts()).unwrap();
        assert_eq!(pr.host, Host::Bitbucket);
        assert_eq!((pr.number, pr.state), (5697, "open"));
        assert_eq!(
            pr.url,
            "https://bitbucket.org/atlassian/aui/pull-requests/5697"
        );
        assert_eq!(pr.repository, "atlassian/aui");
        let author = pr.author.as_ref().unwrap();
        assert_eq!(author.login, "atlassian-renovate-bot");
        assert_eq!(
            author.id.as_deref(),
            Some("{043857bd-bfc6-40b2-a003-0babe099f69c}")
        );
        assert!(author.is_bot);
        assert_eq!(
            (pr.base_ref.as_str(), pr.head_ref.as_str()),
            ("master", "issue/renovate-master-pre-commit-2.n")
        );
        assert_eq!(pr.head_sha, "5425c4ac4d5e");
        assert_eq!(
            (pr.additions, pr.deletions, pr.changed_files),
            (Some(4), Some(1), 3)
        );
        let files: Vec<_> = pr
            .files
            .iter()
            .map(|f| (f.path.as_str(), f.change.as_str()))
            .collect();
        assert_eq!(
            files,
            [
                ("package.json", "modified"),
                ("yarn.lock", "modified"),
                ("b.txt", "added")
            ]
        );
        assert_eq!(pr.commits[0].headline, "Update pre-commit");
        assert_eq!(pr.commits[0].author.login, "Renovate Bot");
        let checks: Vec<_> = pr
            .checks
            .iter()
            .map(|c| (c.name.as_str(), c.status, c.completed_at.is_some()))
            .collect();
        assert_eq!(
            checks,
            [("Build", "passed", true), ("Lint", "running", false)]
        );
        let reviewers: Vec<_> = pr
            .reviewers
            .iter()
            .map(|r| (r.person.login.as_str(), r.state.as_str()))
            .collect();
        assert_eq!(
            reviewers,
            [("confluence-depr-bot", "approved"), ("ana", "requested")]
        );
        assert_eq!(pr.review_decision.as_deref(), Some("review_required"));
        assert_eq!(pr.mergeable.as_deref(), Some("mergeable"));
        assert_eq!(pr.merging.status, "blocked");
        assert_eq!(pr.merging.required_approvals, 2);
        assert_eq!(
            pr.merging.methods,
            [Method::Merge, Method::Squash, Method::Rebase]
        );
        assert_eq!(pr.merging.default_method, Some(Method::Squash));
        assert!(pr.merging.can_merge && !pr.merging.can_bypass);
        assert!(pr.labels.is_empty() && pr.assignees.is_empty());
        assert!(pr.is_mine && pr.can_edit && pr.can_close && !pr.can_reopen && pr.can_manage);
        assert!(!pr.supports.labels && !pr.supports.reopen && pr.supports.request_changes);
        assert_eq!(pr.trunk.as_deref(), Some("master"));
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
                ("comment", None, "Looks fine"),
                ("review", Some("approved"), "")
            ]
        );
        assert_eq!(pr.threads.len(), 2);
        let first = &pr.threads[0];
        assert_eq!(
            (first.path.as_str(), first.line, first.side, first.resolved),
            ("package.json", Some(53), "additions", true)
        );
        assert_eq!(
            first
                .comments
                .iter()
                .map(|c| c.body.as_str())
                .collect::<Vec<_>>(),
            ["Pin it?", "Done"]
        );
        let second = &pr.threads[1];
        assert_eq!(
            (second.line, second.side, second.resolved),
            (Some(7), "deletions", false)
        );
    }

    #[test]
    fn maps_merge_checks() {
        let pr = value(PR);
        let status = |checks: Value| merge_status(&pr, &checks, &[]);
        assert_eq!(status(checks(json!([]))), "clean");
        assert_eq!(status(json!({ "values": [] })), "unknown");
        assert_eq!(
            status(checks(
                json!([{ "type": "custom_pre_merge_check", "status": "FAILED", "required": false, "blocking": false }])
            )),
            "unstable"
        );
        // Failed while enforced but not blocking: this account could get past it.
        assert_eq!(
            status(checks(
                json!([{ "type": "standard_merge_check", "status": "FAILED", "required": true, "blocking": false }])
            )),
            "blocked"
        );
        assert_eq!(
            status(checks(
                json!([{ "type": "standard_merge_check", "status": "PENDING", "required": true, "blocking": false }])
            )),
            "unknown"
        );
        let conflict = json!({ "values": [{ "type": "git_mergeability_check", "status": "FAILED", "required": true, "blocking": true, "reason": "conflicts" }] });
        assert_eq!(status(conflict.clone()), "dirty");
        assert_eq!(mergeable(&pr, &conflict).as_deref(), Some("conflicting"));
        let mut draft = pr.clone();
        draft["draft"] = json!(true);
        assert_eq!(merge_status(&draft, &checks(json!([])), &[]), "draft");
        let build = Check {
            has_log: false,
            name: "b".into(),
            workflow: None,
            status: "failed",
            url: None,
            started_at: None,
            completed_at: None,
            is_required: false,
        };
        assert_eq!(merge_status(&pr, &checks(json!([])), &[build]), "unstable");
    }

    #[test]
    fn reads_the_inbox() {
        let pr = value(PR);
        let mut merged = pr.clone();
        merged["id"] = json!(9);
        merged["links"]["html"]["href"] =
            json!("https://bitbucket.org/atlassian/aui/pull-requests/9");
        merged["state"] = json!("MERGED");
        let mut fork = pr.clone();
        fork["id"] = json!(8);
        fork["links"]["html"]["href"] =
            json!("https://bitbucket.org/atlassian/aui/pull-requests/8");
        fork["source"]["repository"]["full_name"] = json!("someone/aui");
        let mut hostile = pr.clone();
        hostile["links"]["html"]["href"] = json!("https://evil.example/x");
        let inbox = parse_inbox(
            "rigo".into(),
            Some("n".into()),
            &[pr.clone(), hostile],
            &[pr, fork],
            &[merged],
        );
        assert_eq!(inbox.login, "rigo");
        assert_eq!(inbox.notice.as_deref(), Some("n"));
        assert_eq!(inbox.review.len(), 1);
        assert_eq!(inbox.mine.len(), 1);
        assert!(inbox.mine[0].is_fork);
        assert_eq!(inbox.mine[0].changed_files, None);
        assert_eq!(inbox.closed[0].state, "merged");
        assert_eq!(inbox.closed[0].merged_at, inbox.closed[0].closed_at);
        assert!(inbox.assigned.is_empty() && inbox.watching.is_empty());
    }

    #[test]
    fn looks_in_the_repositories_updated_last() {
        let mut left_out = false;
        let repositories: Vec<Value> = (0..25)
            .map(|n| json!({ "full_name": format!("ws/r{n:02}"), "updated_on": format!("2026-12-{:02}", n + 1) }))
            .chain([json!({ "full_name": "ws/-bad", "updated_on": "2027" })])
            .collect();
        let latest = latest_repositories(repositories, &mut left_out);
        assert_eq!(latest.len(), MAX_REPOSITORIES);
        assert_eq!(latest[0], "ws/r24");
        assert!(left_out);
    }

    #[test]
    fn joins_every_flag_to_its_value() {
        let request = Request::get("/repositories/ws/app/pullrequests".into())
            .param("q", "reviewers.uuid=\"{0}\"")
            .param("state", "OPEN");
        assert_eq!(
            request.args("cloud"),
            [
                "api",
                "/repositories/ws/app/pullrequests",
                "--context=cloud",
                "--method=GET",
                "--param=q=reviewers.uuid=\"{0}\"",
                "--param=state=OPEN"
            ]
        );
        let write = Request::send(
            "POST",
            "/x".into(),
            Some(json!({ "content": { "raw": "-x @file" } })),
        );
        assert_eq!(
            write.args("c").last().unwrap(),
            r#"--input={"content":{"raw":"-x @file"}}"#
        );
    }

    fn calls(
        change: Value,
        pr: &Value,
        checks: &Value,
    ) -> Result<Vec<(String, String, String)>, String> {
        let change: Change = serde_json::from_value(change).unwrap();
        Ok(
            writes("/repositories/ws/app/pullrequests/3", &change, pr, checks)?
                .into_iter()
                .map(|r| {
                    (
                        r.method.to_owned(),
                        r.path,
                        r.body.map(|b| b.to_string()).unwrap_or_default(),
                    )
                })
                .collect(),
        )
    }

    #[test]
    fn keeps_what_a_put_doesnt_change() {
        let pr = value(PR);
        let none = Value::Null;
        let reviewers = r#"[{"uuid":"{28343fd8-be3b-4f44-9fcb-690c9f30b77b}"},{"uuid":"{11111111-2222-3333-4444-555555555555}"}]"#;
        let body = calls(
            json!({ "kind": "body", "body": "New", "expected": text(&pr["description"]) }),
            &pr,
            &none,
        )
        .unwrap();
        assert_eq!(body[0].0, "PUT");
        assert_eq!(
            body[0].2,
            format!(
                r#"{{"close_source_branch":true,"description":"New","draft":false,"reviewers":{reviewers},"title":"[Renovate] Update dependency pre-commit to v2 [NO-CODEOWNERS] (master)"}}"#
            )
        );
        assert!(
            calls(
                json!({ "kind": "body", "body": "x", "expected": "old" }),
                &pr,
                &none
            )
            .unwrap_err()
            .contains("changed on Bitbucket")
        );
        let removed = calls(
            json!({ "kind": "reviewer", "login": ANA, "add": false }),
            &pr,
            &none,
        )
        .unwrap();
        assert!(
            removed[0]
                .2
                .contains(r#""reviewers":[{"uuid":"{28343fd8-be3b-4f44-9fcb-690c9f30b77b}"}]"#)
        );
        let added = calls(json!({ "kind": "reviewer", "login": "{99999999-2222-3333-4444-555555555555}", "add": true }), &pr, &none).unwrap();
        assert!(added[0].2.contains("99999999"));
        assert!(
            calls(
                json!({ "kind": "reviewer", "login": "ana", "add": true }),
                &pr,
                &none
            )
            .is_err()
        );
        let draft = calls(json!({ "kind": "draft", "on": true }), &pr, &none).unwrap();
        assert!(draft[0].2.contains(r#""draft":true"#) && draft[0].2.contains(r#""description""#));
        assert!(
            calls(json!({ "kind": "draft", "on": false }), &pr, &none)
                .unwrap()
                .is_empty()
        );
        assert_eq!(
            calls(json!({ "kind": "close", "on": true }), &pr, &none).unwrap()[0].1,
            "/repositories/ws/app/pullrequests/3/decline"
        );
        for unsupported in [
            json!({ "kind": "close", "on": false }),
            json!({ "kind": "label", "name": "x", "add": true }),
            json!({ "kind": "assignee", "login": ANA, "add": true }),
            json!({ "kind": "askCubic" }),
        ] {
            assert!(calls(unsupported, &Value::Null, &none).is_err());
        }
        let mut merged = pr.clone();
        merged["state"] = json!("MERGED");
        assert!(
            calls(json!({ "kind": "draft", "on": true }), &merged, &none)
                .unwrap_err()
                .contains("open")
        );
    }

    #[test]
    fn reviews_only_the_commit_that_was_seen() {
        let pr = value(PR);
        let review = |verdict: &str, body: &str, commit: &str| {
            calls(
                json!({ "kind": "review", "verdict": verdict, "body": body, "commit": commit }),
                &pr,
                &Value::Null,
            )
        };
        let approve = review("approve", " ok ", HEAD).unwrap();
        assert_eq!(approve[0].1, "/repositories/ws/app/pullrequests/3/approve");
        assert_eq!(approve[1].2, r#"{"content":{"raw":"ok"}}"#);
        assert_eq!(
            review("requestChanges", "", HEAD).unwrap()[0].1,
            "/repositories/ws/app/pullrequests/3/request-changes"
        );
        assert_eq!(review("comment", "Hm", HEAD).unwrap().len(), 1);
        assert!(
            review("approve", "", "0123456789abcdef")
                .unwrap_err()
                .contains("pushed since")
        );
        assert!(review("comment", "  ", HEAD).is_err());
        assert!(review("approve", "", "HEAD").is_err());
    }

    #[test]
    fn merges_only_a_clean_head_that_was_seen() {
        let pr = value(PR);
        let merge = |method: &str, commit: &str, checks: &Value| {
            calls(
                json!({ "kind": "merge", "method": method, "commit": commit, "bypass": true }),
                &pr,
                checks,
            )
        };
        let clean = checks(json!([]));
        assert_eq!(
            merge("squash", HEAD, &clean).unwrap(),
            [(
                "POST".into(),
                "/repositories/ws/app/pullrequests/3/merge".into(),
                r#"{"merge_strategy":"squash"}"#.into()
            )]
        );
        assert_eq!(
            merge("rebase", HEAD, &clean).unwrap()[0].2,
            r#"{"merge_strategy":"rebase_fast_forward"}"#
        );
        assert!(
            merge("merge", "0123456789abcdef", &clean)
                .unwrap_err()
                .contains("pushed since")
        );
        // `bypass` never gets past a check.
        let enforced = checks(
            json!([{ "type": "standard_merge_check", "status": "FAILED", "required": true, "blocking": false }]),
        );
        assert!(
            merge("merge", HEAD, &enforced)
                .unwrap_err()
                .contains("merge checks")
        );
        let queue = checks(
            json!([{ "type": "merge_queue_check", "status": "PASSED", "required": true, "blocking": false }]),
        );
        assert!(
            merge("merge", HEAD, &queue)
                .unwrap_err()
                .contains("merge queue")
        );
        let pending = json!({ "values": [{ "type": "git_mergeability_check", "status": "UNKNOWN", "required": true, "blocking": false }] });
        assert!(
            merge("merge", HEAD, &pending)
                .unwrap_err()
                .contains("still checking")
        );
        assert!(merge("merge", HEAD, &json!({ "values": [] })).is_err());
        let mut narrow = pr.clone();
        narrow["destination"]["branch"]["merge_strategies"] = json!(["merge_commit"]);
        let change: Change = serde_json::from_value(
            json!({ "kind": "merge", "method": "squash", "commit": HEAD, "bypass": false }),
        )
        .unwrap();
        assert!(
            writes("/p", &change, &narrow, &clean)
                .unwrap_err()
                .contains("doesn't allow")
        );
    }

    #[test]
    fn drops_lines_that_arent_a_patch() {
        let diff = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/yarn.lock b/yarn.lock\nFile excluded by pattern \"yarn.lock\"\n";
        assert_eq!(
            without_excluded(diff),
            "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-x\n+y\ndiff --git a/yarn.lock b/yarn.lock\n"
        );
    }

    #[test]
    #[ignore = "asks Bitbucket with the context bkt has here, and only reads"]
    fn live_bitbucket() {
        let url = std::env::var("RCODE_BITBUCKET_URL")
            .unwrap_or("https://bitbucket.org/atlassian/aui/pull-requests/5697".into());
        let Ok(Link::Bitbucket(link)) = Link::parse(&url) else {
            panic!("RCODE_BITBUCKET_URL isn't a Bitbucket link");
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
        let inbox = inbox(HOSTNAME).unwrap();
        println!(
            "{}: {} to review, {} mine, {} closed, {:?}",
            inbox.login,
            inbox.review.len(),
            inbox.mine.len(),
            inbox.closed.len(),
            inbox.notice
        );
    }

    #[test]
    #[ignore = "reads Bitbucket payloads saved in RCODE_BITBUCKET_FIXTURES"]
    fn live_bitbucket_payloads() {
        let root = std::path::PathBuf::from(std::env::var("RCODE_BITBUCKET_FIXTURES").unwrap());
        let read = |name: &str| -> Value {
            std::fs::read_to_string(root.join(name))
                .ok()
                .and_then(|text| serde_json::from_str(&text).ok())
                .unwrap_or_default()
        };
        let parts = Parts {
            pr: read("pr.json"),
            repository: read("repository.json"),
            me: Value::Null,
            comments: read("comments.json"),
            commits: read("commits.json"),
            diffstat: read("diffstat.json"),
            statuses: read("statuses.json"),
            checks: read("checks.json"),
            permission: Value::Null,
            parents: Value::Null,
        };
        let pr = parse_detail(&parts).unwrap();
        println!(
            "#{} {} merging={} mergeable={:?} decision={:?} +{} -{} files={:?} commits={} checks={:?} reviewers={:?} methods={:?}",
            pr.number,
            pr.state,
            pr.merging.status,
            pr.mergeable,
            pr.review_decision,
            pr.additions.unwrap_or(0),
            pr.deletions.unwrap_or(0),
            pr.files
                .iter()
                .map(|f| (&f.path, f.additions, f.deletions))
                .collect::<Vec<_>>(),
            pr.commits.len(),
            pr.checks
                .iter()
                .map(|c| (&c.name, c.status))
                .collect::<Vec<_>>(),
            pr.reviewers
                .iter()
                .map(|r| (&r.person.login, &r.state))
                .collect::<Vec<_>>(),
            pr.merging.methods,
        );
        let diff = std::fs::read_to_string(root.join("diff.txt")).unwrap_or_default();
        println!(
            "{}",
            without_excluded(&diff)
                .lines()
                .filter(|l| l.starts_with("diff --git") || l.starts_with("File"))
                .collect::<Vec<_>>()
                .join(" | ")
        );
    }

    #[test]
    fn comments_with_and_without_images() {
        // On one that was merged too, so its state isn't asked.
        let change = json!({ "kind": "comment", "body": " Hi " });
        assert_eq!(
            calls(change, &Value::Null, &Value::Null).unwrap(),
            [(
                "POST".into(),
                "/repositories/ws/app/pullrequests/3/comments".into(),
                r#"{"content":{"raw":"Hi"}}"#.into()
            )]
        );
        let link = BitbucketLink {
            workspace: "ws".into(),
            name: "app".into(),
            number: 3,
        };
        let file = NewFile {
            path: "/data/shot #1.png".into(),
            name: "shot #1.png".into(),
            mime: "image/png".into(),
        };
        assert_eq!(
            comment_args(&link, "cloud", "--text", &[file]),
            [
                "pr",
                "comment",
                "3",
                "--context=cloud",
                "--workspace=ws",
                "--repo=app",
                "--text=--text",
                "--attach=/data/shot #1.png"
            ]
        );
        assert!(comment_with_files(&link, " ", &[]).is_err());
    }

    #[test]
    fn comments_on_lines_and_answers() {
        let pr = value(PR);
        let edit = |change: Value| calls(change, &pr, &Value::Null);
        let comment = |end: Value| {
            edit(json!({
                "kind": "lineComment", "commit": HEAD,
                "comment": { "path": "a.rs", "oldPath": "b.rs", "body": " Why? ", "end": end },
            }))
            .unwrap()
        };
        assert_eq!(
            comment(json!({ "kind": "added", "old": 4, "new": 5 }))[0],
            (
                "POST".into(),
                "/repositories/ws/app/pullrequests/3/comments".into(),
                r#"{"content":{"raw":"Why?"},"inline":{"path":"a.rs","to":5}}"#.into()
            )
        );
        assert_eq!(
            comment(json!({ "kind": "removed", "old": 4, "new": 5 }))[0].2,
            r#"{"content":{"raw":"Why?"},"inline":{"from":4,"path":"b.rs"}}"#
        );
        assert_eq!(
            edit(json!({ "kind": "reply", "thread": "12", "body": "Ok" })).unwrap()[0].2,
            r#"{"content":{"raw":"Ok"},"parent":{"id":12}}"#
        );
        let resolve = |on: bool| edit(json!({ "kind": "resolve", "thread": "12", "on": on }));
        assert_eq!(resolve(true).unwrap()[0].0, "POST");
        assert_eq!(resolve(false).unwrap()[0].0, "DELETE");
        assert!(edit(json!({ "kind": "resolve", "thread": "12/x", "on": true })).is_err());
    }
}
