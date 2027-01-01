//! Pull requests on Forgejo/Gitea and Bitbucket Data Center. The two REST
//! surfaces are different, but share exact server matching and CLI transport.
use super::*;
use crate::cli::self_hosted::{self as cli, Kind, Server, name_part, split_url};
use serde_json::json;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Repo {
    pub kind: Kind,
    pub base: String,
    pub owner: String,
    pub name: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Pull {
    pub repo: Repo,
    pub number: u32,
}

impl Repo {
    pub(crate) fn host(&self) -> Host {
        match self.kind {
            Kind::Forge => Host::Forgejo,
            Kind::DataCenter => Host::BitbucketDataCenter,
        }
    }

    pub(crate) fn name(&self) -> String {
        format!("{}/{}", self.owner, self.name)
    }

    fn web_path(&self) -> String {
        match self.kind {
            Kind::Forge => self.name(),
            Kind::DataCenter => match self.owner.strip_prefix('~') {
                Some(user) => format!("users/{user}/repos/{}", self.name),
                None => format!("projects/{}/repos/{}", self.owner, self.name),
            },
        }
    }

    fn api_path(&self) -> String {
        match self.kind {
            Kind::Forge => format!("/api/v1/repos/{}", self.name()),
            Kind::DataCenter => format!("/rest/api/latest/{}", self.web_path()),
        }
    }

    fn pulls(&self) -> String {
        let term = match self.kind {
            Kind::Forge => "pulls",
            Kind::DataCenter => "pull-requests",
        };
        format!("{}/{term}", self.api_path())
    }
}

impl Pull {
    fn path(&self) -> String {
        format!("{}/{}", self.repo.pulls(), self.number)
    }

    pub(crate) fn url(&self) -> String {
        let term = match self.repo.kind {
            Kind::Forge => "pulls",
            Kind::DataCenter => "pull-requests",
        };
        format!(
            "{}/{}/{term}/{}",
            self.repo.base,
            self.repo.web_path(),
            self.number
        )
    }
}

fn servers(kind: Kind) -> Vec<Server> {
    cli::known(kind, &environment::get(false))
}

fn configured<'a>(url: &str, accounts: &'a [Server]) -> Option<(&'a Server, String)> {
    let (authority, path) = split_url(url)?;
    let url = format!("https://{authority}/{path}");
    accounts
        .iter()
        .filter_map(|server| {
            let path = url.strip_prefix(&server.base)?.strip_prefix('/')?;
            Some((server, path.to_owned()))
        })
        .max_by_key(|(server, _)| server.base.len())
}

pub(crate) fn read_link(url: &str) -> Option<Pull> {
    let path = cli::with_lowercase_host(url.split(['?', '#']).next()?)?;
    let (authority, _) = split_url(&path)?;
    if cli::is_public_host(authority) {
        return None;
    }
    let kind = if path.contains("/pulls/") {
        Kind::Forge
    } else if path.contains("/pull-requests/") {
        Kind::DataCenter
    } else {
        return None;
    };
    parse_link(&path, &servers(kind))
}

fn parse_link(url: &str, accounts: &[Server]) -> Option<Pull> {
    let (server, path) = configured(url, accounts)?;
    let parts: Vec<_> = path.split('/').collect();
    let (owner, name, number) = match (server.kind, parts.as_slice()) {
        (Kind::Forge, [owner, name, "pulls", number, ..])
        | (
            Kind::DataCenter,
            [
                "projects",
                owner,
                "repos",
                name,
                "pull-requests",
                number,
                ..,
            ],
        ) => ((*owner).into(), *name, *number),
        (Kind::DataCenter, ["users", user, "repos", name, "pull-requests", number, ..]) => {
            (format!("~{user}"), *name, *number)
        }
        _ => return None,
    };
    Some(Pull {
        repo: Repo {
            kind: server.kind,
            base: server.base.clone(),
            owner,
            name: name.into(),
        },
        number: super::link::parse_number(number)?,
    })
}

pub(crate) fn remote(host: &str, path: &str) -> Option<Repo> {
    if cli::is_public_host(host) {
        return None;
    }
    let url = format!("https://{host}/{path}");
    split_url(&url)?;
    for kind in [Kind::Forge, Kind::DataCenter] {
        let accounts = servers(kind);
        if let Some(repo) = parse_remote(&url, &accounts) {
            return Some(repo);
        }
    }
    None
}

fn parse_remote(url: &str, accounts: &[Server]) -> Option<Repo> {
    // Git's SSH clone URLs on Data Center omit /scm and the HTTP context path.
    // Only use a repository with an exact configured authority.
    let (server, path) = configured(url, accounts)?;
    let parts: Vec<_> = path.split('/').collect();
    let (owner, name) = match (server.kind, parts.as_slice()) {
        (Kind::Forge, [owner, name]) | (Kind::DataCenter, ["scm", owner, name] | [owner, name]) => {
            (*owner, *name)
        }
        _ => return None,
    };
    Some(Repo {
        kind: server.kind,
        base: server.base.clone(),
        owner: owner.into(),
        name: name.into(),
    })
}

/// One answer: its body, and what the CLI printed beside it (gt's status
/// line and headers with `--include`).
pub(crate) struct Answer {
    body: String,
    head: String,
}

type Transport =
    Box<dyn Fn(&str, &str, Option<&Value>, bool) -> Result<Answer, String> + Send + Sync>;

/// Asks one server through its CLI, or, in tests, through fake answers.
struct Api {
    server: Server,
    transport: Transport,
}

/// Rows read by `list`, and whether they are all there are.
struct Listed {
    rows: Vec<Value>,
    complete: bool,
}

impl Api {
    fn new(kind: Kind, base: &str) -> Result<Self, String> {
        let env = environment::get(false);
        let (server, executable) = cli::selected(kind, base, &env)?;
        let asks = server.clone();
        let transport: Transport = Box::new(move |method, path, body, patch| {
            ask(&env, &executable, &asks, method, path, body, patch)
        });
        Ok(Self { server, transport })
    }

    fn send(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        patch: bool,
    ) -> Result<String, String> {
        self.answer(method, path, body.as_ref(), patch)
            .map(|answer| answer.body)
    }

    fn answer(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        patch: bool,
    ) -> Result<Answer, String> {
        (self.transport)(method, path, body, patch)
    }

    fn get(&self, path: &str) -> Result<Value, String> {
        self.json("GET", path, None)
    }

    fn json(&self, method: &str, path: &str, body: Option<Value>) -> Result<Value, String> {
        parse_json(&self.send(method, path, body, false)?)
    }

    fn write(&self, method: &str, path: &str, body: Value) -> Result<(), String> {
        self.send(method, path, Some(body), false).map(|_| ())
    }

    /// An endpoint that isn't paged, read once: Gitea ignores `page` and
    /// `limit` on some lists, and would give the same rows on every page.
    fn all(&self, path: &str) -> Result<Vec<Value>, String> {
        match self.get(path)? {
            Value::Null => Ok(Vec::new()),
            Value::Array(rows) => Ok(rows),
            _ => Err("The host didn't return a list.".into()),
        }
    }

    fn list(&self, path: &str, max_pages: usize) -> Result<Vec<Value>, String> {
        self.pages(path, max_pages).map(|listed| listed.rows)
    }

    /// Reads up to `max_pages`. A server can cap its pages below 50, so a
    /// short page isn't taken as the last: Forgejo's lists end on an empty
    /// page, a `Link` header without `next`, or a page with nothing new.
    fn pages(&self, path: &str, max_pages: usize) -> Result<Listed, String> {
        let join = if path.contains('?') { '&' } else { '?' };
        let mut rows = Vec::new();
        let mut seen = std::collections::HashSet::new();
        let mut start = 0;
        for page in 1..=max_pages {
            let index = match self.server.kind {
                Kind::Forge => format!("page={page}"),
                Kind::DataCenter => format!("start={start}"),
            };
            let answer =
                self.answer("GET", &format!("{path}{join}limit=50&{index}"), None, false)?;
            let value = parse_json(&answer.body)?;
            match self.server.kind {
                Kind::Forge => {
                    let found = match value {
                        Value::Null => Vec::new(),
                        Value::Array(found) => found,
                        _ => return Err("The host didn't return a list.".into()),
                    };
                    let before = rows.len();
                    for row in found {
                        if seen.insert(row_key(&row)) {
                            rows.push(row);
                        }
                    }
                    if rows.len() == before || !has_next(&answer.head) {
                        return Ok(Listed {
                            rows,
                            complete: true,
                        });
                    }
                }
                Kind::DataCenter => {
                    let found = value["values"]
                        .as_array()
                        .ok_or("The host didn't return a list.")?;
                    rows.extend(found.iter().cloned());
                    let next = value["nextPageStart"].as_u64().filter(|next| *next > start);
                    match next {
                        Some(next) if value["isLastPage"] != true => start = next,
                        _ => {
                            return Ok(Listed {
                                rows,
                                complete: true,
                            });
                        }
                    }
                }
            }
        }
        Ok(Listed {
            rows,
            complete: false,
        })
    }
}

fn parse_json(body: &str) -> Result<Value, String> {
    if body.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(body).map_err(|_| "The host returned an unreadable response.".into())
}

/// What tells one row of a list from another, to notice a page repeated.
fn row_key(row: &Value) -> String {
    for key in ["id", "sha", "filename", "number"] {
        if !row[key].is_null() {
            return format!("{key}:{}", row[key]);
        }
    }
    row.to_string()
}

/// Whether gt's printed headers point at a further page. Without a `Link`
/// header at all, only an empty or repeated page ends the list.
fn has_next(head: &str) -> bool {
    let link = head.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.trim().eq_ignore_ascii_case("link").then_some(value)
    });
    link.is_none_or(|value| {
        value
            .split(',')
            .any(|part| part.contains("rel=\"next\"") || part.contains("rel=next"))
    })
}

/// The HTTP status gt (`HTTP/1.1 404 Not Found`) or bkt (`404 Not Found: …`)
/// printed for a failed request.
fn status_of(kind: Kind, printed: &str) -> Option<u16> {
    static GT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^HTTP/\S+ (\d{3})").unwrap());
    static BKT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?m)(?:^|: )([1-5]\d\d) [A-Z][A-Za-z -]*(?::|$)").unwrap());
    let found = match kind {
        Kind::Forge => GT.captures(printed),
        Kind::DataCenter => BKT.captures(printed),
    };
    found?.get(1)?.as_str().parse().ok()
}

/// Says why a request failed in rcode's words, never the CLI's output.
fn failure(kind: Kind, method: &str, printed: &str) -> String {
    match status_of(kind, printed) {
        Some(404) => "The host couldn't find that item.".into(),
        Some(409) => "The pull request changed. Refresh before trying again.".into(),
        Some(401) => {
            "The host refused the sign-in. Check its account in Settings → Accounts.".into()
        }
        Some(429) => "The host is limiting requests. Try again in a moment.".into(),
        _ if method == "GET" => {
            "Couldn't read from the host. Check its account in Settings → Accounts.".into()
        }
        _ => "The host refused the change. Refresh and check your permissions.".into(),
    }
}

