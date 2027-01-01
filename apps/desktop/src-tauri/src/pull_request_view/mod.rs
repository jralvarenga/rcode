//! The Pull requests page: the account's pull requests, one pull request's
//! conversation, checks and files, and its diff, on GitHub, GitLab, Bitbucket
//! Cloud, Origin and Azure DevOps. Every call goes through the host's own CLI (FR-PR-2),
//! which keeps its credentials to itself. Only `pull_request_edit` and
//! `pull_request_comment` write, and only what the person just asked for.
mod azure;
mod bitbucket;
mod github;
mod gitlab;
mod link;
mod origin;
pub(crate) mod self_hosted;
mod stack_rebase;

use crate::accounts;
use crate::app::{AppHandle, Channel};
use crate::cli::{environment, process};
use crate::comment_files::{self as files, Attached, Attaches, NewFile};
pub(crate) use link::Link;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex, atomic::AtomicBool},
    time::{Duration, Instant},
};

const TIMEOUT: Duration = Duration::from_secs(30);
/// Sending files takes as long as the connection needs.
const UPLOAD_TIMEOUT: Duration = Duration::from_secs(300);
/// How many pull requests each list of the page holds.
const LISTED: usize = 30;
const LISTED_CLOSED: usize = 50;
/// A diff past this is cut, so a vendored folder can't freeze the page.
const MAX_DIFF_BYTES: usize = 12 * 1024 * 1024;
/// What a CLI's answer is read up to. A diff one byte past the limit is cut.
pub(crate) const MAX_ANSWER_BYTES: usize = MAX_DIFF_BYTES + 1;

/// What looks like a secret, kept out of saved context and error messages.
pub(crate) static SENSITIVE_TEXT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"(?i)-----BEGIN |\bbearer\s+|\b(?:password|passwd|secret|token|credential|api[ _-]?key|",
        r"authorization|private[ _-]?key)\s*[:=]|\.env\b|\beyJ[\w-]+\.|",
        r"\b(?:gh[pousr]_|github_pat_|glpat-|sk-|AKIA|ASIA|xox[baprs]-)\w+|",
        r"[a-z0-9+/=_-]{28,}|://[^\s/]+@",
    ))
    .expect("valid context secret pattern")
});

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Host {
    Github,
    Gitlab,
    Bitbucket,
    Origin,
    Forgejo,
    BitbucketDataCenter,
    Azure,
}

impl Host {
    /// Its name, as the person reads it.
    fn name(self) -> &'static str {
        match self {
            Self::Github => "GitHub",
            Self::Gitlab => "GitLab",
            Self::Bitbucket => "Bitbucket",
            Self::Origin => "Origin",
            Self::Forgejo => "Forgejo / Gitea",
            Self::BitbucketDataCenter => "Bitbucket Data Center",
            Self::Azure => "Azure DevOps",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    /// The handle or name a person reads.
    pub(super) login: String,
    /// What a change names this person by when it isn't `login`: a Bitbucket
    /// uuid, an Origin user, group or bot id. `None` on GitHub and GitLab.
    pub(super) id: Option<String>,
    pub(super) avatar_url: Option<String>,
    pub(super) is_bot: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestSummary {
    pub(super) host: Host,
    pub(super) number: i64,
    pub(super) title: String,
    pub(super) url: String,
    pub(super) state: &'static str,
    pub(super) repository: String,
    pub(super) author: Option<Person>,
    /// Kept with the list so opening one shows it at once.
    pub(super) body: String,
    pub(super) created_at: String,
    pub(super) updated_at: String,
    pub(super) merged_at: Option<String>,
    pub(super) closed_at: Option<String>,
    /// `None` when the host's list doesn't say, so none is shown instead of 0.
    pub(super) additions: Option<i64>,
    pub(super) deletions: Option<i64>,
    pub(super) changed_files: Option<i64>,
    pub(super) base_ref: String,
    pub(super) head_ref: String,
    pub(super) head_sha: String,
    /// Whether its branch is in a fork, whose names say nothing about stacks.
    pub(super) is_fork: bool,
    /// GitHub's review decision, lowercased: `approved`, `changes_requested`
    /// or `review_required`.
    pub(super) review_decision: Option<String>,
    /// `mergeable`, `conflicting`, or `unknown` while the host works it out.
    pub(super) mergeable: Option<String>,
    /// `passing`, `failing` or `pending`, when the last commit has checks.
    pub(super) checks: Option<&'static str>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestInbox {
    /// The account's login, as `account_status` says it.
    pub(super) login: String,
    /// Why the lists can't be complete, when they can't.
    pub(super) notice: Option<String>,
    /// Those that wait for this account's review.
    pub(super) review: Vec<PullRequestSummary>,
    pub(super) mine: Vec<PullRequestSummary>,
    pub(super) assigned: Vec<PullRequestSummary>,
    /// Those it reviewed, commented on or was mentioned in, and those of the
    /// repositories it watches.
    pub(super) watching: Vec<PullRequestSummary>,
    /// Merged and closed ones it opened, was assigned or took part in.
    pub(super) closed: Vec<PullRequestSummary>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pub(super) name: String,
    pub(super) workflow: Option<String>,
    pub(super) status: &'static str,
    pub(super) url: Option<String>,
    pub(super) started_at: Option<String>,
    pub(super) completed_at: Option<String>,
    /// Whether the base branch's rules ask for it before a merge.
    pub(super) is_required: bool,
    /// Whether the host keeps a log of it that rcode can read and re-run.
    pub(super) has_log: bool,
}

/// What it takes to merge it, as the host sees it for this account.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Merging {
    /// GitHub's `mergeStateStatus`, lowercased, which every host maps into:
    /// `clean`, `unstable`, `blocked`, `behind`, `dirty`, `draft`, `unknown`,
    /// and `unverified` where rcode can't read the rules and the host decides
    /// when it's asked to merge.
    pub(super) status: String,
    /// The ways the host, the repository and the branch's rules allow.
    pub(super) methods: Vec<Method>,
    pub(super) default_method: Option<Method>,
    pub(super) required_approvals: i64,
    /// Whether this account can merge into the repository at all.
    pub(super) can_merge: bool,
    /// Whether it may merge past the branch's rules. Only when the host says.
    pub(super) can_bypass: bool,
    /// The merge waiting for its checks and reviews, when one is on.
    pub(super) auto_merge: Option<AutoMerge>,
    /// Whether this account may turn auto-merge on, and off once it's on.
    pub(super) can_auto_merge: bool,
    pub(super) can_cancel_auto_merge: bool,
}

/// A merge the host makes on its own once the rules are met.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutoMerge {
    pub(super) method: Option<Method>,
    pub(super) by: Option<Person>,
    pub(super) at: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Method {
    Merge,
    Squash,
    Rebase,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub(super) sha: String,
    pub(super) headline: String,
    pub(super) at: String,
    pub(super) author: Person,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reviewer {
    pub(super) person: Person,
    /// `approved`, `changes_requested`, `commented`, `dismissed` or `requested`.
    pub(super) state: String,
    /// Who is in it, when it's a team. The first 30.
    pub(super) members: Vec<Person>,
    /// How many people the team has past those.
    pub(super) more_members: usize,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub(super) id: String,
    /// `comment` or `review`.
    pub(super) kind: &'static str,
    pub(super) person: Option<Person>,
    /// A review's state, lowercased.
    pub(super) state: Option<String>,
    pub(super) body: String,
    pub(super) at: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadComment {
    pub(super) id: String,
    pub(super) person: Option<Person>,
    pub(super) body: String,
    pub(super) at: String,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub(super) id: String,
    pub(super) path: String,
    pub(super) line: Option<i64>,
    /// `additions` for the new file's side, `deletions` for the old one's.
    pub(super) side: &'static str,
    pub(super) resolved: bool,
    pub(super) outdated: bool,
    /// Whether this account may answer it, and say it's resolved or not.
    pub(super) can_reply: bool,
    pub(super) can_resolve: bool,
    pub(super) comment_count: usize,
    pub(super) comments: Vec<ThreadComment>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    pub(super) name: String,
    /// A hex color, without the `#`.
    pub(super) color: String,
}

/// The pull request whose branch this one is based on, when it's stacked.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StackedOn {
    pub(super) number: i64,
    pub(super) title: String,
    pub(super) url: String,
    pub(super) state: &'static str,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub(super) path: String,
    pub(super) additions: i64,
    pub(super) deletions: i64,
    /// GitHub's change type, lowercased: `added`, `modified`, `deleted`…
    pub(super) change: String,
    /// Whether this account marked it as viewed, on hosts that keep it:
    /// `viewed`, `unviewed`, or `dismissed` when it changed since.
    pub(super) viewed: Option<&'static str>,
}

/// What the host can do at all. Whether this account may is `can_*`.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Supports {
    pub(super) labels: bool,
    pub(super) assignees: bool,
    pub(super) reviewers: bool,
    pub(super) drafts: bool,
    pub(super) reopen: bool,
    pub(super) approve: bool,
    pub(super) request_changes: bool,
    pub(super) comment: bool,
    /// Asking cubic for a review, which only answers on GitHub.
    pub(super) cubic: bool,
    /// How comments on lines get there.
    pub(super) line_comments: LineComments,
    /// Whether one of them can be about several lines.
    pub(super) line_ranges: bool,
    /// Reading a failed check's log, and running checks again.
    pub(super) check_logs: bool,
    pub(super) rerun: bool,
    /// Merging on its own once the rules are met.
    pub(super) auto_merge: bool,
    /// Whether the host keeps which files this account viewed. Where it
    /// doesn't, rcode keeps it on this computer.
    pub(super) viewed_files: bool,
}

/// Whether a host takes a review's line comments in one call.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LineComments {
    /// With the review, all or none.
    Together,
    /// Each in a call of its own, before the review.
    Apart,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestDetail {
    pub(super) host: Host,
    pub(super) number: i64,
    pub(super) title: String,
    pub(super) url: String,
    pub(super) state: &'static str,
    pub(super) body: String,
    pub(super) repository: String,
    pub(super) author: Option<Person>,
    pub(super) created_at: String,
    pub(super) updated_at: String,
    pub(super) merged_at: Option<String>,
    pub(super) closed_at: Option<String>,
    /// `None` when the host doesn't count lines.
    pub(super) additions: Option<i64>,
    pub(super) deletions: Option<i64>,
    pub(super) changed_files: i64,
    pub(super) base_ref: String,
    pub(super) head_ref: String,
    pub(super) head_sha: String,
    pub(super) review_decision: Option<String>,
    pub(super) mergeable: Option<String>,
    pub(super) merging: Merging,
    pub(super) commit_count: i64,
    pub(super) commits: Vec<Commit>,
    pub(super) checks: Vec<Check>,
    pub(super) reviewers: Vec<Reviewer>,
    pub(super) timeline: Vec<Event>,
    pub(super) threads: Vec<Thread>,
    pub(super) files: Vec<ChangedFile>,
    pub(super) labels: Vec<Label>,
    pub(super) assignees: Vec<Person>,
    /// The repository's default branch, the bottom of any stack.
    pub(super) trunk: Option<String>,
    pub(super) stacked_on: Option<StackedOn>,
    pub(super) supports: Supports,
    /// Whether this account may comment, and what files it may send with it.
    pub(super) can_comment: bool,
    pub(super) attaches: Attaches,
    /// Whether this account may change the title and description.
    pub(super) can_edit: bool,
    /// Whether it may close it, or reopen it once it's closed.
    pub(super) can_close: bool,
    pub(super) can_reopen: bool,
    /// Whether it may change reviewers, labels and assignees.
    pub(super) can_manage: bool,
    /// Whether this account opened it.
    pub(super) is_mine: bool,
    /// Whether it may run its checks again.
    pub(super) can_rerun: bool,
}

/// Who can review or be assigned, and the labels the repository has.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestChoices {
    pub(super) people: Vec<Person>,
    pub(super) labels: Vec<Label>,
}

