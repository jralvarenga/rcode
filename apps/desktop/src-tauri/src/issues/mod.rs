//! The Issues page: the account's issues, one issue's conversation, and the
//! changes a person makes to it, on GitHub, GitLab, Linear, Jira Cloud,
//! ClickUp and Azure DevOps (FR-IS-1). GitHub, GitLab and Azure DevOps go
//! through their own CLIs, which keep their credentials to themselves. The
//! other three have no CLI, so the person gives rcode a key for them, which
//! `store` keeps. After T3 Code's trackers.
mod azure;
mod clickup;
mod github;
mod gitlab;
mod http;
mod jira;
mod linear;
mod link;
mod store;

use crate::app::AppHandle;
use crate::comment_files::{self as files, Attached, Attaches, NewFile};
use crate::pictures::Picture;
use crate::pull_request_view::{Job, encode, is_same_text, optional, signed_in, text, together};
use crate::{accounts, secrets::vault::VaultRef, watches::remote};
use link::Link;
pub(crate) use link::is_path;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;

/// How many issues each open list of the page holds.
const LISTED: usize = 50;
/// The most repositories of the person's projects that are read at once.
const MAX_REPOSITORIES: usize = 20;
const LONGEST_TITLE: usize = 1000;
const LONGEST_BODY: usize = 200_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Tracker {
    Github,
    Gitlab,
    Linear,
    Jira,
    Clickup,
    Azure,
}

impl Tracker {
    /// Its name, as the person reads it.
    fn name(self) -> &'static str {
        match self {
            Self::Github => "GitHub",
            Self::Gitlab => "GitLab",
            Self::Linear => "Linear",
            Self::Jira => "Jira",
            Self::Clickup => "ClickUp",
            Self::Azure => "Azure DevOps",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    /// The name a person reads.
    login: String,
    /// What a change names this person by, when it isn't `login`.
    id: Option<String>,
    avatar_url: Option<String>,
    is_bot: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    name: String,
    /// What a change names it by, when it isn't its name.
    id: Option<String>,
    /// Six hexadecimal digits, without `#`, when the tracker colors it.
    color: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Category {
    Open,
    Closed,
}

/// Where an issue stands, in the tracker's own words.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    category: Category,
    name: String,
    color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueSummary {
    tracker: Tracker,
    /// Which account reads it: `github.com`, a GitLab instance, a Jira site.
    host: String,
    /// Where it lives, as people say it: a repository, a team, a list.
    place: String,
    /// `12`, `ENG-12`, or a ClickUp task's id.
    key: String,
    url: String,
    title: String,
    author: Option<Person>,
    state: State,
    created_at: String,
    updated_at: String,
    closed_at: Option<String>,
    assignees: Vec<Person>,
    labels: Vec<Label>,
    /// `None` when the tracker's list doesn't say.
    comment_count: Option<i64>,
    /// 1 is urgent and 4 is low, on the trackers that have one.
    priority: Option<u8>,
    /// A date, or a date and time.
    due_at: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueInbox {
    login: String,
    /// Why the lists can't be complete, when they can't.
    notice: Option<String>,
    assigned: Vec<IssueSummary>,
    created: Vec<IssueSummary>,
    /// Those it was mentioned in, commented on, watches or is subscribed to.
    involved: Vec<IssueSummary>,
    /// The rest of the open ones, in the person's projects or teams.
    others: Vec<IssueSummary>,
    closed: Vec<IssueSummary>,
}

/// Jira keeps text as a JSON document, which the page turns into Markdown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    Markdown,
    Adf,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    id: String,
    person: Option<Person>,
    body: String,
    at: String,
    /// Only people of the team see it, on a Jira service desk.
    is_internal: bool,
    reactions: Vec<Reaction>,
}

/// Some of an issue's comments, oldest first.
#[derive(Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentPage {
    comments: Vec<Comment>,
    /// What to ask for the comments before these, when there are some.
    older_comments: Option<String>,
}

/// The eight reactions of GitHub, which GitLab and Linear have too. Others
/// people use on those two aren't shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Emoji {
    ThumbsUp,
    ThumbsDown,
    Laugh,
    Hooray,
    Confused,
    Heart,
    Rocket,
    Eyes,
}