fn ask(
    env: &crate::cli::environment::Environment,
    executable: &std::path::Path,
    server: &Server,
    method: &str,
    path: &str,
    body: Option<&Value>,
    patch: bool,
) -> Result<Answer, String> {
    let mut command = env.command(executable);
    command
        .current_dir(env.home())
        .env("NO_PROMPT", "1")
        .env("NO_COLOR", "1");
    let input = body.map(Value::to_string);
    match server.kind {
        Kind::Forge => {
            // gt takes the whole address of the instance's API.
            command.args(["api", "--include", "--host", &server.base]);
            if let Some(user) = &server.login {
                command.args(["--user", user]);
            }
            command.args(["--method", method]);
            if input.is_some() {
                command.args(["--input", "-"]);
            }
            command.arg(format!("{}{path}", server.base));
        }
        Kind::DataCenter => {
            // bkt resolves a REST path against the context's server, and
            // refuses anything else.
            let context = server.context.as_deref().ok_or(
                "Create a Data Center context with bkt context create, then refresh Accounts.",
            )?;
            command.args([
                "api",
                path,
                &format!("--context={context}"),
                "--method",
                method,
            ]);
            if let Some(input) = &input {
                command.arg(format!("--input={input}"));
            }
            if patch {
                command.args(["--header", "Accept: text/plain"]);
            }
        }
    }
    let input = input.as_deref().filter(|_| server.kind == Kind::Forge);
    let output = feed(command, input).ok_or("The host's CLI couldn't start.")?;
    let head = String::from_utf8_lossy(&output.stderr).into_owned();
    if output.success() {
        return Ok(Answer {
            body: output.text(),
            head,
        });
    }
    if output.status.is_none() {
        return Err(if method == "GET" {
            "The host took too long to answer.".into()
        } else {
            "The host took too long to answer. Refresh before trying again.".into()
        });
    }
    Err(failure(server.kind, method, &head))
}

fn date(at: &Value) -> String {
    at.as_str()
        .map(str::to_owned)
        .or_else(|| chrono::DateTime::from_timestamp_millis(at.as_i64()?).map(|at| at.to_rfc3339()))
        .unwrap_or_default()
}

fn person(user: &Value) -> Option<Person> {
    let login = user["login"].as_str().or(user["name"].as_str())?.to_owned();
    Some(Person {
        login,
        id: optional(&user["slug"]),
        avatar_url: optional(&user["avatar_url"]),
        is_bot: false,
    })
}

fn ref_name(reference: &Value) -> String {
    reference["ref"]
        .as_str()
        .or(reference["displayId"].as_str())
        .or_else(|| {
            reference["id"]
                .as_str()
                .and_then(|id| id.strip_prefix("refs/heads/"))
        })
        .unwrap_or_default()
        .to_owned()
}

fn is_fork(repo: &Repo, pr: &Value) -> bool {
    match repo.kind {
        Kind::Forge => pr["head"]["repo"]["full_name"]
            .as_str()
            .is_some_and(|name| !name.eq_ignore_ascii_case(&repo.name())),
        Kind::DataCenter => {
            let from = &pr["fromRef"]["repository"]["id"];
            let to = &pr["toRef"]["repository"]["id"];
            from.is_number() && to.is_number() && from != to
        }
    }
}

fn summary(repo: &Repo, pr: &Value) -> Option<PullRequestSummary> {
    let dc = repo.kind == Kind::DataCenter;
    let number = u32::try_from(pr[if dc { "id" } else { "number" }].as_u64()?).ok()?;
    let title = pr["title"].as_str()?;
    let state = match pr["state"].as_str()? {
        "MERGED" => "merged",
        "closed" if pr["merged"] == true => "merged",
        "DECLINED" | "SUPERSEDED" | "closed" => "closed",
        "OPEN" | "open"
            if pr["draft"] == true || (!dc && pr["draft"].is_null() && draft_title(title)) =>
        {
            "draft"
        }
        "OPEN" | "open" => "open",
        _ => return None,
    };
    let updated = date(&pr[if dc { "updatedDate" } else { "updated_at" }]);
    let closed = date(&pr[if dc { "closedDate" } else { "closed_at" }]);
    let merged = if dc {
        closed.clone()
    } else {
        date(&pr["merged_at"])
    };
    let head = &pr[if dc { "fromRef" } else { "head" }];
    let base = &pr[if dc { "toRef" } else { "base" }];
    Some(PullRequestSummary {
        host: repo.host(),
        number: number.into(),
        title: title.into(),
        url: Pull {
            repo: repo.clone(),
            number,
        }
        .url(),
        state,
        repository: repo.name(),
        author: person(if dc {
            &pr["author"]["user"]
        } else {
            &pr["user"]
        }),
        body: text(&pr[if dc { "description" } else { "body" }]),
        created_at: date(&pr[if dc { "createdDate" } else { "created_at" }]),
        updated_at: updated.clone(),
        merged_at: (state == "merged").then(|| {
            if merged.is_empty() {
                updated.clone()
            } else {
                merged
            }
        }),
        closed_at: (state == "closed").then_some(if closed.is_empty() { updated } else { closed }),
        additions: pr["additions"].as_i64(),
        deletions: pr["deletions"].as_i64(),
        changed_files: pr["changed_files"].as_i64(),
        base_ref: ref_name(base),
        head_ref: ref_name(head),
        head_sha: text(&head[if dc { "latestCommit" } else { "sha" }]),
        is_fork: is_fork(repo, pr),
        review_decision: None,
        mergeable: pr["mergeable"]
            .as_bool()
            .map(|value| if value { "mergeable" } else { "unknown" }.to_owned()),
        checks: None,
    })
}

/// Forgejo and Gitea cut a title past 255 bytes.
const TITLE_MAX_BYTES: usize = 255;

/// The title with Forgejo's draft prefix, refused when it would be cut.
fn with_wip(title: &str) -> Result<String, String> {
    if draft_title(title) {
        return Ok(title.to_owned());
    }
    let marked = format!("WIP: {}", title.trim_start());
    if marked.len() > TITLE_MAX_BYTES {
        return Err("The title is too long for its draft prefix. Shorten it first.".into());
    }
    Ok(marked)
}

/// Data Center has drafts from version 8.18 on. A version that can't be read
/// is treated as one without them.
fn dc_has_drafts(api: &Api) -> Result<(), String> {
    let version = api
        .get("/rest/api/latest/application-properties")
        .ok()
        .and_then(|answer| optional(&answer["version"]));
    match version.as_deref() {
        Some(version) if drafts_in(version) => Ok(()),
        Some(_) => Err("This Bitbucket Data Center has no drafts before version 8.18.".into()),
        None => Err(
            "Couldn't read this Bitbucket Data Center's version, and drafts need 8.18 or later."
                .into(),
        ),
    }
}

fn drafts_in(version: &str) -> bool {
    let mut parts = version.split('.').map(|part| part.parse::<u32>().ok());
    match (parts.next().flatten(), parts.next().flatten()) {
        (Some(major), Some(minor)) => (major, minor) >= (8, 18),
        _ => false,
    }
}

fn draft_title(title: &str) -> bool {
    let title = title.to_ascii_lowercase();
    // Gitea's and Forgejo's default WORK_IN_PROGRESS_PREFIXES.
    ["wip:", "[wip]"]
        .iter()
        .any(|prefix| title.starts_with(prefix))
}

fn read(api: &Api, link: &Pull) -> Result<(Value, PullRequestSummary), String> {
    let pr = api.get(&link.path())?;
    let summary = summary(&link.repo, &pr)
        .filter(|summary| summary.number == i64::from(link.number))
        .ok_or("The host returned an unreadable pull request.")?;
    Ok((pr, summary))
}

pub(super) fn preview(link: &Pull) -> Result<PullRequestSummary, String> {
    read(&Api::new(link.repo.kind, &link.repo.base)?, link).map(|(_, summary)| summary)
}

fn viewer(api: &Api) -> Result<Option<String>, String> {
    match api.server.kind {
        Kind::Forge => Ok(optional(&api.get("/api/v1/user")?["login"])),
        Kind::DataCenter => Ok(api.server.login.clone()),
    }
}

fn mine(pr: &PullRequestSummary, login: Option<&str>) -> bool {
    pr.author
        .as_ref()
        .is_some_and(|author| login.is_some_and(|me| author.login.eq_ignore_ascii_case(me)))
}

fn list_pulls(api: &Api, repo: &Repo, pages: usize) -> Result<Vec<Value>, String> {
    let state = if repo.kind == Kind::Forge {
        "all"
    } else {
        "ALL"
    };
    api.list(&format!("{}?state={state}", repo.pulls()), pages)
}

/// Whether a pull request's head is the branch. Forgejo keeps a deleted
/// head's name only in `label`.
fn heads_branch(kind: Kind, row: &Value, branch: &str) -> bool {
    match kind {
        Kind::Forge => row["head"]["ref"] == branch || row["head"]["label"] == branch,
        Kind::DataCenter => {
            row["fromRef"]["displayId"] == branch
                || row["fromRef"]["id"].as_str() == Some(&format!("refs/heads/{branch}"))
        }
    }
}

const NOT_ALL_READ: &str =
    "rcode couldn't look through all of this repository's pull requests. Open it on the host.";

/// Every pull request whose head is the branch, in any state. Data Center
/// filters by branch, as T3 Code asks it. Forgejo and Gitea filter by `head`
/// where the server knows it, and are otherwise read page by page. A search
/// that ends before the last page without an open one is an error, never
/// "none", since a chat could settle over it.
fn branch_pulls(api: &Api, repo: &Repo, branch: &str) -> Result<Vec<Value>, String> {
    let kind = repo.kind;
    let encoded = crate::git_actions::hosts::encode(branch);
    let open = |row: &Value| matches!(row["state"].as_str(), Some("open" | "OPEN"));
    let listed = match kind {
        Kind::DataCenter => api.pages(
            &format!(
                "{}?state=ALL&direction=OUTGOING&at=refs/heads/{encoded}",
                repo.pulls()
            ),
            5,
        )?,
        Kind::Forge => {
            let filtered = api.pages(
                &format!(
                    "{}?state=all&sort=recentupdate&head={encoded}",
                    repo.pulls()
                ),
                5,
            )?;
            if filtered
                .rows
                .iter()
                .all(|row| heads_branch(kind, row, branch))
            {
                filtered
            } else {
                api.pages(&format!("{}?state=all&sort=recentupdate", repo.pulls()), 10)?
            }
        }
    };
    let rows: Vec<Value> = listed
        .rows
        .into_iter()
        .filter(|row| heads_branch(kind, row, branch))
        .collect();
    if !listed.complete && !rows.iter().any(open) {
        return Err(NOT_ALL_READ.into());
    }
    Ok(rows)
}

pub(super) fn find(link: &Pull, wanted: &str) -> Result<Option<Found>, String> {
    let api = Api::new(link.repo.kind, &link.repo.base)?;
    let (_, summary) = read(&api, link)?;
    Ok(Some(Found {
        wanted: wanted.into(),
        is_mine: mine(&summary, viewer(&api)?.as_deref()),
        summary,
    }))
}

pub(super) fn find_in(repo: &Repo, wanted: &[String]) -> Result<Vec<Found>, String> {
    let api = Api::new(repo.kind, &repo.base)?;
    let login = viewer(&api)?;
    let mut found = Vec::new();
    for wanted in wanted {
        if let Some(number) = wanted_number(wanted) {
            let link = Pull {
                repo: repo.clone(),
                number,
            };
            match read(&api, &link) {
                Ok((_, summary)) => found.push(Found {
                    wanted: wanted.clone(),
                    is_mine: mine(&summary, login.as_deref()),
                    summary,
                }),
                Err(error) if error == "The host couldn't find that item." => {}
                Err(error) => return Err(error),
            }
        } else {
            let candidates = branch_pulls(&api, repo, wanted)?
                .iter()
                .filter_map(|row| {
                    let summary = summary(repo, row)?;
                    let is_mine = mine(&summary, login.as_deref());
                    let stranger = summary.is_fork && !is_mine;
                    Some((
                        Found {
                            wanted: wanted.clone(),
                            summary,
                            is_mine,
                        },
                        stranger,
                    ))
                })
                .collect();
            found.extend(pick(candidates));
        }
    }
    Ok(found)
}