/// The only things rcode changes on a host. Each is one click of the person.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Change {
    /// `expected` is the description the person started from.
    Body {
        body: String,
        expected: String,
    },
    Label {
        name: String,
        add: bool,
    },
    /// `login` is the person's `id` when it has one, else its `login`.
    Assignee {
        login: String,
        add: bool,
    },
    /// Adding one who already reviewed asks for another review.
    Reviewer {
        login: String,
        add: bool,
    },
    /// cubic isn't a reviewer GitHub can ask, but it answers a mention.
    AskCubic,
    /// `commit` is the one the person was looking at, so an approval never
    /// covers what was pushed since.
    Review {
        verdict: Verdict,
        body: String,
        commit: String,
        /// Only where the host takes them `Together`.
        #[serde(default)]
        comments: Vec<LineComment>,
    },
    /// Says something about all of it, open or not.
    Comment {
        body: String,
    },
    /// One line comment of a review, where the host takes them `Apart`.
    LineComment {
        comment: LineComment,
        commit: String,
    },
    /// Answers a conversation on a line.
    Reply {
        thread: String,
        body: String,
    },
    /// Says a conversation is resolved, or takes that back.
    Resolve {
        thread: String,
        on: bool,
    },
    /// Turns it into a draft, or says it's ready for review.
    Draft {
        on: bool,
    },
    /// Closes it without merging, or opens it again.
    Close {
        on: bool,
    },
    /// Merges `commit`, the head the person was looking at. A rule is only
    /// ever passed with `bypass`, where the host lets this account past.
    Merge {
        method: Method,
        commit: String,
        bypass: bool,
    },
}

/// What `pull_request_edit` takes: a change every host has, or one of the
/// few only some have, as their `Supports` say.
#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum Edit {
    Extra(Extra),
    Change(Change),
}

/// Changes only some hosts make. Each is one click of the person, or a tool
/// call the person allowed.
#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Extra {
    /// Runs the failed checks of its head again, or the one named.
    Rerun {
        #[serde(default)]
        check: Option<String>,
    },
    /// Turns auto-merge on for `commit`, the head the person saw, or off.
    AutoMerge {
        on: bool,
        #[serde(default)]
        method: Option<Method>,
        #[serde(default)]
        commit: Option<String>,
    },
    /// Marks a file as viewed, or takes that back.
    Viewed { path: String, on: bool },
}

/// The log of a check, cut to what says why it failed.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckLog {
    pub(super) name: String,
    pub(super) url: Option<String>,
    /// The steps that failed, in their order.
    pub(super) failed_steps: Vec<String>,
    /// Its error lines and its last lines, without colors or timestamps.
    pub(super) log: Option<String>,
    /// Whether lines were left out.
    pub(super) is_cut: bool,
    /// Why there is no log, or what to know about it.
    pub(super) detail: Option<String>,
}

/// A comment the person wrote on lines of the diff.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineComment {
    pub(super) path: String,
    /// What the file was called before, when it was renamed.
    pub(super) old_path: Option<String>,
    pub(super) body: String,
    /// The first line, when there are several.
    pub(super) start: Option<Position>,
    pub(super) end: Position,
}