impl Emoji {
    const ALL: [Self; 8] = [
        Self::ThumbsUp,
        Self::ThumbsDown,
        Self::Laugh,
        Self::Hooray,
        Self::Confused,
        Self::Heart,
        Self::Rocket,
        Self::Eyes,
    ];
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reaction {
    emoji: Emoji,
    count: usize,
    /// Whether this account is one of those who reacted.
    is_mine: bool,
}

/// Counts reactions that come one by one, each with whether it's mine.
fn count_reactions(found: impl Iterator<Item = (Emoji, bool)>) -> Vec<Reaction> {
    let found: Vec<_> = found.collect();
    Emoji::ALL
        .into_iter()
        .filter_map(|emoji| {
            let same = found.iter().filter(|(one, _)| *one == emoji);
            let count = same.clone().count();
            (count > 0).then(|| Reaction {
                emoji,
                count,
                is_mine: same.into_iter().any(|(_, is_mine)| *is_mine),
            })
        })
        .collect()
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    id: String,
    kind: EventKind,
    person: Option<Person>,
    at: String,
    /// The label, person, state or title it's about.
    detail: Option<String>,
    /// What it leads to, for a mention.
    url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EventKind {
    Closed,
    Reopened,
    StateChanged,
    Labeled,
    Unlabeled,
    Assigned,
    Unassigned,
    Renamed,
    Referenced,
    /// Something the tracker already says in a sentence.
    Note,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedPullRequest {
    title: String,
    url: String,
    /// `open`, `draft`, `merged` or `closed`, when it's known.
    state: Option<String>,
}

/// What this account may do. What a tracker doesn't say is allowed, and it
/// explains a refusal itself.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Permissions {
    edit: bool,
    state: bool,
    comment: bool,
    labels: bool,
    assignees: bool,
    react: bool,
}

impl Permissions {
    const ALL: Self = Self {
        edit: true,
        state: true,
        comment: true,
        labels: true,
        assignees: true,
        react: true,
    };
}

/// Which parts of its schedule rcode can set.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Schedule {
    start: bool,
    due: bool,
    estimate: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueDetail {
    #[serde(flatten)]
    summary: IssueSummary,
    body: String,
    format: Format,
    #[serde(flatten)]
    page: CommentPage,
    reactions: Vec<Reaction>,
    events: Vec<Event>,
    linked_pull_requests: Vec<LinkedPullRequest>,
    /// Every state it can be moved to, and the one it's in.
    states: Vec<State>,
    permissions: Permissions,
    /// Whether it takes one assignee at most.
    has_one_assignee: bool,
    has_priority: bool,
    schedule: Schedule,
    start_at: Option<String>,
    estimate_minutes: Option<i64>,
    /// Whether what rcode comments stays inside the team.
    comments_internally: bool,
    /// What can go with a comment, for this account.
    attaches: Attaches,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueChoices {
    people: Vec<Person>,
    labels: Vec<Label>,
}

/// Somewhere an issue can be created.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    id: String,
    name: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TemplateFormat {
    Markdown,
    /// GitHub's YAML form, as it's written. The page turns it into Markdown.
    Form,
}

/// A text that a place offers to start an issue from.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    id: String,
    name: String,
    about: String,
    title: String,
    body: String,
    format: TemplateFormat,
    labels: Vec<String>,
    /// Where to use it, when only its tracker can show it.
    url: Option<String>,
}

/// A day of the calendar, both ways the trackers take it.
#[derive(Debug, Clone, Deserialize)]
pub struct Day {
    /// `2026-05-04`.
    on: String,
    /// When it is where the person is, in milliseconds.
    at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    Title {
        title: String,
    },
    /// The description, only when it's still the one the edit started from.
    Body {
        body: String,
        expected: String,
    },
    State {
        name: String,
    },
    Label {
        id: String,
        add: bool,
    },
    Assignee {
        id: String,
        add: bool,
    },
    Comment {
        body: String,
    },
    Priority {
        level: Option<u8>,
    },
    /// The whole schedule. What the tracker can't set of it is left alone.
    Schedule {
        start: Option<Day>,
        due: Option<Day>,
        estimate_minutes: Option<i64>,
    },
    Reaction {
        emoji: Emoji,
        /// The comment it's on, or the issue itself.
        comment: Option<String>,
        add: bool,
    },
}

/// An issue to create.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewIssue {
    place: String,
    title: String,
    body: String,
    priority: Option<u8>,
    start: Option<Day>,
    due: Option<Day>,
    estimate_minutes: Option<i64>,
    /// A `Template`'s id, for what else it brings on the tracker.
    template: Option<String>,
    /// The names its template gives it.
    #[serde(default)]
    labels: Vec<String>,
}

/// What one tracker does, for the account that is signed in to it.
trait Source {
    /// `repositories` are those of the person's projects, on the trackers whose
    /// issues belong to one.
    fn inbox(&self, repositories: &[String]) -> Result<IssueInbox, String>;
    fn detail(&self, link: &Link) -> Result<IssueDetail, String>;
    /// The comments before those of a page, by its `older_comments`.
    fn older_comments(&self, link: &Link, before: &str) -> Result<CommentPage, String>;
    fn choices(&self, link: &Link) -> Result<IssueChoices, String>;
    fn edit(&self, link: &Link, change: &Change) -> Result<(), String>;
    /// Comments with files, on the trackers whose `attaches` says they can.
    fn comment_with_files(
        &self,
        _link: &Link,
        _body: &str,
        _files: &[NewFile],
    ) -> Result<(), String> {
        Err("rcode can't attach files there.".into())
    }
    fn places(&self, repositories: &[String]) -> Result<Vec<Place>, String>;
    /// What a place offers to start from. Jira has none, and ClickUp doesn't
    /// say what is in its own.
    fn templates(&self, _place: &str) -> Result<Vec<Template>, String> {
        Ok(Vec::new())
    }
    /// Answers the new issue's link.
    fn create(&self, issue: &NewIssue) -> Result<String, String>;
    /// Reads a picture kept with the tracker, on the ones that want the key.
    fn read_picture(&self, _path: &str) -> Result<Vec<u8>, String> {
        Err("That picture can't be shown here.".into())
    }
    /// Answers the address of a picture sent with the key.
    fn send_picture(&self, _picture: &Picture) -> Result<String, String> {
        Err("rcode can't send pictures there.".into())
    }
}

/// Reads a picture at `uploads.linear.app`.
pub(crate) fn read_linear_picture(app: &AppHandle, path: &str) -> Result<Vec<u8>, String> {
    ask(app, Tracker::Linear, "linear.app", |source| {
        source.read_picture(path)
    })
}

pub(crate) fn send_linear_picture(app: &AppHandle, picture: &Picture) -> Result<String, String> {
    ask(app, Tracker::Linear, "linear.app", |source| {
        source.send_picture(picture)
    })
}

/// The tracker to ask, when an account is signed in to it at `host`.
fn source(app: &AppHandle, tracker: Tracker, host: &str) -> Result<Box<dyn Source>, String> {
    Ok(match tracker {
        Tracker::Github => Box::new(github::Github),
        Tracker::Gitlab => Box::new(gitlab::Gitlab::new(host)?),
        Tracker::Azure => Box::new(azure::Azure),
        _ => {
            let connection = store::get(app, tracker, host)?.ok_or_else(|| {
                let name = tracker.name();
                if tracker == Tracker::Jira {
                    format!("Connect {name} at {host} in Settings → Accounts.")
                } else {
                    format!("Connect {name} in Settings → Accounts.")
                }
            })?;
            standalone(tracker, &connection)?
        }
    })
}

/// Asks a tracker. A key it refuses is read from 1Password once more, since it
/// can have changed there. Nothing was done yet when a key is refused.
fn ask<T>(
    app: &AppHandle,
    tracker: Tracker,
    host: &str,
    work: impl Fn(&dyn Source) -> Result<T, String>,
) -> Result<T, String> {
    let answer = work(&*source(app, tracker, host)?);
    let is_refused = answer
        .as_ref()
        .is_err_and(|said| *said == http::refusal(tracker.name(), 401, None));
    if is_refused && store::forget_key(app, tracker) {
        return work(&*source(app, tracker, host)?);
    }
    answer
}

fn standalone(tracker: Tracker, connection: &store::Connection) -> Result<Box<dyn Source>, String> {
    Ok(match tracker {
        Tracker::Linear => Box::new(linear::Linear::new(connection)?),
        Tracker::Jira => Box::new(jira::Jira::new(connection)?),
        Tracker::Clickup => Box::new(clickup::Clickup::new(connection)?),
        _ => return Err("That tracker signs in with its own CLI.".into()),
    })
}

/// An account rcode can read issues with.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerAccount {
    tracker: Tracker,
    host: String,
    login: String,
    /// The Atlassian account a Jira key belongs to.
    email: Option<String>,
    /// Where 1Password keeps its key, when it isn't one that was typed.
    reference: Option<VaultRef>,
}