fn repo_from_row(kind: Kind, base: &str, row: &Value) -> Option<Repo> {
    let (owner, name) = match kind {
        Kind::Forge => row["full_name"].as_str()?.split_once('/')?,
        Kind::DataCenter => (row["project"]["key"].as_str()?, row["slug"].as_str()?),
    };
    if !name_part(owner) || !name_part(name) {
        return None;
    }
    // A personal project's key is `~USER`, and its pages use the user's slug.
    let owner = if owner.starts_with('~') {
        owner.to_lowercase()
    } else {
        owner.to_owned()
    };
    Some(Repo {
        kind,
        base: base.to_owned(),
        owner,
        name: name.to_owned(),
    })
}

pub(super) fn inbox(kind: Kind, base: &str) -> Result<PullRequestInbox, String> {
    let api = Api::new(kind, base)?;
    let login = viewer(&api)?.unwrap_or_default();
    let mut inbox = PullRequestInbox {
        login,
        notice: None,
        review: Vec::new(),
        mine: Vec::new(),
        assigned: Vec::new(),
        watching: Vec::new(),
        closed: Vec::new(),
    };
    match kind {
        Kind::Forge => forge_inbox(&api, base, &mut inbox)?,
        Kind::DataCenter => dc_inbox(&api, base, &mut inbox)?,
    }
    for list in [
        &mut inbox.review,
        &mut inbox.mine,
        &mut inbox.assigned,
        &mut inbox.closed,
    ] {
        latest_first(list);
    }
    inbox.closed.truncate(50);
    Ok(inbox)
}

/// The searches of the Forgejo and Gitea inbox, in the order a pull request
/// is placed: the first list it fits.
const FORGE_SEARCHES: [(&str, &str); 4] = [
    ("review_requested", "open"),
    ("created", "open"),
    ("assigned", "open"),
    ("created", "closed"),
];

/// How many open pull requests are read whole, for their branches.
const FORGE_INBOX_READS: usize = 30;

/// Forgejo and Gitea search pull requests across repositories by reviewer,
/// author and assignee. A search row has no branches, so the open ones are
/// read whole, up to `FORGE_INBOX_READS`. A server without the search falls
/// back to the first repositories it lists.
fn forge_inbox(api: &Api, base: &str, inbox: &mut PullRequestInbox) -> Result<(), String> {
    let answers = bounded(&FORGE_SEARCHES, 4, |(filter, state)| {
        api.get(&format!(
            "/api/v1/repos/issues/search?type=pulls&state={state}&{filter}=true&limit=50&page=1"
        ))
    });
    let mut lists = Vec::new();
    for answer in answers {
        match answer {
            Some(Ok(Value::Array(rows))) => lists.push(rows),
            Some(Ok(Value::Null)) => lists.push(Vec::new()),
            Some(Err(error)) if error != "The host couldn't find that item." => {
                return Err(error);
            }
            _ => return forge_repo_inbox(api, base, inbox),
        }
    }
    let mut seen = HashSet::new();
    let mut placed = Vec::new();
    for (index, rows) in lists.iter().enumerate() {
        for row in rows {
            let Some(repo) = row["repository"]["full_name"]
                .as_str()
                .and_then(|name| name.split_once('/'))
                .filter(|(owner, name)| name_part(owner) && name_part(name))
                .map(|(owner, name)| Repo {
                    kind: Kind::Forge,
                    base: base.to_owned(),
                    owner: owner.into(),
                    name: name.into(),
                })
            else {
                continue;
            };
            let Some(number) = row["number"].as_u64().and_then(|n| u32::try_from(n).ok()) else {
                continue;
            };
            let link = Pull { repo, number };
            if seen.insert(link.url()) {
                placed.push((index, link, row));
            }
        }
    }
    let open: Vec<_> = placed
        .iter()
        .filter(|(index, ..)| FORGE_SEARCHES[*index].1 == "open")
        .take(FORGE_INBOX_READS)
        .map(|(_, link, _)| link.clone())
        .collect();
    let whole: HashMap<String, PullRequestSummary> = open
        .iter()
        .zip(bounded(&open, 4, |link| read(api, link)))
        .filter_map(|(link, answer)| Some((link.url(), answer?.ok()?.1)))
        .collect();
    let mut whole = whole;
    for (index, link, row) in placed {
        let Some(pr) = whole
            .remove(&link.url())
            .or_else(|| issue_summary(&link.repo, row))
        else {
            continue;
        };
        let list = match (FORGE_SEARCHES[index].0, pr.state) {
            (_, "merged" | "closed") => &mut inbox.closed,
            ("review_requested", _) => &mut inbox.review,
            ("created", _) => &mut inbox.mine,
            _ => &mut inbox.assigned,
        };
        list.push(pr);
    }
    Ok(())
}

/// A search row as a pull request, without its branches.
fn issue_summary(repo: &Repo, row: &Value) -> Option<PullRequestSummary> {
    let pull = &row["pull_request"];
    summary(
        repo,
        &json!({
            "number": row["number"], "title": row["title"], "state": row["state"],
            "merged": pull["merged"], "merged_at": pull["merged_at"], "draft": pull["draft"],
            "user": row["user"], "body": row["body"], "created_at": row["created_at"],
            "updated_at": row["updated_at"], "closed_at": row["closed_at"],
        }),
    )
}

/// For a server without the search: the first 20 repositories it lists, in
/// its own order, since that list can't be sorted.
fn forge_repo_inbox(api: &Api, base: &str, inbox: &mut PullRequestInbox) -> Result<(), String> {
    let repos = api.list("/api/v1/user/repos", 1)?;
    inbox.notice = Some(if repos.len() > 20 {
        "This server can't search pull requests, so only the first 20 of your repositories are read.".into()
    } else {
        "This server can't search pull requests, so only your repositories are read.".into()
    });
    let repos: Vec<_> = repos
        .iter()
        .take(20)
        .filter_map(|row| repo_from_row(Kind::Forge, base, row))
        .collect();
    for (repo, rows) in repos
        .iter()
        .zip(bounded(&repos, 4, |repo| list_pulls(api, repo, 1)))
    {
        let Some(Ok(rows)) = rows else {
            inbox.notice = Some("Some repositories couldn't be read.".into());
            continue;
        };
        for row in rows {
            let Some(pr) = summary(repo, &row) else {
                continue;
            };
            let is_mine = mine(&pr, Some(&inbox.login));
            let wants_review = requested(&row, Kind::Forge)
                .iter()
                .any(|reviewer| reviewer.person.login.eq_ignore_ascii_case(&inbox.login));
            match pr.state {
                "merged" | "closed" if is_mine || wants_review => inbox.closed.push(pr),
                "merged" | "closed" => {}
                _ if is_mine => inbox.mine.push(pr),
                _ if wants_review => inbox.review.push(pr),
                _ => {}
            }
        }
    }
    Ok(())
}

/// Data Center's dashboard lists the account's pull requests on every
/// repository, by role.
fn dc_inbox(api: &Api, base: &str, inbox: &mut PullRequestInbox) -> Result<(), String> {
    let lists = [
        ("REVIEWER", "OPEN"),
        ("AUTHOR", "OPEN"),
        ("AUTHOR", "MERGED"),
        ("AUTHOR", "DECLINED"),
    ];
    let answers = bounded(&lists, 4, |(role, state)| {
        api.list(
            &format!(
                "/rest/api/latest/dashboard/pull-requests?role={role}&state={state}&order=NEWEST"
            ),
            1,
        )
    });
    let mut seen = std::collections::HashSet::new();
    for ((role, _), answer) in lists.iter().zip(answers) {
        let rows = answer.ok_or("The host didn't answer.")??;
        for row in rows {
            let Some(repo) = dc_repo(base, &row["toRef"]["repository"]) else {
                continue;
            };
            let Some(pr) = summary(&repo, &row) else {
                continue;
            };
            if !seen.insert(pr.url.clone()) {
                continue;
            }
            match (pr.state, *role) {
                ("merged" | "closed", _) => inbox.closed.push(pr),
                (_, "REVIEWER") => inbox.review.push(pr),
                _ => inbox.mine.push(pr),
            }
        }
    }
    Ok(())
}

fn dc_repo(base: &str, repository: &Value) -> Option<Repo> {
    repo_from_row(Kind::DataCenter, base, repository)
}

fn requested(row: &Value, kind: Kind) -> Vec<Reviewer> {
    let dc = kind == Kind::DataCenter;
    row[if dc {
        "reviewers"
    } else {
        "requested_reviewers"
    }]
    .as_array()
    .into_iter()
    .flatten()
    .filter_map(|user| {
        let person = person(if dc { &user["user"] } else { user })?;
        let state = match user["status"].as_str() {
            Some("APPROVED") => "approved",
            Some("NEEDS_WORK") => "changes_requested",
            _ => "requested",
        };
        Some(Reviewer {
            person,
            state: state.into(),
            members: Vec::new(),
            more_members: 0,
        })
    })
    .collect()
}

const FORGE_SUPPORTS: Supports = Supports {
    labels: false,
    assignees: false,
    reviewers: false,
    drafts: true,
    reopen: true,
    approve: true,
    request_changes: true,
    comment: true,
    cubic: false,
    line_comments: LineComments::Together,
    line_ranges: false,
    check_logs: false,
    rerun: false,
    auto_merge: false,
    viewed_files: false,
};

const DC_SUPPORTS: Supports = Supports {
    line_comments: LineComments::Apart,
    ..FORGE_SUPPORTS
};

fn diff_text(api: &Api, link: &Pull) -> Result<String, String> {
    let path = match link.repo.kind {
        Kind::Forge => format!("{}.diff", link.path()),
        Kind::DataCenter => format!("{}/diff?contextLines=3", link.path()),
    };
    let patch = api.send("GET", &path, None, link.repo.kind == Kind::DataCenter)?;
    let patch = cut_diff(patch)?;
    if link.repo.kind == Kind::DataCenter {
        Ok(dc_patch(&patch))
    } else {
        Ok(patch)
    }
}

/// Bitbucket's raw patch uses src:// and dst:// instead of Git's prefixes.
/// Count off hunk lines so source code that resembles a header stays intact.
fn dc_patch(patch: &str) -> String {
    static HUNK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@").unwrap());
    let mut old = 0usize;
    let mut new = 0usize;
    let mut output = String::with_capacity(patch.len());
    for line in patch.split_inclusive('\n') {
        if old > 0 || new > 0 {
            if line.starts_with([' ', '-']) {
                old = old.saturating_sub(1);
            }
            if line.starts_with([' ', '+']) {
                new = new.saturating_sub(1);
            }
            output.push_str(line);
        } else if let Some(hunk) = HUNK.captures(line) {
            let count = |index| {
                hunk.get(index)
                    .and_then(|n| n.as_str().parse().ok())
                    .unwrap_or(1)
            };
            old = count(1);
            new = count(2);
            output.push_str(line);
        } else if ["diff --git ", "--- ", "+++ ", "Binary files "]
            .iter()
            .any(|prefix| line.starts_with(prefix))
        {
            output.push_str(&line.replacen("src://", "a/", 1).replacen("dst://", "b/", 1));
        } else {
            output.push_str(line);
        }
    }
    output
}

pub(super) fn diff(link: &Pull) -> Result<String, String> {
    diff_text(&Api::new(link.repo.kind, &link.repo.base)?, link)
}