/// A line of the diff, by its number in each version of the file. A line that
/// is only in one has the number the next line has in the other.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Position {
    pub(super) kind: LineKind,
    pub(super) old: u32,
    pub(super) new: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LineKind {
    Context,
    Added,
    Removed,
}

impl Position {
    /// Its number on the side it's commented on, the new one if it can be.
    fn line(self) -> u32 {
        match self.kind {
            LineKind::Removed => self.old,
            LineKind::Context | LineKind::Added => self.new,
        }
    }

    fn is_removed(self) -> bool {
        self.kind == LineKind::Removed
    }
}

impl LineComment {
    /// Its text, once it's known to say something about a line.
    fn checked(&self) -> Result<&str, String> {
        let body = self.body.trim();
        if body.is_empty() {
            return Err("Write something first.".into());
        }
        let lines = [self.start, Some(self.end)];
        if self.path.is_empty() || lines.into_iter().flatten().any(|at| at.line() == 0) {
            return Err("That isn't a line of the diff.".into());
        }
        Ok(body)
    }

    /// The first line, unless it's also the last one.
    fn first(&self) -> Option<Position> {
        self.start.filter(|start| *start != self.end)
    }
}

/// An answer's text, once it says something.
fn reply_text(body: &str) -> Result<&str, String> {
    let body = body.trim();
    if body.is_empty() {
        Err("Write something first.".into())
    } else {
        Ok(body)
    }
}

/// Said when a review comes with line comments its host takes one by one.
const COMMENTS_GO_APART: &str = "Line comments are sent before the review.";
/// Said when a line comment comes without the review its host wants it in.
const COMMENTS_GO_TOGETHER: &str = "Line comments are sent with the review.";

#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Verdict {
    Approve,
    Comment,
    RequestChanges,
}

/// The pull requests one account has something to do with, each in the first
/// list it fits and the latest first. `hostname` is the account's instance.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_inbox(
    host: Host,
    hostname: String,
) -> Result<PullRequestInbox, String> {
    match host {
        Host::Github => github::read_inbox().await,
        Host::Gitlab => run_blocking(host, move || gitlab::inbox(&hostname)).await,
        Host::Bitbucket => run_blocking(host, move || bitbucket::inbox(&hostname)).await,
        Host::Origin => run_blocking(host, origin::inbox).await,
        Host::Forgejo | Host::BitbucketDataCenter => {
            run_blocking(host, move || {
                use crate::cli::self_hosted::Kind;
                let kind = if host == Host::Forgejo {
                    Kind::Forge
                } else {
                    Kind::DataCenter
                };
                self_hosted::inbox(kind, &hostname)
            })
            .await
        }
        Host::Azure => run_blocking(host, move || azure::inbox(&hostname)).await,
    }
}

/// What the list knows about one pull request, for one opened from elsewhere:
/// enough to show it while the rest is read, in half the time.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_preview(
    url: String,
) -> Result<PullRequestSummary, String> {
    let link = parse_link(&url).await?;
    match link {
        Link::Github(_) => github::read_preview(url).await,
        link => run_blocking(link.host(), move || dispatch_preview(&link)).await,
    }
}

fn dispatch_preview(link: &Link) -> Result<PullRequestSummary, String> {
    match link {
        Link::Github(_) => unreachable!("read on its own"),
        Link::Gitlab(link) => gitlab::preview(link),
        Link::Bitbucket(link) => bitbucket::preview(link),
        Link::Origin(link) => origin::preview(link),
        Link::SelfHosted(link) => self_hosted::preview(link),
        Link::Azure(link) => azure::preview(link),
    }
}

/// One pull request, with its conversation, checks, commits and files. The
/// slow parts are requests of their own, at the same time as the rest.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_detail(url: String) -> Result<PullRequestDetail, String> {
    let link = parse_link(&url).await?;
    match link {
        Link::Github(_) => github::read_detail(url).await,
        link => run_blocking(link.host(), move || dispatch_detail(&link)).await,
    }
}

fn dispatch_detail(link: &Link) -> Result<PullRequestDetail, String> {
    match link {
        Link::Github(_) => unreachable!("read on its own"),
        Link::Gitlab(link) => gitlab::detail(link),
        Link::Bitbucket(link) => bitbucket::detail(link),
        Link::Origin(link) => origin::detail(link),
        Link::SelfHosted(link) => self_hosted::detail(link),
        Link::Azure(link) => azure::detail(link),
    }
}

/// The pull request's whole diff, as one unified patch.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_diff(url: String) -> Result<String, String> {
    let link = parse_link(&url).await?;
    run_blocking(link.host(), move || match &link {
        Link::Github(link) => github::diff(link),
        Link::Gitlab(link) => gitlab::diff(link),
        Link::Bitbucket(link) => bitbucket::diff(link),
        Link::Origin(link) => origin::diff(link),
        Link::SelfHosted(link) => self_hosted::diff(link),
        Link::Azure(link) => azure::diff(link),
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_choices(url: String) -> Result<PullRequestChoices, String> {
    let link = parse_link(&url).await?;
    run_blocking(link.host(), move || match &link {
        Link::Github(link) => github::choices(link),
        Link::Gitlab(link) => gitlab::choices(link),
        Link::Bitbucket(link) => bitbucket::choices(link),
        Link::Origin(link) => origin::choices(link),
        Link::SelfHosted(_) => Err("This host has no choices for that action.".into()),
        Link::Azure(link) => azure::choices(link),
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_edit(url: String, change: Edit) -> Result<(), String> {
    let link = parse_link(&url).await?;
    let change = match change {
        Edit::Change(change) => change,
        Edit::Extra(extra) => {
            return run_blocking(link.host(), move || match &link {
                Link::Github(link) => github::edit_extra(link, &extra),
                Link::Azure(link) => azure::edit_extra(link, &extra),
                link => Err(format!(
                    "rcode can't do that on {} yet.",
                    link.host().name()
                )),
            })
            .await;
        }
    };
    run_blocking(link.host(), move || match &link {
        Link::Github(link) => github::edit(link, &change),
        Link::Gitlab(link) => gitlab::edit(link, &change),
        Link::Bitbucket(link) => bitbucket::edit(link, &change),
        Link::Origin(link) => origin::edit(link, &change),
        Link::SelfHosted(link) => self_hosted::edit(link, &change),
        Link::Azure(link) => azure::edit(link, &change),
    })
    .await
}

/// Comments with files, on the hosts whose `attaches` says they can. The text
/// can be empty then, except on Bitbucket.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_comment(
    app: AppHandle,
    url: String,
    body: String,
    files: Vec<Attached>,
) -> Result<Option<String>, String> {
    let link = parse_link(&url).await?;
    run_blocking(link.host(), move || {
        let files = files::find(&app, files)?;
        let sent = match &link {
            Link::Github(link) => github::comment_with_files(link, &body, &files),
            Link::Gitlab(link) => gitlab::comment_with_files(link, &url, &body, &files),
            Link::Bitbucket(link) => bitbucket::comment_with_files(link, &body, &files),
            Link::Origin(link) => origin::comment_with_files(link, &body, &files),
            Link::SelfHosted(link) => self_hosted::comment_with_files(link, &url, &body, &files),
            Link::Azure(_) => Err(CANT_ATTACH.into()),
        };
        let missing = files::outcome(sent)?;
        files::forget(&url, &files);
        Ok(missing)
    })
    .await
}

const CANT_ATTACH: &str = "rcode can't attach files there.";

/// The arguments that attach `files`, one flag for each.
fn attach_args(flag: &str, files: &[NewFile]) -> impl Iterator<Item = String> {
    files
        .iter()
        .map(move |file| format!("{flag}={}", file.path.display()))
}

/// The most lines of a log's end that are kept.
const MAX_LOG_LINES: usize = 2000;
/// The lines kept when nobody says how many.
const LOG_LINES: usize = 200;
/// Keeps one minified or progress-bar line from filling an agent's context.
const MAX_LOG_CHARS: usize = 32_000;
/// The most error lines from before a log's end that are kept.
const MAX_LOG_ERRORS: usize = 20;

/// Only one stack is merged or rebased at a time, so two never race.
static STACK_WORK: Mutex<()> = Mutex::new(());

fn github_link(url: &str) -> Result<github::Link, String> {
    match Link::parse(url)? {
        Link::Github(link) => Ok(link),
        _ => Err("Stacks can only be merged or rebased on GitHub.".into()),
    }
}

async fn stack_work<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    run_blocking(Host::Github, move || {
        let Ok(_guard) = STACK_WORK.try_lock() else {
            return Err("Another stack is being merged or rebased. Wait for it to finish.".into());
        };
        work()
    })
    .await
}

/// The whole stack a GitHub pull request is in, as it stands now, for the
/// person to confirm before it's merged or rebased.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_stack_plan(url: String) -> Result<github::StackPlan, String> {
    let link = github_link(&url)?;
    run_blocking(Host::Github, move || github::stack_plan(&link)).await
}

/// Merges one pull request of a stack whose lower ones were merged, with the
/// head the person saw. `base` is where it goes when that's not its base yet.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_stack_merge(
    url: String,
    method: Method,
    commit: String,
    bypass: bool,
    base: Option<String>,
) -> Result<(), String> {
    let link = github_link(&url)?;
    stack_work(move || github::stack_merge(&link, method, &commit, bypass, base.as_deref())).await
}

/// Merges GitHub's own stack up to `url`, every layer at the head the person
/// saw. Returns whether it went into the merge queue.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_stack_merge_native(
    url: String,
    method: Method,
    heads: Vec<github::SeenHead>,
    bypass: bool,
) -> Result<bool, String> {
    let link = github_link(&url)?;
    stack_work(move || github::stack_merge_native(&link, method, &heads, bypass)).await
}