/// The accounts signed in to a tracker, without asking any of them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn issue_trackers(app: AppHandle) -> Result<Vec<TrackerAccount>, String> {
    run_blocking(move || {
        let of = |id, tracker| {
            signed_in(id)
                .into_iter()
                // Only github.com answers at the address rcode asks.
                .filter(|(host, _)| tracker != Tracker::Github || host == "github.com")
                .map(|(host, login)| TrackerAccount {
                    tracker,
                    host,
                    login: login.unwrap_or_default(),
                    email: None,
                    reference: None,
                })
                .collect::<Vec<_>>()
        };
        let mut accounts = of(accounts::HostId::Github, Tracker::Github);
        accounts.truncate(1);
        accounts.extend(of(accounts::HostId::Gitlab, Tracker::Gitlab));
        // `az` has one account, for every organization of dev.azure.com.
        let mut azure = of(accounts::HostId::Azure, Tracker::Azure);
        azure.truncate(1);
        accounts.extend(azure);
        accounts.extend(store::list(&app)?);
        Ok(accounts)
    })
    .await
}

/// Checks a key with its tracker, and keeps it when it works. The page never
/// gets it back.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn connect_issue_tracker(
    app: AppHandle,
    tracker: Tracker,
    form: store::Form,
) -> Result<TrackerAccount, String> {
    run_blocking(move || {
        let (form, reference) = form.unlock()?;
        let mut connection = match tracker {
            Tracker::Linear => linear::connect(form)?,
            Tracker::Jira => jira::connect(form)?,
            Tracker::Clickup => clickup::connect(form)?,
            _ => return Err("That tracker signs in with its own CLI.".into()),
        };
        connection.reference = reference;
        let account = connection.clone().account(tracker);
        store::put(&app, tracker, Some(connection))?;
        Ok(account)
    })
    .await
}