fn check_rows(api: &Api, repo: &Repo, sha: &str) -> Result<Vec<Check>, String> {
    if !is_commit(sha) {
        return Err("The host didn't say which commit to check.".into());
    }
    let path = match repo.kind {
        Kind::Forge => format!("{}/statuses/{sha}?sort=recentupdate", repo.api_path()),
        Kind::DataCenter => format!("/rest/build-status/latest/commits/{sha}"),
    };
    let mut seen = std::collections::HashSet::new();
    Ok(api
        .list(&path, 3)?
        .iter()
        .filter_map(|row| {
            let name = row["context"]
                .as_str()
                .or(row["name"].as_str())
                .or(row["key"].as_str())?;
            let key = row["key"].as_str().unwrap_or(name);
            if !seen.insert(key.to_owned()) {
                return None;
            }
            let status = match row["state"].as_str()? {
                "success" | "SUCCESSFUL" => "passed",
                "failure" | "error" | "FAILED" | "warning" => "failed",
                "skipped" | "UNKNOWN" => "skipped",
                "STOPPED" => "cancelled",
                _ => "running",
            };
            Some(Check {
                name: name.into(),
                status,
                workflow: None,
                has_log: false,
                is_required: false,
                url: optional(&row["target_url"])
                    .or_else(|| optional(&row["url"]))
                    .filter(|url| url.starts_with("https://")),
                started_at: optional(&row["created_at"]),
                completed_at: (status != "running")
                    .then(|| optional(&row["updated_at"]))
                    .flatten(),
            })
        })
        .collect())
}

pub(crate) fn checks(repo: &Repo, reference: &str) -> Result<(String, Vec<Check>), String> {
    let api = Api::new(repo.kind, &repo.base)?;
    let reference = crate::git_actions::hosts::encode(reference);
    let collection = if repo.kind == Kind::Forge {
        "git/commits"
    } else {
        "commits"
    };
    let commit = api.get(&format!("{}/{collection}/{reference}", repo.api_path()))?;
    let sha = text(
        &commit[if repo.kind == Kind::Forge {
            "sha"
        } else {
            "id"
        }],
    );
    Ok((sha.clone(), check_rows(&api, repo, &sha)?))
}

fn forge_methods(repo: &Value) -> Vec<Method> {
    [
        ("allow_merge_commits", Method::Merge),
        ("allow_squash_merge", Method::Squash),
        ("allow_rebase", Method::Rebase),
    ]
    .into_iter()
    .filter_map(|(key, method)| (repo[key] == true).then_some(method))
    .collect()
}

fn dc_strategies(config: &Value) -> Vec<(Method, &str)> {
    config["mergeConfig"]["strategies"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|strategy| {
            let id = strategy["id"].as_str()?;
            let method = match id {
                "no-ff" => Method::Merge,
                "squash" | "squash-ff-only" => Method::Squash,
                "rebase-no-ff" | "rebase-ff-only" => Method::Rebase,
                _ => return None,
            };
            (strategy["enabled"] == true).then_some((method, id))
        })
        .collect()
}

/// What the Merge popover can say. `unverified` is for what rcode can't read:
/// the server decides when it's asked to merge, and the page doesn't ask
/// again every few seconds, as it does for `unknown`.
#[derive(Debug, PartialEq)]
struct MergeFacts {
    status: &'static str,
    mergeable: Option<String>,
    methods: Vec<Method>,
    required_approvals: i64,
}

fn approvals(reviewers: &[Reviewer]) -> i64 {
    reviewers
        .iter()
        .filter(|reviewer| reviewer.state == "approved")
        .count() as i64
}

/// Whether a check is one a branch rule names. Gitea's contexts are globs:
/// `*` (across `/` too), `?`, `[…]`, `{a,b}` and a backslash before a literal
/// one. One that can't be read only names the check it spells.
fn names_check(pattern: &str, name: &str) -> bool {
    if pattern == name {
        return true;
    }
    let literal = |char: char| regex::escape(&char.to_string());
    let mut expression = String::from("^(?:");
    let mut open = 0;
    let mut chars = pattern.chars();
    while let Some(char) = chars.next() {
        match char {
            '*' => expression.push_str(".*"),
            '?' => expression.push('.'),
            '{' => {
                open += 1;
                expression.push_str("(?:");
            }
            '}' if open > 0 => {
                open -= 1;
                expression.push(')');
            }
            ',' if open > 0 => expression.push('|'),
            '[' => {
                expression.push('[');
                for (at, char) in chars.by_ref().enumerate() {
                    match char {
                        ']' => {
                            expression.push(']');
                            break;
                        }
                        '!' if at == 0 => expression.push('^'),
                        '-' => expression.push('-'),
                        char => expression.push_str(&literal(char)),
                    }
                }
            }
            '\\' => expression.push_str(&literal(chars.next().unwrap_or('\\'))),
            char => expression.push_str(&literal(char)),
        }
    }
    expression.push_str(")$");
    regex::Regex::new(&expression).is_ok_and(|glob| glob.is_match(name))
}

/// Forgejo's and Gitea's branch, which any reader may ask for, says the rules
/// rcode can check: approvals, the checks that must pass, and whether this
/// account may merge. Its `mergeable` is false for conflicts, but also while
/// the server is still checking, so false is never read as a conflict.
fn forge_merge(
    pr: &Value,
    repository: &Value,
    branch: Option<&Value>,
    checks: &mut Vec<Check>,
    reviewers: &[Reviewer],
) -> MergeFacts {
    let methods = forge_methods(repository);
    let clean = pr["mergeable"] == true;
    let mergeable = clean.then(|| "mergeable".to_owned());
    let Some(branch) = branch.filter(|branch| branch.is_object()) else {
        return MergeFacts {
            status: "unverified",
            mergeable,
            methods,
            required_approvals: 0,
        };
    };
    let protected = branch["protected"] == true;
    let required_approvals = if protected {
        branch["required_approvals"].as_i64().unwrap_or(0).max(0)
    } else {
        0
    };
    // Without a list, the rule waits for every check there is. With none at
    // all, some versions merge and others wait, so the server decides.
    let mut waits_for_any = false;
    if protected && branch["enable_status_check"] == true {
        let patterns: Vec<_> = branch["status_check_contexts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        if patterns.is_empty() {
            waits_for_any = checks.is_empty();
            for check in checks.iter_mut() {
                check.is_required = true;
            }
        }
        for pattern in patterns {
            let mut found = false;
            for check in checks.iter_mut() {
                if names_check(pattern, &check.name) {
                    check.is_required = true;
                    found = true;
                }
            }
            // A check the rule waits for that hasn't reported yet.
            if !found {
                checks.push(Check {
                    name: pattern.into(),
                    status: "queued",
                    workflow: None,
                    has_log: false,
                    is_required: true,
                    url: None,
                    started_at: None,
                    completed_at: None,
                });
            }
        }
    }
    let required_done = checks
        .iter()
        .filter(|check| check.is_required)
        .all(|check| matches!(check.status, "passed" | "skipped"));
    let status = if !clean {
        "unverified"
    } else if branch["user_can_merge"] == false
        || !required_done
        || approvals(reviewers) < required_approvals
    {
        "blocked"
    } else if waits_for_any {
        "unverified"
    } else if checks.iter().any(|check| check.status == "failed") {
        "unstable"
    } else {
        "clean"
    };
    MergeFacts {
        status,
        mergeable,
        methods,
        required_approvals,
    }
}

/// Data Center's merge check runs every rule of the repository, so its answer
/// stands for them all. One that couldn't be read decides nothing.
fn dc_merge(check: Option<&Value>, config: &Value, checks: &[Check]) -> MergeFacts {
    let mut methods = Vec::new();
    for (method, _) in dc_strategies(config) {
        if !methods.contains(&method) {
            methods.push(method);
        }
    }
    let (status, mergeable) = match check.map(|check| (&check["conflicted"], &check["canMerge"])) {
        Some((Value::Bool(true), _)) => ("dirty", Some("conflicting")),
        Some((Value::Bool(false), Value::Bool(false))) => ("blocked", Some("mergeable")),
        Some((Value::Bool(false), Value::Bool(true))) => (
            if checks.iter().any(|check| check.status == "failed") {
                "unstable"
            } else {
                "clean"
            },
            Some("mergeable"),
        ),
        _ => ("unverified", None),
    };
    MergeFacts {
        status,
        mergeable: mergeable.map(str::to_owned),
        methods,
        required_approvals: 0,
    }
}

fn comment(row: &Value, dc: bool) -> Option<ThreadComment> {
    Some(ThreadComment {
        id: row["id"].as_u64()?.to_string(),
        person: person(&row[if dc { "author" } else { "user" }]),
        body: text(&row[if dc { "text" } else { "body" }]),
        at: date(&row[if dc { "createdDate" } else { "created_at" }]),
    })
}

/// When a comment was last edited, if it was after it was written.
fn edited(row: &Value, dc: bool) -> Option<String> {
    let (made, changed) = if dc {
        (&row["createdDate"], &row["updatedDate"])
    } else {
        (&row["created_at"], &row["updated_at"])
    };
    let changed = date(changed);
    (!changed.is_empty() && changed != date(made)).then_some(changed)
}

fn event(row: ThreadComment, kind: &'static str, state: Option<String>) -> Event {
    Event {
        id: row.id,
        kind,
        person: row.person,
        body: row.body,
        at: row.at,
        state,
    }
}

/// A pull request's comments, reviews and threads, and when each comment was
/// last edited, which wakes a watching agent.
#[derive(Default)]
struct Conversation {
    timeline: Vec<Event>,
    threads: Vec<Thread>,
    edits: HashMap<String, String>,
}

/// A comment and its replies, oldest first, noting edits on the way.
fn thread_of(row: &Value, depth: usize, edits: &mut HashMap<String, String>) -> Vec<ThreadComment> {
    let Some(found) = comment(row, true) else {
        return Vec::new();
    };
    if let Some(at) = edited(row, true) {
        edits.insert(found.id.clone(), at);
    }
    let mut comments = vec![found];
    if depth < 15 {
        for reply in row["comments"].as_array().into_iter().flatten() {
            comments.extend(thread_of(reply, depth + 1, edits));
        }
    }
    comments
}

fn nested_ids(row: &Value, depth: usize, ids: &mut HashSet<u64>) {
    if depth >= 15 {
        return;
    }
    for reply in row["comments"].as_array().into_iter().flatten() {
        if let Some(id) = reply["id"].as_u64() {
            ids.insert(id);
        }
        nested_ids(reply, depth + 1, ids);
    }
}

/// Data Center's activities, newest first, list a comment again for every
/// edit and reply, and keep deleted ones. Each comment is kept once, as it
/// is now, and a reply only inside its thread. Approvals and "needs work"
/// are reviews, unless the person took them back later, as T3 Code reads them.
fn dc_conversation(rows: &[Value]) -> Conversation {
    let mut found = Conversation::default();
    let mut replies = HashSet::new();
    for row in rows {
        nested_ids(&row["comment"], 0, &mut replies);
    }
    let mut seen = HashSet::new();
    let mut withdrawn = HashSet::new();
    for row in rows {
        let who = row["user"]["name"].as_str().unwrap_or_default().to_owned();
        match row["action"].as_str() {
            Some("UNAPPROVED") => {
                withdrawn.insert(who);
                continue;
            }
            Some(action @ ("APPROVED" | "REVIEWED")) => {
                if withdrawn.contains(&who) {
                    continue;
                }
                let Some(id) = row["id"].as_u64() else {
                    continue;
                };
                let state = if action == "APPROVED" {
                    "approved"
                } else {
                    "changes_requested"
                };
                found.timeline.push(Event {
                    id: format!("activity-{id}"),
                    kind: "review",
                    person: person(&row["user"]),
                    state: Some(state.into()),
                    body: String::new(),
                    at: date(&row["createdDate"]),
                });
                continue;
            }
            _ => {}
        }
        let data = &row["comment"];
        let Some(id) = data["id"].as_u64() else {
            continue;
        };
        // Newest first: a deletion is met before the activities it undoes.
        if !seen.insert(id) || row["commentAction"] == "DELETED" || replies.contains(&id) {
            continue;
        }
        let comments = thread_of(data, 0, &mut found.edits);
        let anchor = if data["anchor"].is_object() {
            &data["anchor"]
        } else {
            &row["commentAnchor"]
        };
        let Some(path) = optional(&anchor["path"]) else {
            found
                .timeline
                .extend(comments.into_iter().map(|row| event(row, "comment", None)));
            continue;
        };
        found.threads.push(Thread {
            id: id.to_string(),
            path,
            line: anchor["line"].as_i64().filter(|line| *line > 0),
            side: if anchor["fileType"] == "FROM" {
                "deletions"
            } else {
                "additions"
            },
            resolved: if data["severity"] == "BLOCKER" {
                data["state"] == "RESOLVED"
            } else {
                data["threadResolved"] == true
            },
            outdated: anchor["orphaned"] == true,
            can_reply: true,
            can_resolve: data["permittedOperations"]["editable"] == true,
            comment_count: comments.len(),
            comments,
        });
    }
    found
}