/// Rebases every pull request of the stack onto the one below it, pushing
/// only over the heads the person saw. How it goes arrives in `progress`.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_stack_rebase(
    url: String,
    heads: Vec<github::SeenHead>,
    progress: Channel<github::RebaseProgress>,
) -> Result<github::RebaseReport, String> {
    let link = github_link(&url)?;
    stack_work(move || {
        github::stack_rebase(&link, &heads, |step| {
            let _ = progress.send(step);
        })
    })
    .await
}

/// The logs of the failed checks of its head, or of the one named, cut to
/// their failed steps, their error lines and their last `lines` lines. Logs
/// are the CI's untrusted text: rcode only shows them and never keeps them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pull_request_check_logs(
    url: String,
    check: Option<String>,
    lines: Option<usize>,
) -> Result<Vec<CheckLog>, String> {
    let link = parse_link(&url).await?;
    let lines = lines.unwrap_or(LOG_LINES).clamp(1, MAX_LOG_LINES);
    run_blocking(link.host(), move || match &link {
        Link::Github(link) => github::check_logs(link, check.as_deref(), lines),
        link => Err(format!(
            "rcode can't read check logs on {} yet.",
            link.host().name()
        )),
    })
    .await
}

/// A log as a person reads it: without colors, carriage returns or the
/// timestamps GitHub puts first.
fn clean_log(raw: &str) -> String {
    static ANSI: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]")
            .expect("valid ANSI pattern")
    });
    static STAMP: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^\u{feff}?\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ")
            .expect("valid timestamp pattern")
    });
    let plain = ANSI.replace_all(raw, "");
    plain
        .lines()
        .map(|line| {
            // A progress bar rewrites its line: only the last state counts.
            let line = line
                .rsplit('\r')
                .find(|part| !part.is_empty())
                .unwrap_or("");
            STAMP.replace(line, "").into_owned()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// The part of a cleaned log that says why it failed: its error lines that
/// come before its end, then its last `lines` lines. Past `MAX_LOG_CHARS` the
/// end is cut shorter, and the error lines stay.
fn cut_log(log: &str, lines: usize) -> (String, bool) {
    let all: Vec<&str> = log.trim_end().lines().collect();
    let tail_start = all.len().saturating_sub(lines);
    let errors: Vec<&str> = all[..tail_start]
        .iter()
        .filter(|line| line.starts_with("##[error]"))
        .copied()
        .collect();
    let mut head = errors[errors.len().saturating_sub(MAX_LOG_ERRORS)..].join("\n");
    if !head.is_empty() {
        head = head.chars().take(MAX_LOG_CHARS / 4).collect();
        head.push_str("\n…\n");
    }
    let tail = all[tail_start..].join("\n");
    let room = MAX_LOG_CHARS - head.chars().count();
    let over = tail.chars().count().saturating_sub(room);
    let is_cut = tail_start > 0 || over > 0;
    (head + &tail.chars().skip(over).collect::<String>(), is_cut)
}

/// Reads a link off the async threads: a self-hosted one can ask gt or bkt
/// which servers they know.
async fn parse_link(url: &str) -> Result<Link, String> {
    let url = url.to_owned();
    crate::app::async_runtime::spawn_blocking(move || Link::parse(&url))
        .await
        .map_err(|_| "rcode couldn't read that link.".to_owned())?
}

async fn run_blocking<T: Send + 'static>(
    host: Host,
    read: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(read)
        .await
        .map_err(|_| format!("{} didn't answer.", host.name()))?
}

/// One read run at the same time as others.
pub(crate) type Job<'a, T> = Box<dyn FnOnce() -> T + Send + 'a>;

/// Runs each read at the same time, and answers in their order. One that
/// panicked reads as `host` not answering.
fn read_all<'a>(
    host: Host,
    jobs: Vec<Job<'a, Result<Value, String>>>,
) -> Vec<Result<Value, String>> {
    together(jobs)
        .into_iter()
        .map(|answer| answer.unwrap_or_else(|| Err(format!("{} didn't answer.", host.name()))))
        .collect()
}

/// Runs each job at the same time, and answers in their order.
pub(crate) fn together<'a, T: Send>(jobs: Vec<Job<'a, T>>) -> Vec<Option<T>> {
    std::thread::scope(|scope| {
        let handles: Vec<_> = jobs.into_iter().map(|job| scope.spawn(job)).collect();
        handles
            .into_iter()
            .map(|handle| handle.join().ok())
            .collect()
    })
}

/// Runs `work` on each item, at most `limit` at a time, in their order.
fn bounded<I: Sync, T: Send>(
    items: &[I],
    limit: usize,
    work: impl Fn(&I) -> T + Sync,
) -> Vec<Option<T>> {
    let work = &work;
    items
        .chunks(limit.max(1))
        .flat_map(|chunk| {
            together(
                chunk
                    .iter()
                    .map(|item| Box::new(move || work(item)) as Job<T>)
                    .collect(),
            )
        })
        .collect()
}

/// A host's CLI, and how its failures read.
#[derive(Clone, Copy)]
pub(crate) struct Cli {
    pub(super) binary: &'static str,
    pub(super) host: Host,
}

/// Runs a command with `input`, which ends there: a CLI reads all of it before
/// it sends anything.
fn feed(command: std::process::Command, input: Option<&str>) -> Option<process::Capture> {
    feed_for(TIMEOUT, command, input)
}