/// Forgets a tracker's key.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn disconnect_issue_tracker(app: AppHandle, tracker: Tracker) -> Result<(), String> {
    run_blocking(move || store::put(&app, tracker, None)).await
}

/// The issues an account has something to do with. `folders` are those of the
/// person's projects, whose repositories the GitHub and GitLab lists include.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn issue_inbox(
    app: AppHandle,
    tracker: Tracker,
    host: String,
    folders: Vec<String>,
) -> Result<IssueInbox, String> {
    run_blocking(move || {
        let repositories = repositories(tracker, &host, &folders);
        ask(&app, tracker, &host, |source| source.inbox(&repositories))
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn issue_detail(app: AppHandle, url: String) -> Result<IssueDetail, String> {
    run_blocking(move || {
        let link = Link::parse(&url)?;
        ask(&app, link.tracker, &link.host, |source| {
            source.detail(&link)
        })
    })
    .await
}

/// The comments before those that were read.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn issue_older_comments(
    app: AppHandle,
    url: String,
    before: String,
) -> Result<CommentPage, String> {
    run_blocking(move || {
        let link = Link::parse(&url)?;
        ask(&app, link.tracker, &link.host, |source| {
            source.older_comments(&link, &before)
        })
    })
    .await
}

/// Who an issue can be assigned to, and the labels it can have.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn issue_choices(app: AppHandle, url: String) -> Result<IssueChoices, String> {
    run_blocking(move || {
        let link = Link::parse(&url)?;
        ask(&app, link.tracker, &link.host, |source| {
            source.choices(&link)
        })
    })
    .await
}

/// Makes one change the person, or an agent they allowed, asked for.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn issue_edit(app: AppHandle, url: String, change: Change) -> Result<(), String> {
    run_blocking(move || {
        let link = Link::parse(&url)?;
        check(&change)?;
        ask(&app, link.tracker, &link.host, |source| {
            source.edit(&link, &change)
        })
    })
    .await
}

/// Sends a comment with the files the person added to it. The text can be
/// empty then.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn comment_with_files(
    app: AppHandle,
    url: String,
    body: String,
    files: Vec<Attached>,
) -> Result<Option<String>, String> {
    run_blocking(move || {
        let link = Link::parse(&url)?;
        check_body(&body)?;
        let files = files::find(&app, files)?;
        let missing = files::outcome(ask(&app, link.tracker, &link.host, |source| {
            source.comment_with_files(&link, &body, &files)
        }))?;
        files::forget(&link.id(), &files);
        Ok(missing)
    })
    .await
}

/// Where the account can create issues.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn issue_places(
    app: AppHandle,
    tracker: Tracker,
    host: String,
    folders: Vec<String>,
) -> Result<Vec<Place>, String> {
    run_blocking(move || {
        let repositories = repositories(tracker, &host, &folders);
        ask(&app, tracker, &host, |source| source.places(&repositories))
    })
    .await
}