fn forge_conversation(
    api: &Api,
    link: &Pull,
    reviewers: &mut Vec<Reviewer>,
) -> Result<Conversation, String> {
    let path = link.path();
    let mut found = Conversation::default();
    // Not paged: Gitea answers every page with the whole list.
    let notes = api.all(&format!(
        "{}/issues/{}/comments",
        link.repo.api_path(),
        link.number
    ))?;
    for row in &notes {
        if let Some(note) = comment(row, false) {
            if let Some(at) = edited(row, false) {
                found.edits.insert(note.id.clone(), at);
            }
            found.timeline.push(event(note, "comment", None));
        }
    }
    let reviews = api.list(&format!("{path}/reviews"), 3)?;
    let mut reviewed = HashSet::new();
    for row in reviews.iter().rev() {
        let state = match row["state"].as_str() {
            Some("APPROVED") => "approved",
            Some("REQUEST_CHANGES") => "changes_requested",
            Some("COMMENT") => "commented",
            Some("DISMISSED") => "dismissed",
            _ => continue,
        };
        let Some(id) = row["id"].as_u64() else {
            continue;
        };
        if let Some(person) = person(&row["user"])
            && reviewed.insert(person.login.clone())
            && !reviewers
                .iter()
                .any(|reviewer| reviewer.person.login == person.login)
        {
            reviewers.push(Reviewer {
                person,
                state: state.into(),
                members: Vec::new(),
                more_members: 0,
            });
        }
        if let Some(mut note) = comment(row, false) {
            note.id = format!("review-{id}");
            note.at = date(&row["submitted_at"]);
            found
                .timeline
                .push(event(note, "review", Some(state.into())));
        }
        if row["comments_count"].as_u64().unwrap_or(0) == 0 {
            continue;
        }
        // Not paged either.
        for inline in api.all(&format!("{path}/reviews/{id}/comments"))? {
            let Some(note) = comment(&inline, false) else {
                continue;
            };
            let Some(file) = optional(&inline["path"]) else {
                continue;
            };
            if let Some(at) = edited(&inline, false) {
                found.edits.insert(note.id.clone(), at);
            }
            let position = inline["position"].as_i64().filter(|line| *line > 0);
            let old = inline["original_position"]
                .as_i64()
                .filter(|line| *line > 0);
            found.threads.push(Thread {
                id: note.id.clone(),
                path: file,
                line: position.or(old),
                side: if position.is_some() {
                    "additions"
                } else {
                    "deletions"
                },
                resolved: inline["resolver"].is_object(),
                outdated: false,
                can_reply: false,
                can_resolve: false,
                comment_count: 1,
                comments: vec![note],
            });
        }
    }
    Ok(found)
}

fn read_commit(row: &Value, dc: bool) -> Option<Commit> {
    let signature = if dc {
        &row["author"]
    } else {
        &row["commit"]["author"]
    };
    let author = person(&row["author"]).or_else(|| person(signature))?;
    let data = if dc { row } else { &row["commit"] };
    Some(Commit {
        sha: row[if dc { "id" } else { "sha" }].as_str()?.to_owned(),
        headline: text(&data["message"])
            .lines()
            .next()
            .unwrap_or_default()
            .to_owned(),
        at: if dc {
            date(&row["committerTimestamp"])
        } else {
            date(&data["committer"]["date"])
        },
        author,
    })
}

fn change_kind(value: &str) -> &'static str {
    match value {
        "ADD" | "added" => "added",
        "DELETE" | "removed" => "deleted",
        "MOVE" | "renamed" => "renamed",
        _ => "modified",
    }
}

fn read_file(row: &Value, dc: bool) -> Option<ChangedFile> {
    let path = if dc {
        row["path"]["components"]
            .as_array()?
            .iter()
            .map(Value::as_str)
            .collect::<Option<Vec<_>>>()?
            .join("/")
    } else {
        row["filename"].as_str()?.to_owned()
    };
    Some(ChangedFile {
        path,
        additions: row["additions"].as_i64().unwrap_or_default(),
        deletions: row["deletions"].as_i64().unwrap_or_default(),
        change: change_kind(&text(&row[if dc { "type" } else { "status" }])).into(),
        viewed: None,
    })
}

fn review_decision(reviewers: &[Reviewer]) -> Option<String> {
    ["changes_requested", "requested", "approved"]
        .into_iter()
        .find(|state| reviewers.iter().any(|reviewer| reviewer.state == *state))
        .map(|state| {
            if state == "requested" {
                "review_required"
            } else {
                state
            }
            .into()
        })
}

pub(crate) fn detail(link: &Pull) -> Result<PullRequestDetail, String> {
    detail_with_edits(link).map(|(detail, _)| detail)
}

/// The detail, and when each comment was last edited, for watches.
pub(crate) fn detail_with_edits(
    link: &Pull,
) -> Result<(PullRequestDetail, HashMap<String, String>), String> {
    read_detail(&Api::new(link.repo.kind, &link.repo.base)?, link)
}

fn read_detail(
    api: &Api,
    link: &Pull,
) -> Result<(PullRequestDetail, HashMap<String, String>), String> {
    let (pr, summary) = read(api, link)?;
    let dc = link.repo.kind == Kind::DataCenter;
    let path = link.path();
    let repo = api.get(&link.repo.api_path())?;
    let mine = mine(&summary, viewer(api)?.as_deref());
    let open = matches!(summary.state, "open" | "draft");
    let writable = if dc {
        dc_can_write(api, &link.repo, &repo)
    } else {
        repo["permissions"]["push"] == true
    };
    let editable = repo["archived"] != true && (mine || writable);
    let mut reviewers = requested(&pr, link.repo.kind);
    let mut conversation = if dc {
        dc_conversation(&api.list(&format!("{path}/activities"), 4)?)
    } else {
        forge_conversation(api, link, &mut reviewers)?
    };
    conversation.timeline.sort_by(|a, b| a.at.cmp(&b.at));
    let mut checks = check_rows(api, &link.repo, &summary.head_sha).unwrap_or_default();
    let facts = if !open {
        MergeFacts {
            status: "unknown",
            mergeable: None,
            methods: Vec::new(),
            required_approvals: 0,
        }
    } else if dc {
        let check = api.get(&format!("{path}/merge")).ok();
        let config = api
            .get(&format!("{}/settings/pull-requests", link.repo.api_path()))
            .unwrap_or_default();
        dc_merge(check.as_ref(), &config, &checks)
    } else {
        let branch = api
            .get(&format!(
                "{}/branches/{}",
                link.repo.api_path(),
                crate::git_actions::hosts::encode(&summary.base_ref)
            ))
            .ok();
        forge_merge(&pr, &repo, branch.as_ref(), &mut checks, &reviewers)
    };
    let status = if summary.state == "draft" {
        "draft"
    } else {
        facts.status
    };
    let commits: Vec<_> = api
        .list(&format!("{path}/commits"), 3)?
        .iter()
        .filter_map(|row| read_commit(row, dc))
        .collect();
    let files_path = if dc { "changes" } else { "files" };
    let files: Vec<_> = api
        .list(&format!("{path}/{files_path}"), 5)?
        .iter()
        .filter_map(|row| read_file(row, dc))
        .collect();
    let (additions, deletions) = if dc {
        count_lines(&diff_text(api, link)?)
    } else {
        (
            files.iter().map(|file| file.additions).sum(),
            files.iter().map(|file| file.deletions).sum(),
        )
    };
    let mut supports = if dc { DC_SUPPORTS } else { FORGE_SUPPORTS };
    if dc {
        supports.drafts = pr["draft"].is_boolean();
    }
    let commit_count = commits.len() as i64;
    let detail = PullRequestDetail {
        host: summary.host,
        number: summary.number,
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
        base_ref: summary.base_ref,
        head_ref: summary.head_ref,
        head_sha: summary.head_sha,
        additions: Some(additions),
        deletions: Some(deletions),
        changed_files: files.len() as i64,
        files,
        review_decision: review_decision(&reviewers),
        mergeable: facts.mergeable,
        reviewers,
        commits,
        checks,
        timeline: conversation.timeline,
        threads: conversation.threads,
        labels: Vec::new(),
        assignees: Vec::new(),
        trunk: if dc {
            // Data Center's repository has no default branch of its own.
            api.get(&format!("{}/default-branch", link.repo.api_path()))
                .ok()
                .and_then(|branch| optional(&branch["displayId"]))
        } else {
            optional(&repo["default_branch"])
        },
        stacked_on: None,
        merging: Merging {
            status: status.into(),
            default_method: facts.methods.first().copied(),
            can_merge: open && writable && !facts.methods.is_empty(),
            methods: facts.methods,
            required_approvals: facts.required_approvals,
            can_bypass: false,
            auto_merge: None,
            can_auto_merge: false,
            can_cancel_auto_merge: false,
        },
        supports,
        can_comment: repo["archived"] != true && (pr["is_locked"] != true || writable),
        attaches: if !dc && editable {
            Attaches::Anything
        } else {
            // `bkt` sends files to Bitbucket Cloud only.
            Attaches::Nothing
        },
        can_edit: editable && open,
        can_close: editable && open,
        can_reopen: editable && summary.state == "closed",
        can_manage: false,
        is_mine: mine,
        can_rerun: false,
        commit_count,
    };
    Ok((detail, conversation.edits))
}

/// Data Center's repository doesn't say what the account may do: its
/// permission filter is the only way to ask, as T3 Code does.
fn dc_can_write(api: &Api, repo: &Repo, repository: &Value) -> bool {
    let Some(id) = repository["id"].as_u64() else {
        return false;
    };
    let name = crate::git_actions::hosts::encode(repository["name"].as_str().unwrap_or(&repo.name));
    let project = crate::git_actions::hosts::encode(&repo.owner);
    api.list(
        &format!("/rest/api/latest/repos?name={name}&projectkey={project}&permission=REPO_WRITE"),
        1,
    )
    .is_ok_and(|rows| rows.iter().any(|row| row["id"].as_u64() == Some(id)))
}

fn needs_head(summary: &PullRequestSummary, commit: &str) -> Result<(), String> {
    (is_commit(commit) && summary.head_sha.eq_ignore_ascii_case(commit))
        .then_some(())
        .ok_or_else(|| "New commits arrived. Refresh before trying again.".into())
}

fn numeric_id(id: &str) -> Result<u64, String> {
    id.parse::<u64>()
        .ok()
        .filter(|&id| id > 0)
        .ok_or_else(|| "That isn't a comment ID.".into())
}

pub(super) fn edit(link: &Pull, change: &Change) -> Result<(), String> {
    let api = Api::new(link.repo.kind, &link.repo.base)?;
    let (pr, summary) = read(&api, link)?;
    match link.repo.kind {
        Kind::Forge => edit_forge(&api, link, &summary, change),
        Kind::DataCenter => edit_dc(&api, link, &summary, &pr, change),
    }
}