fn feed_for(
    timeout: Duration,
    command: std::process::Command,
    input: Option<&str>,
) -> Option<process::Capture> {
    process::run_with_stdout_limit(
        command,
        timeout,
        &AtomicBool::new(false),
        input,
        MAX_ANSWER_BYTES,
        |_, _, stdin| {
            stdin.take();
            false
        },
    )
}

impl Cli {
    /// Runs the CLI from the home folder, so it never takes a repository from
    /// the current folder, and feeds it `input` when there is some.
    fn run(&self, args: &[String], input: Option<&str>) -> Result<process::Capture, String> {
        self.run_for(TIMEOUT, args, input)
    }

    fn run_for(
        &self,
        timeout: Duration,
        args: &[String],
        input: Option<&str>,
    ) -> Result<process::Capture, String> {
        let env = environment::get(false);
        let name = self.host.name();
        let path = env
            .resolve(self.binary)
            .ok_or_else(|| format!("{name}'s CLI ({}) isn't installed.", self.binary))?;
        let mut command = env.command(&path);
        command
            .env("GH_PROMPT_DISABLED", "1")
            .env("NO_PROMPT", "1")
            .env("NO_COLOR", "1")
            .args(args);
        if let Some(home) = std::env::var_os("HOME") {
            command.current_dir(home);
        }
        feed_for(timeout, command, input).ok_or_else(|| format!("{name}'s CLI couldn't start."))
    }

    /// Reads something, and says why it couldn't.
    pub(crate) fn read(&self, args: &[String]) -> Result<String, String> {
        self.read_bytes(args)
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    }

    /// Reads something that isn't text, such as a picture.
    pub(crate) fn read_bytes(&self, args: &[String]) -> Result<Vec<u8>, String> {
        let result = self.run(args, None)?;
        if result.success() {
            return Ok(result.stdout);
        }
        Err(failure(
            self.host,
            result.status.is_none(),
            &result.combined(),
        ))
    }

    pub(crate) fn read_json(&self, args: &[String]) -> Result<Value, String> {
        let text = self.read(args)?;
        serde_json::from_str(&text).map_err(|_| format!("{} couldn't be read.", self.host.name()))
    }

    /// Makes one change, and says in the host's words why it wasn't made.
    pub(crate) fn write(&self, args: &[String], input: Option<&str>) -> Result<String, String> {
        self.written(self.run(args, input)?)
    }

    /// Makes a change that sends a file, which takes longer than most.
    pub(crate) fn write_slowly(
        &self,
        args: &[String],
        timeout: Duration,
    ) -> Result<String, String> {
        self.written(self.run_for(timeout, args, None)?)
    }

    fn written(&self, result: process::Capture) -> Result<String, String> {
        if result.success() {
            return Ok(result.text());
        }
        Err(write_failure(
            self.host,
            result.status.is_none(),
            &result.combined(),
        ))
    }

    /// Runs a command that sends files, which can take minutes.
    pub(crate) fn upload(&self, args: &[String], input: Option<&str>) -> Result<String, String> {
        let result = self.run_for(UPLOAD_TIMEOUT, args, input)?;
        if result.success() {
            return Ok(result.text());
        }
        Err(upload_failure(
            self,
            result.status.is_none(),
            &result.combined(),
        ))
    }
}

/// Why files weren't sent, for what the CLIs only say in words of their own.
fn upload_failure(cli: &Cli, timed_out: bool, output: &str) -> String {
    let name = cli.host.name();
    let lower = output.to_lowercase();
    if lower.contains("unknown flag") || lower.contains("unknown command") {
        format!("Update {name}'s CLI ({}) to attach files.", cli.binary)
    } else if lower.contains("#issuecomment-") {
        // `gh` sends the comment with the files it could upload.
        format!("{}{name} didn't take every file.", files::PARTLY_SENT)
    } else if cli.host == Host::Bitbucket && lower.contains("outcome unknown") {
        "Bitbucket's answer got lost. Look if the comment is there before trying again.".into()
    } else if cli.host == Host::Bitbucket
        && ["402", "403", "404"]
            .iter()
            .any(|status| lower.contains(&format!("rejected: {status}")))
        && !lower.contains("comment rejected")
    {
        // `bkt` keeps them in the repository's Downloads.
        "Bitbucket didn't take the images. They go to the repository's Downloads, which needs write access and a paid plan.".into()
    } else if lower.contains("write access") {
        format!("{name} only takes files from people who can write to the repository.")
    } else if lower.contains("authentication type") {
        format!(
            "{name} doesn't take files with the way you signed in to {}.",
            cli.binary
        )
    } else if lower.contains("must be at most")
        || lower.contains("http 413")
        || lower.contains("rejected: 413")
        || lower.contains("413 request")
        || lower.contains("413 payload")
    {
        format!("A file is larger than {name} takes.")
    } else if lower.contains("http 429") || lower.contains("rejected: 429") {
        format!("{name} asked rcode to slow down. Try again in a minute.")
    } else {
        write_failure(cli.host, timed_out, output)
    }
}

/// Says why a read failed, and only sends a missing login to Settings.
fn failure(host: Host, timed_out: bool, output: &str) -> String {
    let name = host.name();
    if timed_out {
        return format!("{name} took too long to answer.");
    }
    let lower = output.to_lowercase();
    if is_signed_out(&lower) {
        format!("Sign in to {name} in Settings → Accounts.")
    } else if lower.contains("http 404")
        || lower.contains("404 not found")
        || lower.contains("could not resolve to")
        || lower.contains("\"not_found\"")
        || lower.contains("notfound")
    {
        format!("{name} doesn't know that pull request, or this account can't see it.")
    } else if lower.contains("http 429") || lower.contains("rate limit") {
        format!("{name} asked rcode to slow down. Try again in a minute.")
    } else if lower.contains("http 406") {
        format!("It changes too much for {name} to send its diff. Open it on {name} instead.")
    } else {
        format!("Couldn't read {name}. Try again in a moment.")
    }
}

fn is_signed_out(lower: &str) -> bool {
    [
        "gh auth login",
        "glab auth login",
        "bkt auth login",
        "origin auth login",
        "not logged in",
        "not authenticated",
        "http 401",
        "401 unauthorized",
        "bad credentials",
        "credentials for host",
        "unauthenticated",
    ]
    .iter()
    .any(|sign| lower.contains(sign))
}

/// Why a change wasn't made, in the host's words when it gives them.
fn write_failure(host: Host, timed_out: bool, output: &str) -> String {
    let name = host.name();
    if timed_out {
        return format!("{name} took too long to answer. The change may have been made.");
    }
    if is_signed_out(&output.to_lowercase()) {
        return failure(host, false, output);
    }
    match host_reason(output) {
        Some(reason) => format!(
            "{name} didn't accept that: {}.",
            reason.trim_end_matches('.')
        ),
        None => format!("Couldn't change it on {name}. Try again in a moment."),
    }
}

/// The message a host's JSON error carries, short, and only when it looks
/// like words rather than something secret.
fn host_reason(output: &str) -> Option<String> {
    let found = output.lines().find_map(|line| {
        let start = line.find('{')?;
        let value: Value = serde_json::from_str(&line[start..]).ok()?;
        reason_of(&value)
    })?;
    let found = found.split_whitespace().collect::<Vec<_>>().join(" ");
    if found.is_empty() || SENSITIVE_TEXT.is_match(&found) {
        return None;
    }
    Some(match found.char_indices().nth(200) {
        Some((end, _)) => format!("{}…", &found[..end]),
        None => found,
    })
}