/// What a place offers to start an issue from.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn issue_templates(
    app: AppHandle,
    tracker: Tracker,
    host: String,
    place: String,
) -> Result<Vec<Template>, String> {
    run_blocking(move || ask(&app, tracker, &host, |source| source.templates(&place))).await
}

/// Creates an issue, and answers its link.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_issue(
    app: AppHandle,
    tracker: Tracker,
    host: String,
    issue: NewIssue,
) -> Result<String, String> {
    run_blocking(move || {
        check_title(&issue.title)?;
        check_body(&issue.body)?;
        check_priority(issue.priority)?;
        check_days(&issue.start, &issue.due)?;
        ask(&app, tracker, &host, |source| source.create(&issue))
    })
    .await
}

async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The tracker didn't answer.".to_owned())?
}

fn check(change: &Change) -> Result<(), String> {
    match change {
        Change::Title { title } => check_title(title),
        Change::Body { body, .. } => check_body(body),
        Change::Comment { body } if body.trim().is_empty() => Err("Write a comment first.".into()),
        Change::Comment { body } => check_body(body),
        Change::Priority { level } => check_priority(*level),
        Change::Schedule { start, due, .. } => check_days(start, due),
        _ => Ok(()),
    }
}

fn check_title(title: &str) -> Result<(), String> {
    if title.trim().is_empty() {
        return Err("An issue needs a title.".into());
    }
    if title.chars().count() > LONGEST_TITLE || title.contains('\n') {
        return Err("That title is too long, or has several lines.".into());
    }
    Ok(())
}

fn check_body(body: &str) -> Result<(), String> {
    if body.len() > LONGEST_BODY {
        return Err("That text is too long for an issue.".into());
    }
    Ok(())
}

fn check_priority(level: Option<u8>) -> Result<(), String> {
    match level {
        None | Some(1..=4) => Ok(()),
        Some(_) => Err("That isn't a priority.".into()),
    }
}

fn check_days(start: &Option<Day>, due: &Option<Day>) -> Result<(), String> {
    for day in [start, due].into_iter().flatten() {
        let is_day =
            day.on.len() == 10 && chrono::NaiveDate::parse_from_str(&day.on, "%Y-%m-%d").is_ok();
        if !is_day {
            return Err("That isn't a day.".into());
        }
    }
    Ok(())
}

const CANT_READ_OLDER: &str = "The older comments couldn't be read. Refresh the page.";
const CHANGED_MEANWHILE: &str =
    "The description changed on the tracker while you were writing, so it wasn't saved.";

/// Fails when the description isn't the one an edit started from anymore.
fn check_unchanged(current: &str, expected: &str) -> Result<(), String> {
    if is_same_text(current, expected) {
        Ok(())
    } else {
        Err(CHANGED_MEANWHILE.into())
    }
}

/// The repositories of the folders that are on this host, each once.
fn repositories(tracker: Tracker, host: &str, folders: &[String]) -> Vec<String> {
    let wanted = match tracker {
        Tracker::Github => remote::Host::Github,
        Tracker::Gitlab => remote::Host::Gitlab,
        _ => return Vec::new(),
    };
    let mut found = Vec::new();
    for folder in folders {
        let Some((hostname, path)) = remote::read_remote(Path::new(folder))
            .as_deref()
            .and_then(remote::parse_remote)
        else {
            continue;
        };
        let is_here = hostname == host
            && (tracker == Tracker::Gitlab || remote::guess(&hostname, &path) == wanted);
        if is_here && link::is_path(&path) && !found.contains(&path) {
            found.push(path);
        }
        if found.len() == MAX_REPOSITORIES {
            break;
        }
    }
    found
}

/// The lists of an inbox before each issue is kept only in the first it fits.
struct Lists {
    login: String,
    notice: Option<String>,
    assigned: Vec<IssueSummary>,
    created: Vec<IssueSummary>,
    involved: Vec<IssueSummary>,
    others: Vec<IssueSummary>,
    closed: Vec<IssueSummary>,
}

impl Lists {
    fn into_inbox(self) -> IssueInbox {
        let mut seen = HashSet::new();
        let mut keep = |list: Vec<IssueSummary>| {
            let mut kept: Vec<_> = list
                .into_iter()
                .filter(|issue| seen.insert(issue.url.to_lowercase()))
                .collect();
            kept.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
            kept
        };
        IssueInbox {
            login: self.login,
            notice: self.notice,
            assigned: keep(self.assigned),
            created: keep(self.created),
            involved: keep(self.involved),
            others: keep(self.others),
            closed: keep(self.closed),
        }
    }
}