fn forge_comment(api: &Api, link: &Pull, body: &str) -> Result<(), String> {
    api.write(
        "POST",
        &format!("{}/issues/{}/comments", link.repo.api_path(), link.number),
        json!({"body": reply_text(body)?}),
    )
}

/// Comments with any files the server allows, which `gt` attaches to the pull
/// request first. A comment's own attachments aren't in its text.
pub(super) fn comment_with_files(
    link: &Pull,
    url: &str,
    body: &str,
    files: &[NewFile],
) -> Result<(), String> {
    if link.repo.kind == Kind::DataCenter {
        return Err(CANT_ATTACH.into());
    }
    let api = Api::new(link.repo.kind, &link.repo.base)?;
    // Other tools are called `gt` too, so it's the one this server uses.
    let env = environment::get(false);
    let (server, executable) = cli::selected(link.repo.kind, &link.repo.base, &env)?;
    let links = files::upload_all(url, files, |file| {
        let staged = files::stage(std::slice::from_ref(file))?;
        let mut command = env.command(&executable);
        command
            .current_dir(env.home())
            .env("NO_PROMPT", "1")
            .env("NO_COLOR", "1")
            .args(upload_args(&server, link, &staged.files[0]));
        let output =
            super::feed_for(super::UPLOAD_TIMEOUT, command, None).ok_or("The host's CLI couldn't start.")?;
        if !output.success() {
            return Err(upload_failure(&output.combined(), output.status.is_none()));
        }
        let answer: Value = serde_json::from_str(&output.text()).unwrap_or_default();
        optional(&answer["url"])
            .map(|url| file.markdown(&url))
            .ok_or_else(|| "The host didn't keep the file.".into())
    })?;
    forge_comment(&api, link, &files::append(body, &links))
}

/// Says why in rcode's words, as `failure` does.
fn upload_failure(printed: &str, timed_out: bool) -> String {
    let lower = printed.to_lowercase();
    let is = |sign: &str| lower.contains(sign);
    if timed_out {
        "The host took too long to take the file.".into()
    } else if is("unknown command") || is("unknown flag") {
        "Update gt to attach files.".into()
    } else if is("http 413") || is("too large") {
        "A file is larger than the host takes.".into()
    } else if is("http 422") || is("not allowed") || is("http 415") {
        "The host doesn't take that type of file.".into()
    } else {
        "The host didn't take the file. Check your permissions there.".into()
    }
}

fn upload_args(server: &Server, link: &Pull, file: &NewFile) -> Vec<String> {
    let mut args = vec![
        "pr".to_owned(),
        "attachment".to_owned(),
        "upload".to_owned(),
        link.number.to_string(),
        file.path.display().to_string(),
        format!("--name={}", file.name),
        format!("--host={}", server.base),
        format!("--repo={}", link.repo.name()),
        "--json=url".to_owned(),
        "--no-input".to_owned(),
    ];
    if let Some(user) = &server.login {
        args.push(format!("--user={user}"));
    }
    args
}

fn unsupported() -> String {
    "This host doesn't support that action in rcode.".into()
}

fn edit_forge(
    api: &Api,
    link: &Pull,
    summary: &PullRequestSummary,
    change: &Change,
) -> Result<(), String> {
    let path = link.path();
    match change {
        Change::Body { body, expected } if *expected == summary.body => {
            api.write("PATCH", &path, json!({"body": body}))
        }
        Change::Body { .. } => Err("The description changed. Refresh before editing it.".into()),
        Change::Comment { body } => forge_comment(api, link, body),
        Change::Close { on } => api.write(
            "PATCH",
            &path,
            json!({"state": if *on { "closed" } else { "open" }}),
        ),
        Change::Draft { on } => forge_draft(api, link, summary, *on),
        Change::Merge {
            method,
            commit,
            bypass: false,
        } => {
            needs_head(summary, commit)?;
            if summary.state != "open"
                || !forge_methods(&api.get(&link.repo.api_path())?).contains(method)
            {
                return Err("That merge method isn't available for this pull request.".into());
            }
            let method = match method {
                Method::Merge => "merge",
                Method::Squash => "squash",
                Method::Rebase => "rebase",
            };
            api.write(
                "POST",
                &format!("{path}/merge"),
                json!({"do": method, "head_commit_id": commit}),
            )
        }
        Change::Review {
            verdict,
            body,
            commit,
            comments,
        } => {
            needs_head(summary, commit)?;
            let event = match verdict {
                Verdict::Approve => "APPROVED",
                Verdict::RequestChanges => "REQUEST_CHANGES",
                Verdict::Comment => "COMMENT",
            };
            if *verdict == Verdict::Comment && comments.is_empty() {
                return forge_comment(api, link, body);
            }
            let comments: Vec<_> = comments.iter().map(|comment| {
                let body = comment.checked()?;
                let old = comment.end.is_removed();
                Ok(json!({
                    "path": if old { comment.old_path.as_deref().unwrap_or(&comment.path) } else { &comment.path },
                    "body": body,
                    "old_position": if old { comment.end.old } else { 0 },
                    "new_position": if old { 0 } else { comment.end.new }
                }))
            }).collect::<Result<_, String>>()?;
            api.write(
                "POST",
                &format!("{path}/reviews"),
                json!({
                    "event": event, "body": body, "commit_id": commit, "comments": comments,
                }),
            )
        }
        _ => Err(unsupported()),
    }
}

/// The title without Forgejo's draft prefixes.
fn without_wip(title: &str) -> &str {
    let mut title = title.trim_start();
    while draft_title(title) {
        let cut = if title.starts_with('[') {
            title.find(']').map_or(title.len(), |at| at + 1)
        } else {
            title.find(':').map_or(title.len(), |at| at + 1)
        };
        title = title[cut..].trim_start();
    }
    title
}

/// Forgejo marks a draft by its title. A server whose prefixes differ gets
/// its title back, or is told what was left, as T3 Code does.
fn forge_draft(
    api: &Api,
    link: &Pull,
    summary: &PullRequestSummary,
    on: bool,
) -> Result<(), String> {
    if (summary.state == "draft") == on {
        return Ok(());
    }
    let path = link.path();
    let title = if on {
        if draft_title(&summary.title) {
            return Err("This server doesn't treat the WIP: prefix as a draft.".into());
        }
        with_wip(&summary.title)?
    } else {
        if !draft_title(&summary.title) {
            return Err("This server marks the draft with a prefix rcode doesn't know. Edit the title on the host.".into());
        }
        without_wip(&summary.title).to_owned()
    };
    api.write("PATCH", &path, json!({"title": title}))?;
    let (_, updated) = read(api, link).map_err(|error| {
        format!("The title is now \"{title}\", but rcode couldn't check the draft after. {error}")
    })?;
    if (updated.state == "draft") == on {
        return Ok(());
    }
    if api
        .write("PATCH", &path, json!({"title": summary.title}))
        .is_ok()
    {
        return Err(if on {
            "This server doesn't treat the WIP: prefix as a draft, so the title is as it was."
                .into()
        } else {
            "This server still marks it as a draft, so the title is as it was.".into()
        });
    }
    Err(format!(
        "The draft didn't change, and the title is now \"{}\". Edit it on the host.",
        updated.title
    ))
}

/// A Data Center user's slug isn't always their name: it's looked up by the
/// name bkt signed in with, which must match exactly.
fn dc_slug(api: &Api) -> Result<String, String> {
    let login = viewer(api)?.ok_or("Sign in to Bitbucket Data Center as a user to review.")?;
    let users = api.list(
        &format!(
            "/rest/api/latest/users?filter={}",
            crate::git_actions::hosts::encode(&login)
        ),
        2,
    )?;
    users
        .iter()
        .find(|user| user["name"].as_str() == Some(login.as_str()))
        .and_then(|user| user["slug"].as_str())
        .filter(|slug| !slug.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "Bitbucket didn't return your user.".into())
}

fn dc_version(pr: &Value) -> Result<u64, String> {
    pr["version"]
        .as_u64()
        .ok_or_else(|| "The host didn't return the pull request version.".into())
}

fn dc_update(api: &Api, path: &str, pr: &Value, mut fields: Value) -> Result<(), String> {
    fields["version"] = json!(dc_version(pr)?);
    fields["reviewers"] = json!(
        pr["reviewers"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|reviewer| {
                Some(json!({"user": {"name": reviewer["user"]["name"].as_str()?}}))
            })
            .collect::<Vec<_>>()
    );
    api.write("PUT", path, fields)
}

fn edit_dc(
    api: &Api,
    link: &Pull,
    summary: &PullRequestSummary,
    pr: &Value,
    change: &Change,
) -> Result<(), String> {
    let path = link.path();
    let comments_path = format!("{path}/comments");
    match change {
        Change::Body { body, expected } if *expected == summary.body => {
            dc_update(api, &path, pr, json!({"description": body}))
        }
        Change::Body { .. } => Err("The description changed. Refresh before editing it.".into()),
        Change::Draft { on } if pr["draft"].is_boolean() => {
            dc_update(api, &path, pr, json!({"draft": on}))
        }
        Change::Close { on } => {
            let verb = if *on { "decline" } else { "reopen" };
            api.write(
                "POST",
                &format!("{path}/{verb}"),
                json!({"version": dc_version(pr)?}),
            )
        }
        Change::Merge {
            method,
            commit,
            bypass: false,
        } => {
            needs_head(summary, commit)?;
            if summary.state != "open" {
                return Err("Only an open pull request can be merged.".into());
            }
            let config = api.get(&format!("{}/settings/pull-requests", link.repo.api_path()))?;
            let strategies = dc_strategies(&config);
            let default = config["mergeConfig"]["defaultStrategy"]["id"].as_str();
            let strategy = strategies
                .iter()
                .filter(|(found, _)| found == method)
                .max_by_key(|(_, id)| Some(*id) == default)
                .map(|(_, id)| *id)
                .ok_or("That merge method isn't available for this repository.")?;
            // Bitbucket requires the version read with this exact head.
            api.write(
                "POST",
                &format!("{path}/merge"),
                json!({"version": dc_version(pr)?, "strategyId": strategy}),
            )
        }
        Change::Review {
            verdict,
            body,
            commit,
            comments,
        } => {
            needs_head(summary, commit)?;
            if !comments.is_empty() {
                return Err(COMMENTS_GO_APART.into());
            }
            if *verdict == Verdict::Comment {
                return api.write("POST", &comments_path, json!({"text": reply_text(body)?}));
            }
            let slug = dc_slug(api)?;
            let status = if *verdict == Verdict::Approve {
                "APPROVED"
            } else {
                "NEEDS_WORK"
            };
            // The verdict goes first: sending it again changes nothing, while
            // a comment sent again would be there twice.
            api.write(
                "PUT",
                &format!(
                    "{path}/participants/{}",
                    crate::git_actions::hosts::encode(&slug)
                ),
                json!({"status": status, "lastReviewedCommit": commit}),
            )?;
            if body.trim().is_empty() {
                return Ok(());
            }
            api.write("POST", &comments_path, json!({"text": body}))
                .map_err(|error| format!("Your review was sent without its comment. {error}"))
        }
        Change::LineComment { comment, commit } => {
            needs_head(summary, commit)?;
            let body = comment.checked()?;
            let (side, kind) = match comment.end.kind {
                LineKind::Removed => ("FROM", "REMOVED"),
                LineKind::Added => ("TO", "ADDED"),
                LineKind::Context => ("TO", "CONTEXT"),
            };
            api.write("POST", &comments_path, json!({
                "text": body, "anchor": {
                    "path": comment.path, "srcPath": comment.old_path, "line": comment.end.line(),
                    "fileType": side, "lineType": kind, "diffType": "EFFECTIVE",
                    "fromHash": pr["toRef"]["latestCommit"], "toHash": commit,
                },
            }))
        }
        Change::Comment { body } => {
            api.write("POST", &comments_path, json!({"text": reply_text(body)?}))
        }
        Change::Reply { thread, body } => api.write(
            "POST",
            &comments_path,
            json!({
                "parent": {"id": numeric_id(thread)?}, "text": reply_text(body)?,
            }),
        ),
        Change::Resolve { thread, on } => {
            let route = format!("{comments_path}/{}", numeric_id(thread)?);
            let comment = api.get(&route)?;
            let version = comment["version"]
                .as_u64()
                .ok_or("The host didn't return the comment version.")?;
            let body = if comment["severity"] == "BLOCKER" {
                json!({"version": version, "state": if *on { "RESOLVED" } else { "OPEN" }})
            } else {
                json!({"version": version, "threadResolved": on})
            };
            api.write("PUT", &route, body)
        }
        _ => Err(unsupported()),
    }
}