fn reason_of(value: &Value) -> Option<String> {
    let message = |value: &Value| -> Option<String> {
        match value {
            Value::String(text) => Some(text.clone()),
            // GitLab names the field: `{"message": {"title": ["is too long"]}}`.
            Value::Object(fields) => Some(
                fields
                    .iter()
                    .map(|(field, problem)| match problem {
                        Value::Array(list) => format!(
                            "{field} {}",
                            list.iter()
                                .filter_map(Value::as_str)
                                .collect::<Vec<_>>()
                                .join(", ")
                        ),
                        problem => format!("{field} {}", problem.as_str().unwrap_or_default()),
                    })
                    .collect::<Vec<_>>()
                    .join("; "),
            ),
            Value::Array(list) => Some(
                list.iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join("; "),
            ),
            _ => None,
        }
    };
    message(&value["error"]["message"])
        .or_else(|| message(&value["message"]))
        .or_else(|| value["error"].as_str().map(str::to_owned))
        .filter(|text| !text.trim().is_empty())
}

/// Cuts a diff past the limit at the last file that fits whole.
fn cut_diff(mut diff: String) -> Result<String, String> {
    if diff.len() > MAX_DIFF_BYTES {
        let boundary = diff.floor_char_boundary(MAX_DIFF_BYTES);
        let end = diff[..boundary]
            .rfind("\ndiff --git ")
            .ok_or("The first file exceeds the diff size limit.")?;
        diff.truncate(end + 1);
    }
    Ok(diff)
}

/// Lines added and removed in a patch, one file's hunks or a whole diff. Only
/// lines inside a hunk count, so a removed line that read `-- x` still does.
fn count_lines(patch: &str) -> (i64, i64) {
    let mut in_hunk = false;
    patch.lines().fold((0, 0), |(added, removed), line| {
        if line.starts_with("diff --git ") {
            in_hunk = false;
        } else if line.starts_with("@@") {
            in_hunk = true;
        } else if in_hunk && line.starts_with('+') {
            return (added + 1, removed);
        } else if in_hunk && line.starts_with('-') {
            return (added, removed + 1);
        }
        (added, removed)
    })
}

/// Hosts turn line ends into `\r\n` when a text is written on their site.
pub(crate) fn is_same_text(a: &str, b: &str) -> bool {
    a.replace("\r\n", "\n").trim_end() == b.replace("\r\n", "\n").trim_end()
}