/// Runs reads at the same time. The first that failed is the answer.
fn all_of<T: Send>(name: &str, jobs: Vec<Job<Result<T, String>>>) -> Result<Vec<T>, String> {
    together(jobs)
        .into_iter()
        .map(|answer| answer.unwrap_or_else(|| Err(format!("{name} didn't answer."))))
        .collect()
}

/// A color as six hexadecimal digits, or none.
fn color(value: &Value) -> Option<String> {
    let color = value.as_str()?.trim_start_matches('#');
    (color.len() == 6 && color.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .then(|| color.to_ascii_lowercase())
}

/// Milliseconds as a number or a string, as a date the page reads.
fn from_millis(value: &Value) -> Option<String> {
    let millis = value.as_i64().or_else(|| value.as_str()?.parse().ok())?;
    let date = chrono::DateTime::from_timestamp_millis(millis)?;
    Some(date.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    pub(super) fn summary(url: &str, updated: &str) -> IssueSummary {
        IssueSummary {
            tracker: Tracker::Github,
            host: "github.com".into(),
            place: "me/app".into(),
            key: "1".into(),
            url: url.into(),
            title: "One".into(),
            author: None,
            state: State {
                category: Category::Open,
                name: "Open".into(),
                color: None,
            },
            created_at: updated.into(),
            updated_at: updated.into(),
            closed_at: None,
            assignees: vec![],
            labels: vec![],
            comment_count: None,
            priority: None,
            due_at: None,
        }
    }

    #[test]
    fn keeps_each_issue_in_its_first_list_latest_first() {
        let inbox = Lists {
            login: "me".into(),
            notice: None,
            assigned: vec![summary("u/1", "2026-01-01"), summary("u/2", "2026-02-01")],
            created: vec![summary("U/1", "2026-01-01"), summary("u/3", "2026-01-01")],
            involved: vec![],
            others: vec![summary("u/3", "2026-01-01")],
            closed: vec![],
        }
        .into_inbox();
        let urls = |list: &[IssueSummary]| list.iter().map(|i| i.url.clone()).collect::<Vec<_>>();
        assert_eq!(urls(&inbox.assigned), ["u/2", "u/1"]);
        assert_eq!(urls(&inbox.created), ["u/3"]);
        assert!(inbox.others.is_empty());
    }

    #[test]
    fn refuses_changes_that_say_nothing() {
        let check = |value: Value| check(&serde_json::from_value(value).unwrap());
        assert!(check(json!({"kind": "title", "title": " "})).is_err());
        assert!(check(json!({"kind": "comment", "body": "\n"})).is_err());
        assert!(check(json!({"kind": "priority", "level": 9})).is_err());
        assert!(check(json!({"kind": "priority", "level": null})).is_ok());
        assert!(check(json!({"kind": "body", "body": "", "expected": "x"})).is_ok());
        let due = |on: &str| check(json!({"kind": "schedule", "due": {"on": on, "at": 0}}));
        assert!(due("2026-05-04").is_ok());
        for wrong in ["P7D", "2026-13-01", "2026-5-4", ""] {
            assert!(due(wrong).is_err(), "{wrong}");
        }
    }

    #[test]
    fn counts_reactions_and_finds_mine() {
        let found = [
            (Emoji::Heart, false),
            (Emoji::ThumbsUp, false),
            (Emoji::Heart, true),
        ];
        let counted: Vec<_> = count_reactions(found.into_iter())
            .into_iter()
            .map(|one| (one.emoji, one.count, one.is_mine))
            .collect();
        assert_eq!(
            counted,
            [(Emoji::ThumbsUp, 1, false), (Emoji::Heart, 2, true)]
        );
    }

    #[test]
    fn a_description_that_changed_meanwhile_is_not_replaced() {
        assert!(check_unchanged("one\r\ntwo", "one\ntwo\n").is_ok());
        assert!(check_unchanged("one", "two").is_err());
    }

    #[test]
    fn reads_dates_and_colors() {
        assert_eq!(
            from_millis(&json!("1767225600000")).as_deref(),
            Some("2026-01-01T00:00:00.000Z")
        );
        assert_eq!(from_millis(&json!(null)), None);
        assert_eq!(color(&json!("#FF00aa")).as_deref(), Some("ff00aa"));
        assert_eq!(color(&json!("red; x")), None);
    }
}