pub(crate) fn create(
    repo: &Repo,
    branch: &str,
    request: &crate::git_actions::hosts::Request,
) -> Result<(String, bool), String> {
    let api = Api::new(repo.kind, &repo.base)?;
    let repository = api.get(&repo.api_path())?;
    if repository["fork"] == true || repository["origin"].is_object() {
        return Err("Open the pull request on the host to choose which repository receives this fork's changes.".into());
    }
    let existing = branch_pulls(&api, repo, branch)?
        .iter()
        .filter_map(|row| summary(repo, row))
        .find(|pr| {
            matches!(pr.state, "open" | "draft") && !pr.is_fork && pr.base_ref == request.base
        });
    if let Some(pr) = existing {
        return Ok((pr.url, true));
    }
    let body = match repo.kind {
        Kind::Forge => json!({
            "title": if request.draft { with_wip(&request.title)? } else { request.title.clone() },
            "body": request.body, "head": branch, "base": request.base,
        }),
        Kind::DataCenter => {
            let id = repository["id"]
                .as_u64()
                .ok_or("Bitbucket didn't return the repository ID.")?;
            let mut body = json!({
                "title": request.title, "description": request.body,
                "fromRef": {"id": format!("refs/heads/{branch}"), "repository": {"id": id}},
                "toRef": {"id": format!("refs/heads/{}", request.base), "repository": {"id": id}},
            });
            // Older servers refuse the field, so it only goes when it's asked for.
            if request.draft {
                dc_has_drafts(&api)?;
                body["draft"] = json!(true);
            }
            body
        }
    };
    let made = api.json("POST", &repo.pulls(), Some(body))?;
    let made = summary(repo, &made).ok_or(
        "The host didn't return a readable pull request. Check the repository before trying again.",
    )?;
    Ok((made.url, false))
}