/// Whether `sha` is a whole or short commit id.
fn is_commit(sha: &str) -> bool {
    !sha.is_empty() && sha.len() <= 64 && sha.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// Whether two commit ids name the same commit, when one may be short.
fn same_commit(a: &str, b: &str) -> bool {
    let (a, b) = (a.to_ascii_lowercase(), b.to_ascii_lowercase());
    is_commit(&a)
        && is_commit(&b)
        && a.len().min(b.len()) >= 7
        && (a.starts_with(&b) || b.starts_with(&a))
}

/// Percent-encodes one part of a path or query.
pub(crate) fn encode(part: &str) -> String {
    part.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

pub(crate) fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

pub(crate) fn optional(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|text| !text.is_empty())
        .map(str::to_owned)
}

/// Sorts the latest first. Every host writes dates in one ISO format per
/// list, so they sort as text.
fn latest_first(list: &mut [PullRequestSummary]) {
    list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
}

/// Keeps each pull request in the first list it fits, the latest first.
fn first_list_only(
    seen: &mut std::collections::HashSet<String>,
    found: Vec<PullRequestSummary>,
    limit: usize,
) -> Vec<PullRequestSummary> {
    let mut list: Vec<_> = found
        .into_iter()
        .filter(|pr| seen.insert(pr.url.clone()))
        .collect();
    latest_first(&mut list);
    list.truncate(limit);
    list
}

/// A pull request a chat leads to, on a host other than GitHub, which
/// `pull_requests` reads in one GraphQL call of its own.
pub(crate) struct Found {
    /// The branch, `#n` or link it was asked for with.
    pub(crate) wanted: String,
    pub(crate) summary: PullRequestSummary,
    /// Whether this account opened it.
    pub(crate) is_mine: bool,
}

/// A folder's repository on a host other than GitHub, from its remote.
#[derive(Debug, PartialEq)]
pub(crate) enum Repository {
    Gitlab { hostname: String, project: String },
    Bitbucket { workspace: String, name: String },
    Origin { org: String, name: String },
    SelfHosted(self_hosted::Repo),
    Azure(crate::cli::azure::Repo),
}

impl Repository {
    /// The repository a remote's host and path name, when they're on GitLab,
    /// Bitbucket Cloud or Origin. Anything else is read as GitHub's.
    pub(crate) fn from_remote(hostname: &str, path: &str) -> Option<Self> {
        if let Some(repo) = self_hosted::remote(hostname, path) {
            return Some(Self::SelfHosted(repo));
        }
        // Azure's names can have spaces, and its paths are read on their own.
        if crate::cli::azure::is_azure_hostname(hostname) {
            return crate::cli::azure::Repo::from_remote(hostname, path).map(Self::Azure);
        }
        let parts: Vec<&str> = path.split('/').collect();
        if !link::is_hostname(hostname) || !parts.iter().all(|part| link::is_name(part)) {
            return None;
        }
        let pair = |parts: &[&str]| match parts {
            [owner, name] => Some((owner.to_string(), name.to_string())),
            _ => None,
        };
        match hostname {
            "github.com" => None,
            "bitbucket.org" => {
                pair(&parts).map(|(workspace, name)| Self::Bitbucket { workspace, name })
            }
            // Origin's legacy clone links have `/git/` first.
            "origin.cursor.com" => pair(parts.strip_prefix(&["git"]).unwrap_or(&parts))
                .map(|(org, name)| Self::Origin { org, name }),
            _ if is_gitlab(hostname) && (2..=20).contains(&parts.len()) => Some(Self::Gitlab {
                hostname: hostname.to_owned(),
                project: path.to_owned(),
            }),
            _ => None,
        }
    }
}

/// How long who is signed in is trusted before the CLI is asked again.
const SIGNED_IN_FOR: Duration = Duration::from_secs(60);

/// The instances and logins a host's CLI is signed in to, asked at most once a
/// minute, since every page asks. Nobody signed in is never kept, so signing in
/// shows at once.
pub(crate) fn signed_in(id: accounts::HostId) -> Vec<(String, Option<String>)> {
    type Kept = HashMap<accounts::HostId, (Instant, Vec<(String, Option<String>)>)>;
    static KEPT: LazyLock<Mutex<Kept>> = LazyLock::new(Mutex::default);
    if let Some((at, accounts)) = KEPT.lock().ok().and_then(|kept| kept.get(&id).cloned())
        && at.elapsed() < SIGNED_IN_FOR
    {
        return accounts;
    }
    let accounts = accounts::signed_in(id);
    if let Ok(mut kept) = KEPT.lock() {
        if accounts.is_empty() {
            kept.remove(&id);
        } else {
            kept.insert(id, (Instant::now(), accounts.clone()));
        }
    }
    accounts
}

/// An instance glab is signed in to, or one named like GitLab.
fn is_gitlab(hostname: &str) -> bool {
    hostname.contains("gitlab")
        || signed_in(accounts::HostId::Gitlab)
            .iter()
            .any(|(name, _)| name == hostname)
}

/// The pull request each link leads to, a few at a time. A link that can't be
/// read answers its own error, and the rest still answer.
pub(crate) fn find_links(links: &[(String, Link)]) -> Vec<Result<Option<Found>, String>> {
    bounded(links, 4, |(wanted, link)| match link {
        Link::Github(_) => Err("GitHub's links are read on their own.".to_owned()),
        Link::Gitlab(link) => gitlab::find(link, wanted),
        Link::Bitbucket(link) => bitbucket::find(link, wanted),
        Link::Origin(link) => origin::find(link, wanted),
        Link::SelfHosted(link) => self_hosted::find(link, wanted),
        Link::Azure(link) => azure::find(link, wanted),
    })
    .into_iter()
    .map(|answer| answer.unwrap_or_else(|| Err("The host didn't answer.".to_owned())))
    .collect()
}

/// The pull request of each branch and each `#n` in a repository.
pub(crate) fn find_in(repository: &Repository, wanted: &[String]) -> Result<Vec<Found>, String> {
    match repository {
        Repository::Gitlab { hostname, project } => gitlab::find_in(hostname, project, wanted),
        Repository::Bitbucket { workspace, name } => bitbucket::find_in(workspace, name, wanted),
        Repository::Origin { org, name } => origin::find_in(org, name, wanted),
        Repository::SelfHosted(repo) => self_hosted::find_in(repo, wanted),
        Repository::Azure(repo) => azure::find_in(repo, wanted),
    }
}

/// The number in `#17`.
fn wanted_number(wanted: &str) -> Option<u32> {
    wanted
        .strip_prefix('#')?
        .parse()
        .ok()
        .filter(|number| *number > 0)
}

/// The pull request that stands for a branch, from its pull requests newest
/// first, each with whether it comes from a stranger's fork: those never
/// count, and an open one comes before the rest.
fn pick(candidates: Vec<(Found, bool)>) -> Option<Found> {
    let mut mine: Vec<Found> = candidates
        .into_iter()
        .filter(|(_, is_stranger)| !is_stranger)
        .map(|(found, _)| found)
        .collect();
    let open = mine
        .iter()
        .position(|found| matches!(found.summary.state, "open" | "draft"))
        .unwrap_or(0);
    (open < mine.len()).then(|| mine.swap_remove(open))
}

/// What each wanted one answered. One that failed fails them all: left out, it
/// would read as a branch without a pull request, and hide the one a chat has.
fn collect_found(
    answers: Vec<Option<Result<Option<Found>, String>>>,
) -> Result<Vec<Found>, String> {
    let mut found = Vec::new();
    for answer in answers {
        found.extend(answer.unwrap_or_else(|| Err("The host didn't answer.".into()))?);
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn says_why_files_werent_sent() {
        let cli = Cli {
            binary: "gh",
            host: Host::Github,
        };
        let said = |output: &str| upload_failure(&cli, false, output);
        assert!(said("unknown flag: --attach").contains("Update GitHub's CLI (gh)"));
        assert!(
            said("https://github.com/a/b/issues/1#issuecomment-2\nfailed to upload")
                .contains("The comment was sent")
        );
        assert!(
            said("attaching files requires write access to the repository").contains("can write")
        );
        assert!(!said("couldn't attach to pull request 413").contains("larger"));
        let cli = Cli {
            binary: "bkt",
            host: Host::Bitbucket,
        };
        let said = |output: &str| upload_failure(&cli, false, output);
        assert!(said("upload \"a.png\" rejected: 403 Forbidden").contains("paid plan"));
        assert!(!said("comment rejected: 404 Not Found").contains("paid plan"));
        assert!(!said("upload \"a.png\" rejected: 401 Unauthorized").contains("paid plan"));
        assert!(
            said("upload \"a.png\" rejected: 413 Request Entity Too Large").contains("larger")
        );
        assert!(said("upload \"a.png\" rejected: 429 Too Many Requests").contains("slow down"));
    }

    #[cfg(unix)]
    #[test]
    fn a_cli_that_reads_its_whole_input_answers() {
        let started = Instant::now();
        // As `glab api --input -` does, which waits for the end of it.
        let body = json!({"body": "x".repeat(200_000)}).to_string();
        let result = feed(std::process::Command::new("cat"), Some(&body)).unwrap();
        assert!(result.success());
        assert_eq!(result.text(), body);
        assert!(started.elapsed() < TIMEOUT / 2);
    }

    fn summary(url: &str, updated: &str) -> PullRequestSummary {
        PullRequestSummary {
            host: Host::Gitlab,
            number: 1,
            title: String::new(),
            url: url.into(),
            state: "open",
            repository: String::new(),
            author: None,
            body: String::new(),
            created_at: String::new(),
            updated_at: updated.into(),
            merged_at: None,
            closed_at: None,
            additions: None,
            deletions: None,
            changed_files: None,
            base_ref: String::new(),
            head_ref: String::new(),
            head_sha: String::new(),
            is_fork: false,
            review_decision: None,
            mergeable: None,
            checks: None,
        }
    }

    #[test]
    fn keeps_each_pull_request_in_its_first_list() {
        let mut seen = Default::default();
        let first = first_list_only(&mut seen, vec![summary("a", "1"), summary("b", "2")], 30);
        let second = first_list_only(&mut seen, vec![summary("a", "1"), summary("c", "3")], 30);
        let urls =
            |list: &[PullRequestSummary]| list.iter().map(|pr| pr.url.clone()).collect::<Vec<_>>();
        assert_eq!(urls(&first), ["b", "a"]);
        assert_eq!(urls(&second), ["c"]);
    }

    #[test]
    fn counts_lines_of_a_patch() {
        let patch = "--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-old\n+new\n+more\n context\n";
        assert_eq!(count_lines(patch), (2, 1));
        assert_eq!(count_lines(""), (0, 0));
        // GitLab's per-file patches have no headers, so these are lines.
        assert_eq!(
            count_lines("@@ -1 +1 @@\n--- old comment\n+++ new\n"),
            (1, 1)
        );
        let whole = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/y b/y\n--- a/y\n+++ b/y\n@@ -0,0 +1 @@\n+c\n\\ No newline at end of file\n";
        assert_eq!(count_lines(whole), (2, 1));
    }

    #[test]
    fn cuts_a_diff_at_the_last_whole_file() {
        let file = |name: &str, size: usize| {
            format!("diff --git a/{name} b/{name}\n+{}\n", "x".repeat(size))
        };
        let diff = file("a", 10) + &file("b", MAX_DIFF_BYTES);
        assert_eq!(cut_diff(diff).unwrap(), file("a", 10));
        assert!(cut_diff(file("a", MAX_DIFF_BYTES + 5)).is_err());
        assert_eq!(cut_diff("small".into()).unwrap(), "small");
    }

    #[test]
    fn matches_short_and_long_commits() {
        assert!(same_commit(
            "5425c4ac4d5e",
            "5425c4ac4d5e49cddf91ff8da04ca8eea9248b04"
        ));
        assert!(same_commit("ABCDEF1", "abcdef1234"));
        assert!(!same_commit("5425c4a", "6425c4ac4d5e"));
        assert!(!same_commit("abc", "abc"));
        assert!(!same_commit("main", "main"));
    }

    #[test]
    fn names_the_host_in_every_failure() {
        assert_eq!(
            failure(
                Host::Gitlab,
                false,
                "{\"message\":\"401 Unauthorized\"}\nglab: 401 Unauthorized (HTTP 401)"
            ),
            "Sign in to GitLab in Settings → Accounts."
        );
        assert_eq!(
            failure(
                Host::Origin,
                false,
                "Error: Not authenticated. Run `origin auth login`"
            ),
            "Sign in to Origin in Settings → Accounts."
        );
        assert!(failure(Host::Bitbucket, false, "HTTP 404").starts_with("Bitbucket doesn't know"));
        assert_eq!(
            failure(Host::Gitlab, true, ""),
            "GitLab took too long to answer."
        );
        assert!(failure(Host::Origin, false, "HTTP 429 rate limit").contains("slow down"));
        assert!(failure(Host::Gitlab, false, "boom").starts_with("Couldn't read GitLab"));
    }

    #[test]
    fn says_why_a_write_failed_in_the_hosts_words_only() {
        let gitlab =
            "{\"message\":{\"title\":[\"is too long\"]}}\nglab: 400 Bad Request (HTTP 400)";
        assert_eq!(
            write_failure(Host::Gitlab, false, gitlab),
            "GitLab didn't accept that: title is too long."
        );
        let bitbucket = "{\"type\":\"error\",\"error\":{\"message\":\"You can't merge this.\"}}";
        assert_eq!(
            write_failure(Host::Bitbucket, false, bitbucket),
            "Bitbucket didn't accept that: You can't merge this."
        );
        // A token in the answer never reaches the person.
        let leaky = "{\"message\":\"bad token glpat-abcdefghijklmnopqrstuvwxyz\"}";
        assert_eq!(
            write_failure(Host::Gitlab, false, leaky),
            "Couldn't change it on GitLab. Try again in a moment."
        );
        assert!(write_failure(Host::Origin, true, "").contains("may have been made"));
        assert!(
            write_failure(Host::Gitlab, false, "glab: 401 Unauthorized (HTTP 401)")
                .contains("Settings")
        );
        assert_eq!(
            reason_of(&json!({ "message": ["a", "b"] })).as_deref(),
            Some("a; b")
        );
    }

    fn found(url: &str, state: &'static str) -> Found {
        let mut summary = summary(url, "2026-01-01");
        summary.state = state;
        Found {
            wanted: "feat/a".into(),
            summary,
            is_mine: false,
        }
    }

    #[test]
    fn picks_the_pull_request_of_a_branch() {
        let picked =
            |candidates: Vec<(Found, bool)>| pick(candidates).map(|found| found.summary.url);
        // Newest first: an open one wins over a later one that was merged.
        assert_eq!(
            picked(vec![
                (found("https://h/3", "merged"), false),
                (found("https://h/2", "draft"), false)
            ])
            .as_deref(),
            Some("https://h/2")
        );
        // A stranger's fork never counts.
        assert_eq!(
            picked(vec![
                (found("https://h/6", "open"), true),
                (found("https://h/5", "closed"), false)
            ])
            .as_deref(),
            Some("https://h/5")
        );
        assert_eq!(picked(vec![(found("https://h/6", "open"), true)]), None);
        assert_eq!(picked(Vec::new()), None);
        assert_eq!(wanted_number("#17"), Some(17));
        assert_eq!(wanted_number("#0"), None);
        assert_eq!(wanted_number("17"), None);
    }

    #[test]
    fn a_failed_lookup_never_reads_as_no_pull_request() {
        let answers = vec![
            Some(Ok(Some(found("https://h/1", "open")))),
            Some(Err("down".into())),
            Some(Ok(None)),
        ];
        assert_eq!(collect_found(answers).err().as_deref(), Some("down"));
        let answers = vec![Some(Ok(Some(found("https://h/1", "open")))), Some(Ok(None))];
        assert_eq!(collect_found(answers).unwrap().len(), 1);
        assert_eq!(
            collect_found(vec![None]).err().as_deref(),
            Some("The host didn't answer.")
        );
        assert!(collect_found(Vec::new()).unwrap().is_empty());
    }

    #[test]
    fn reads_the_repository_of_a_remote() {
        assert_eq!(
            Repository::from_remote("bitbucket.org", "ws/app"),
            Some(Repository::Bitbucket {
                workspace: "ws".into(),
                name: "app".into()
            })
        );
        assert_eq!(
            Repository::from_remote("origin.cursor.com", "git/acme/rocket"),
            Some(Repository::Origin {
                org: "acme".into(),
                name: "rocket".into()
            })
        );
        assert_eq!(
            Repository::from_remote("origin.cursor.com", "acme/rocket"),
            Some(Repository::Origin {
                org: "acme".into(),
                name: "rocket".into()
            })
        );
        assert_eq!(
            Repository::from_remote("gitlab.example.com", "group/sub/app"),
            Some(Repository::Gitlab {
                hostname: "gitlab.example.com".into(),
                project: "group/sub/app".into()
            })
        );
        for (hostname, path) in [
            ("github.com", "me/app"),
            ("bitbucket.org", "ws/app/extra"),
            ("gitlab.com", "app"),
            ("gitlab.com", "group/-app"),
            ("gitlab.com", "group/../app"),
            ("Bitbucket.org:22", "ws/app"),
        ] {
            assert_eq!(
                Repository::from_remote(hostname, path),
                None,
                "{hostname} {path}"
            );
        }
    }

    #[test]
    fn reads_both_kinds_of_edit() {
        let edit = |value: serde_json::Value| serde_json::from_value::<Edit>(value).unwrap();
        assert!(matches!(
            edit(json!({ "kind": "rerun" })),
            Edit::Extra(Extra::Rerun { check: None })
        ));
        assert!(matches!(
            edit(
                json!({ "kind": "autoMerge", "on": true, "method": "squash", "commit": "abc1234" })
            ),
            Edit::Extra(Extra::AutoMerge {
                on: true,
                method: Some(Method::Squash),
                ..
            })
        ));
        assert!(matches!(
            edit(json!({ "kind": "viewed", "path": "a.rs", "on": false })),
            Edit::Extra(Extra::Viewed { on: false, .. })
        ));
        assert!(matches!(
            edit(
                json!({ "kind": "merge", "method": "merge", "commit": "abc1234", "bypass": false })
            ),
            Edit::Change(Change::Merge { .. })
        ));
        assert!(serde_json::from_value::<Edit>(json!({ "kind": "nope" })).is_err());
    }

    #[test]
    fn cleans_a_log_as_a_person_reads_it() {
        let raw = "\u{feff}2026-01-01T10:00:00.1234567Z ##[group]Run tests\n\
                   2026-01-01T10:00:01.0000000Z \x1b[31merror\x1b[0m: boom\n\
                   2026-01-01T10:00:02.0000000Z 10%\r50%\r100%\n\
                   plain line";
        assert_eq!(
            clean_log(raw),
            "##[group]Run tests\nerror: boom\n100%\nplain line"
        );
    }

    #[test]
    fn keeps_the_errors_and_the_end_of_a_log() {
        let mut lines: Vec<String> = (1..=10).map(|n| format!("line {n}")).collect();
        lines.insert(2, "##[error]Process completed with exit code 1.".into());
        let log = lines.join("\n");
        let (cut, is_cut) = cut_log(&log, 3);
        assert_eq!(
            cut,
            "##[error]Process completed with exit code 1.\n…\nline 8\nline 9\nline 10"
        );
        assert!(is_cut);
        let (whole, is_cut) = cut_log("a\nb\n", 200);
        assert_eq!((whole.as_str(), is_cut), ("a\nb", false));
        let (long, is_cut) = cut_log(&"x".repeat(MAX_LOG_CHARS + 10), 200);
        assert_eq!(long.chars().count(), MAX_LOG_CHARS);
        assert!(is_cut);
        // A long end never pushes out the line that says what failed.
        let log = format!("##[error]boom\nnoise\n{}", "x".repeat(MAX_LOG_CHARS));
        let (long, _) = cut_log(&log, 1);
        assert!(long.starts_with("##[error]boom\n…\nx"));
        assert_eq!(long.chars().count(), MAX_LOG_CHARS);
    }
}