pub(crate) fn publish(
    kind: Kind,
    base: &str,
    owner: &str,
    name: &str,
    private: bool,
) -> Result<crate::git_actions::publish::Made, String> {
    let api = Api::new(kind, base)?;
    let (path, body) = match kind {
        Kind::Forge => {
            let own = viewer(&api)?.is_some_and(|login| login.eq_ignore_ascii_case(owner));
            let path = if own {
                "/api/v1/user/repos".into()
            } else {
                format!("/api/v1/orgs/{owner}/repos")
            };
            (path, json!({"name": name, "private": private}))
        }
        Kind::DataCenter => {
            if owner.starts_with('~') {
                return Err("Use a Bitbucket project key to publish a repository.".into());
            }
            (
                format!("/rest/api/latest/projects/{owner}/repos"),
                json!({"name": name, "scmId": "git", "public": !private}),
            )
        }
    };
    let answer = api.json("POST", &path, Some(body))?;
    let repo = repo_from_row(kind, base, &answer)
        .ok_or("The repository was created, but the host didn't report its address.")?;
    let https = match kind {
        Kind::Forge => format!("{base}/{}.git", repo.name()),
        Kind::DataCenter => format!("{base}/scm/{}.git", repo.name()),
    };
    Ok(crate::git_actions::publish::Made {
        repository: repo.name(),
        url: format!("{base}/{}", repo.web_path()),
        https,
        ssh: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(kind: Kind, base: &str) -> Server {
        Server {
            kind,
            base: base.into(),
            key: "test".into(),
            login: Some("octo".into()),
            active: true,
            ready: true,
            context: None,
        }
    }

    type Calls = std::sync::Arc<std::sync::Mutex<Vec<String>>>;

    /// An Api whose server answers from `answer(method, path)`: a body and
    /// what gt printed beside it, or what the CLI printed for a failure.
    fn fake(
        kind: Kind,
        answer: impl Fn(&str, &str) -> Result<(String, String), String> + Send + Sync + 'static,
    ) -> (Api, Calls) {
        let calls = Calls::default();
        let log = calls.clone();
        let transport: Transport = Box::new(move |method, path, body, _| {
            log.lock().unwrap().push(match body {
                Some(body) => format!("{method} {path} {body}"),
                None => format!("{method} {path}"),
            });
            answer(method, path)
                .map(|(body, head)| Answer { body, head })
                .map_err(|printed| failure(kind, method, &printed))
        });
        let mut server = account(kind, "https://code.example");
        server.login = Some("J.Doe".into());
        (Api { server, transport }, calls)
    }

    fn repo(kind: Kind) -> Repo {
        Repo {
            kind,
            base: "https://code.example".into(),
            owner: "TEAM".into(),
            name: "app".into(),
        }
    }

    fn forge_row(number: u64, branch: &str) -> Value {
        json!({
            "id": number, "number": number, "title": "Fix", "state": "open", "draft": false,
            "head": {"sha": "a".repeat(40), "ref": branch, "repo": {"full_name": "TEAM/app"}},
            "base": {"ref": "main", "repo": {"full_name": "TEAM/app"}}, "user": {"login": "octo"}
        })
    }

    #[test]
    fn reads_a_repeated_list_once_and_stops_on_a_page_with_nothing_new() {
        // Gitea answers every page of these with the whole list.
        let (api, calls) = fake(Kind::Forge, |_, _| {
            Ok((json!([{"id": 1}, {"id": 2}]).to_string(), String::new()))
        });
        assert_eq!(api.all("/comments").unwrap().len(), 2);
        assert_eq!(calls.lock().unwrap().as_slice(), ["GET /comments"]);
        let listed = api.pages("/list", 5).unwrap();
        assert_eq!((listed.rows.len(), listed.complete), (2, true));
        assert_eq!(calls.lock().unwrap().len(), 3);
    }

    #[test]
    fn a_short_page_is_not_the_last_but_a_link_without_next_is() {
        let (api, _) = fake(Kind::Forge, |_, path| {
            let page: u64 = path.rsplit('=').next().unwrap().parse().unwrap();
            let head = if page < 3 {
                "HTTP/1.1 200 OK\nLink: <https://code.example/x?page=2>; rel=\"next\"\n"
            } else {
                "HTTP/1.1 200 OK\nLink: <https://code.example/x?page=1>; rel=\"first\"\n"
            };
            // Ten rows a page, under the 50 asked for.
            let rows: Vec<Value> = (0..10).map(|n| json!({"id": page * 100 + n})).collect();
            Ok((json!(rows).to_string(), head.into()))
        });
        let listed = api.pages("/x", 9).unwrap();
        assert_eq!((listed.rows.len(), listed.complete), (30, true));
        assert!(!has_next("Link: <a>; rel=\"prev\""));
        assert!(has_next("Content-Type: application/json"));
    }

    #[test]
    fn reads_failures_as_each_cli_prints_them() {
        let gt = "HTTP/1.1 404 Not Found\nContent-Type: application/json\n";
        assert_eq!(status_of(Kind::Forge, gt), Some(404));
        assert_eq!(
            failure(Kind::Forge, "GET", gt),
            "The host couldn't find that item."
        );
        let bkt = "Error: 409 Conflict: The pull request has been updated";
        assert_eq!(status_of(Kind::DataCenter, bkt), Some(409));
        // A number in a message isn't a status.
        assert_eq!(status_of(Kind::DataCenter, "read 404 bytes"), None);
        assert_eq!(status_of(Kind::Forge, "error: 401 seen"), None);
    }

    #[test]
    fn keeps_each_data_center_comment_once_as_it_is_now() {
        // Newest first, as Data Center lists them.
        let conversation = dc_conversation(&[
            json!({"id": 9, "action": "COMMENTED", "commentAction": "EDITED",
                "comment": {"id": 1, "text": "second take", "createdDate": 1000, "updatedDate": 5000,
                    "comments": [{"id": 2, "text": "a reply", "createdDate": 3000, "updatedDate": 3000}]}}),
            json!({"id": 8, "action": "COMMENTED", "commentAction": "DELETED",
                "comment": {"id": 3, "text": "gone", "createdDate": 2500}}),
            json!({"id": 7, "action": "COMMENTED", "commentAction": "ADDED",
                "comment": {"id": 2, "text": "a reply", "createdDate": 3000}}),
            json!({"id": 6, "action": "UNAPPROVED", "user": {"name": "bob"}}),
            json!({"id": 5, "action": "APPROVED", "user": {"name": "bob"}, "createdDate": 2200}),
            json!({"id": 4, "action": "REVIEWED", "user": {"name": "carol"}, "createdDate": 2100}),
            json!({"id": 3, "action": "COMMENTED", "commentAction": "ADDED",
                "comment": {"id": 3, "text": "gone", "createdDate": 2500}}),
            json!({"id": 2, "action": "APPROVED", "user": {"name": "alice"}, "createdDate": 2000}),
            json!({"id": 1, "action": "COMMENTED", "commentAction": "ADDED",
                "comment": {"id": 1, "text": "first take", "createdDate": 1000}}),
        ]);
        let said: Vec<(&str, &str, Option<&str>)> = conversation
            .timeline
            .iter()
            .map(|event| (event.kind, event.body.as_str(), event.state.as_deref()))
            .collect();
        assert_eq!(
            said,
            [
                ("comment", "second take", None),
                ("comment", "a reply", None),
                ("review", "", Some("changes_requested")),
                ("review", "", Some("approved")),
            ]
        );
        assert_eq!(conversation.edits.len(), 1);
        assert!(conversation.edits.contains_key("1"));
    }

    #[test]
    fn a_false_mergeable_is_never_a_conflict_and_unread_rules_decide_nothing() {
        let pr = json!({"mergeable": false});
        let facts = forge_merge(
            &pr,
            &json!({}),
            Some(&json!({"protected": false})),
            &mut Vec::new(),
            &[],
        );
        assert_eq!((facts.status, facts.mergeable), ("unverified", None));
        let facts = forge_merge(
            &json!({"mergeable": true}),
            &json!({}),
            None,
            &mut Vec::new(),
            &[],
        );
        assert_eq!(facts.status, "unverified");
        // Rules it can read: a check that hasn't reported and an approval.
        let mut checks = Vec::new();
        let branch = json!({"protected": true, "required_approvals": 1, "enable_status_check": true,
            "status_check_contexts": ["ci/build", "lint-*"], "user_can_merge": true});
        let facts = forge_merge(
            &json!({"mergeable": true}),
            &json!({}),
            Some(&branch),
            &mut checks,
            &[],
        );
        assert_eq!((facts.status, facts.required_approvals), ("blocked", 1));
        // A pattern nothing matched yet holds it back too.
        assert_eq!(checks.len(), 2);
        assert!(
            checks
                .iter()
                .all(|check| check.is_required && check.status == "queued")
        );
        for (pattern, name) in [
            ("lint-*", "lint-rust"),
            ("ci/*/build", "ci/linux/x64/build"),
            ("{test,lint}-?", "lint-1"),
            ("a.b [push]", "a.b [push]"),
            ("ci-[!a-c]", "ci-d"),
        ] {
            assert!(names_check(pattern, name), "{pattern} names {name}");
        }
        for (pattern, name) in [
            ("lint-*", "build"),
            ("a.b", "axb"),
            ("{test,lint}", "tes"),
            ("ci-[!a-c]", "ci-b"),
            ("[", "x"),
        ] {
            assert!(!names_check(pattern, name), "{pattern} isn't {name}");
        }
        // A rule without a list waits for every check.
        let every = json!({"protected": true, "enable_status_check": true,
            "status_check_contexts": [], "user_can_merge": true});
        let status = |checks: &mut Vec<Check>| {
            forge_merge(
                &json!({"mergeable": true}),
                &json!({}),
                Some(&every),
                checks,
                &[],
            )
            .status
        };
        assert_eq!(status(&mut Vec::new()), "unverified");
        assert_eq!(status(&mut checks), "blocked");
        for check in &mut checks {
            check.status = "passed";
        }
        assert_eq!(status(&mut checks), "clean");
        let facts = forge_merge(
            &json!({"mergeable": true}),
            &json!({}),
            Some(&json!({"protected": false, "user_can_merge": true})),
            &mut Vec::new(),
            &[],
        );
        assert_eq!(facts.status, "clean");
        // Data Center's check that couldn't be read.
        let facts = dc_merge(None, &json!({}), &[]);
        assert_eq!((facts.status, facts.mergeable), ("unverified", None));
        let facts = dc_merge(
            Some(&json!({"conflicted": true, "canMerge": false})),
            &json!({}),
            &[],
        );
        assert_eq!(facts.status, "dirty");
    }

    #[test]
    fn finds_a_data_center_user_whose_slug_isnt_their_name() {
        let (api, calls) = fake(Kind::DataCenter, |_, _| {
            Ok((
                json!({"isLastPage": true, "values": [
                    {"name": "J.Doe2", "slug": "j.doe2"},
                    {"name": "J.Doe", "slug": "j.doe_1"}
                ]})
                .to_string(),
                String::new(),
            ))
        });
        assert_eq!(dc_slug(&api).unwrap(), "j.doe_1");
        assert!(calls.lock().unwrap()[0].starts_with("GET /rest/api/latest/users?filter=J.Doe&"));
        let (api, _) = fake(Kind::DataCenter, |_, _| {
            Ok((
                json!({"isLastPage": true, "values": [{"name": "j.doe", "slug": "j.doe"}]})
                    .to_string(),
                String::new(),
            ))
        });
        assert!(dc_slug(&api).is_err());
    }

    #[test]
    fn a_search_that_reads_every_page_it_may_without_a_match_is_an_error() {
        // Data Center filters by branch; this one keeps finding others.
        let (api, calls) = fake(Kind::DataCenter, |_, path| {
            let start: u64 = path.rsplit('=').next().unwrap().parse().unwrap();
            let rows: Vec<Value> = (0..50)
                .map(|n| json!({"id": start + n, "state": "MERGED", "fromRef": {"displayId": "other"}}))
                .collect();
            Ok((
                json!({"isLastPage": false, "nextPageStart": start + 50, "values": rows})
                    .to_string(),
                String::new(),
            ))
        });
        assert_eq!(
            branch_pulls(&api, &repo(Kind::DataCenter), "work").unwrap_err(),
            NOT_ALL_READ
        );
        assert!(calls.lock().unwrap()[0].contains("direction=OUTGOING&at=refs/heads/work"));
        // A Gitea that ignores `head` is read without it, and stops too.
        let (api, calls) = fake(Kind::Forge, |_, path| {
            let page: u64 = path.rsplit('=').next().unwrap().parse().unwrap();
            let rows: Vec<Value> = (0..50)
                .map(|n| forge_row(page * 100 + n, "other"))
                .collect();
            Ok((json!(rows).to_string(), "Link: <x>; rel=\"next\"".into()))
        });
        assert_eq!(
            branch_pulls(&api, &repo(Kind::Forge), "work").unwrap_err(),
            NOT_ALL_READ
        );
        assert_eq!(calls.lock().unwrap().len(), 15);
        // One that does filter, and ends.
        let (api, _) = fake(Kind::Forge, |_, path| {
            let rows = if path.ends_with("page=1") {
                json!([forge_row(4, "work")])
            } else {
                json!([])
            };
            Ok((rows.to_string(), String::new()))
        });
        assert_eq!(
            branch_pulls(&api, &repo(Kind::Forge), "work")
                .unwrap()
                .len(),
            1
        );
    }

    #[test]
    fn puts_the_title_back_when_the_server_doesnt_take_its_prefix() {
        let link = Pull {
            repo: repo(Kind::Forge),
            number: 4,
        };
        let (api, calls) = fake(Kind::Forge, |method, _| {
            let mut row = forge_row(4, "work");
            row["title"] = json!("WIP: Fix");
            Ok((
                if method == "GET" {
                    row.to_string()
                } else {
                    String::new()
                },
                String::new(),
            ))
        });
        let (_, summary) = {
            let mut row = forge_row(4, "work");
            row["draft"] = Value::Null;
            (row.clone(), super::summary(&link.repo, &row).unwrap())
        };
        assert_eq!(
            forge_draft(&api, &link, &summary, true).unwrap_err(),
            "This server doesn't treat the WIP: prefix as a draft, so the title is as it was."
        );
        let calls = calls.lock().unwrap();
        assert!(calls[0].starts_with("PATCH") && calls[0].contains("WIP: Fix"));
        assert!(calls[2].starts_with("PATCH") && calls[2].ends_with(r#"{"title":"Fix"}"#));
        assert_eq!(with_wip(&"x".repeat(250)).unwrap().len(), 255);
        assert!(with_wip(&"x".repeat(251)).is_err());
        assert_eq!(with_wip("Fix").unwrap(), "WIP: Fix");
        assert!(
            drafts_in("8.18.0") && drafts_in("9.4.1") && !drafts_in("8.17.2") && !drafts_in("dev")
        );
    }

    #[test]
    fn requires_the_configured_authority_and_mount() {
        let accounts = [
            account(Kind::Forge, "https://code.example:8443/code"),
            account(Kind::DataCenter, "https://bit.example/scm"),
        ];
        for bad in [
            "https://unknown.example:8443/code/a/b/pulls/9",
            "https://code.example/code/a/b/pulls/9",
            "https://code.example:8444/code/a/b/pulls/9",
            "http://code.example:8443/code/a/b/pulls/9",
            "https://user:pass@code.example:8443/code/a/b/pulls/9",
            "https://code.example:8443/code/a/../a/b/pulls/9",
            "https://code.example:8443/code/a/%2E%2E/b/pulls/9",
            "https://code.example:8443/code-other/a/b/pulls/9",
            "https://bit.example/scm/projects/P/repos/r/pull-requests/0",
        ] {
            assert!(parse_link(bad, &accounts).is_none(), "{bad}");
        }
        let link = parse_link(
            "https://code.example:8443/code/a/b/pulls/9/files",
            &accounts,
        )
        .unwrap();
        assert_eq!(link.url(), "https://code.example:8443/code/a/b/pulls/9");
        let link = parse_link(
            "https://bit.example/scm/users/octo/repos/r/pull-requests/9/overview",
            &accounts,
        )
        .unwrap();
        assert_eq!(link.repo.name(), "~octo/r");
        assert_eq!(
            parse_remote("https://bit.example/scm/scm/~octo/r", &accounts),
            Some(link.repo)
        );
    }

    #[test]
    fn maps_each_payload_and_keeps_the_exact_head() {
        let repo = Repo {
            kind: Kind::Forge,
            base: "https://forge.example".into(),
            owner: "team".into(),
            name: "app".into(),
        };
        let sha = "6789012345678901234567890123456789012345ab";
        let pr = summary(
            &repo,
            &json!({
                "number": 17, "title": "WIP: first", "state": "open",
                "head": {"sha": sha, "ref": "work", "repo": {"full_name": "octo/app"}},
                "base": {"ref": "main"}, "user": {"login": "octo"}
            }),
        )
        .unwrap();
        assert_eq!(pr.state, "draft");
        assert!(pr.is_fork);
        assert!(mine(&pr, Some("octo")));
        assert!(needs_head(&pr, sha).is_ok());
        assert!(needs_head(&pr, &sha[..12]).is_err());
        let repo = Repo {
            kind: Kind::DataCenter,
            ..repo
        };
        let pr = summary(&repo, &json!({
            "id": 9, "title": "landed", "state": "MERGED", "closedDate": 1000,
            "fromRef": {"latestCommit":sha, "displayId":"feature"}, "toRef": {"displayId":"main"}
        })).unwrap();
        assert_eq!(pr.merged_at.as_deref(), Some("1970-01-01T00:00:01+00:00"));
        assert_eq!(pr.head_sha, sha);
    }

    #[test]
    fn reads_bitbucket_tasks_and_preserves_header_like_patch_lines() {
        let threads = dc_conversation(&[json!({
            "commentAnchor": {"path":"src/a", "line":2, "fileType":"FROM"},
            "comment": {"id": 1, "severity":"BLOCKER", "state":"RESOLVED", "text":"change it",
                "comments":[{"id": 2, "text":"done"}], "permittedOperations": {"editable": true}}
        })])
        .threads;
        assert_eq!(threads[0].comments.len(), 2);
        assert!(threads[0].resolved && threads[0].can_resolve);
        assert_eq!(threads[0].side, "deletions");
        let result = dc_patch(
            "diff --git src://a dst://a\n--- src://a\n+++ dst://a\n@@ -1 +1 @@\n--- src://literal\n+++ dst://literal\n",
        );
        assert_eq!(
            result,
            "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n--- src://literal\n+++ dst://literal\n"
        );
    }

    #[test]
    fn comments_and_attaches_with_the_servers_own_account() {
        let (api, calls) = fake(Kind::Forge, |_, _| Ok((String::new(), String::new())));
        let link = Pull {
            repo: repo(Kind::Forge),
            number: 4,
        };
        forge_comment(&api, &link, " Hi ").unwrap();
        assert_eq!(
            calls.lock().unwrap().as_slice(),
            [r#"POST /api/v1/repos/TEAM/app/issues/4/comments {"body":"Hi"}"#]
        );
        let file = NewFile {
            path: "/data/shot #1.png".into(),
            name: "shot #1.png".into(),
            mime: "image/png".into(),
        };
        assert_eq!(
            upload_args(&api.server, &link, &file).join(" "),
            "pr attachment upload 4 /data/shot #1.png --name=shot #1.png \
             --host=https://code.example --repo=TEAM/app --json=url --no-input --user=J.Doe"
        );
    }

    #[test]
    fn reads_dashboard_rows_and_unknown_servers_are_never_matched() {
        let row = json!({
            "id": 3, "title": "Fix", "state": "OPEN", "draft": false,
            "toRef": {"displayId": "main", "repository": {"id": 1, "slug": "app", "project": {"key": "~OCTO"}}},
            "fromRef": {"displayId": "fix", "latestCommit": "a".repeat(40), "repository": {"id": 1}},
            "author": {"user": {"name": "octo", "slug": "octo"}}
        });
        let repo = dc_repo("https://bit.example", &row["toRef"]["repository"]).unwrap();
        let pr = summary(&repo, &row).unwrap();
        assert_eq!(
            pr.url,
            "https://bit.example/users/octo/repos/app/pull-requests/3"
        );
        assert_eq!((pr.state, pr.is_fork), ("open", false));
        assert!(
            parse_link(
                "https://bit.example/projects/P/repos/r/pull-requests/1",
                &[]
            )
            .is_none()
        );
        assert!(parse_remote("https://bit.example/P/r", &[]).is_none());
        assert!(!draft_title("Draft: not on Gitea"));
    }
}
