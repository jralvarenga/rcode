//! Linear, over its GraphQL API with a personal API key. The queries follow
//! T3 Code's Linear tracker (see THIRD_PARTY_NOTICES).
use super::http::{Auth, Http, graphql_error};
use super::store::{Connection, Form};
use super::{
    Attaches, Category, Change, Comment, CommentPage, Emoji, Event, EventKind, Format,
    IssueChoices, IssueDetail, IssueInbox, IssueSummary, LISTED, Label, Link, LinkedPullRequest,
    Lists, NewFile, NewIssue, Permissions, Person, Place, Reaction, Schedule, Source, State,
    Template, TemplateFormat, Tracker, all_of, check_unchanged, color, count_reactions, encode,
    files, link, list, optional, text,
};
use crate::pictures::{self, Picture};
use crate::pull_request_view::Job;
use reqwest::{
    Method,
    header::{CACHE_CONTROL, CONTENT_TYPE, HeaderMap, HeaderName, HeaderValue},
};
use serde_json::{Value, json};

const HOST: &str = "linear.app";
const CLOSED: [&str; 3] = ["completed", "canceled", "duplicate"];
/// How Linear's board orders its kinds of states.
const ORDER: [&str; 7] = [
    "triage",
    "backlog",
    "unstarted",
    "started",
    "completed",
    "canceled",
    "duplicate",
];

/// The emoji Linear takes and the name it answers with, in the order of
/// `Emoji::ALL`.
const EMOJIS: [(&str, &str); 8] = [
    ("👍", "+1"),
    ("👎", "-1"),
    ("😄", "smile"),
    ("🎉", "tada"),
    ("😕", "confused"),
    ("❤️", "heart"),
    ("🚀", "rocket"),
    ("👀", "eyes"),
];
const COMMENTS: &str = "pageInfo { hasNextPage endCursor } nodes { id body createdAt \
     user { id displayName avatarUrl } botActor { name avatarUrl } \
     reactions { id emoji user { id } } }";

const USER: &str = "id displayName avatarUrl";
const ROW: &str = "identifier title url createdAt updatedAt completedAt canceledAt priority dueDate \
     state { name type color } team { name } \
     creator { id displayName avatarUrl } botActor { name avatarUrl } \
     assignee { id displayName avatarUrl } labels(first: 20) { nodes { id name color } }";

pub(super) struct Linear {
    http: Http,
    token: String,
    login: String,
    id: String,
}

/// Checks a key, and says whose it is.
pub(super) fn connect(form: Form) -> Result<Connection, String> {
    let token = form.token.trim().to_owned();
    if token.is_empty() || token.contains(char::is_whitespace) {
        return Err("Paste an API key from Linear's settings.".into());
    }
    let mut connection = Connection {
        host: HOST.into(),
        login: String::new(),
        id: String::new(),
        email: None,
        token,
        reference: None,
    };
    let answer =
        Linear::new(&connection)?.ask(&format!("query {{ viewer {{ {USER} }} }}"), json!({}))?;
    connection.login = text(&answer["viewer"]["displayName"]);
    connection.id = text(&answer["viewer"]["id"]);
    Ok(connection)
}

impl Linear {
    pub(super) fn new(connection: &Connection) -> Result<Self, String> {
        Ok(Self {
            http: Http::new(
                "Linear",
                "https://api.linear.app/graphql".into(),
                Auth::Key(connection.token.clone()),
            )?,
            token: connection.token.clone(),
            login: connection.login.clone(),
            id: connection.id.clone(),
        })
    }

    fn ask(&self, query: &str, variables: Value) -> Result<Value, String> {
        let body = json!({"query": query, "variables": variables});
        let mut answer = self.http.send(Method::POST, "", Some(&body))?;
        match graphql_error("Linear", &answer) {
            Some(error) => Err(error),
            None => Ok(answer["data"].take()),
        }
    }

    /// Reads a picture people sent to Linear, which wants the same key.
    fn read_file(&self, path: &str) -> Result<Vec<u8>, String> {
        Http::new(
            "Linear",
            "https://uploads.linear.app".into(),
            Auth::Key(self.token.clone()),
        )?
        .read_bytes(path)
    }

    /// Asks Linear for a place to put a file, and puts it there. Only the
    /// headers Linear names go along, never the key.
    fn send_file(&self, name: &str, mime: &str, bytes: &[u8]) -> Result<String, String> {
        let mut answer = self.ask(
            "mutation($contentType: String!, $filename: String!, $size: Int!) { \
             fileUpload(contentType: $contentType, filename: $filename, size: $size) { \
             uploadFile { uploadUrl assetUrl headers { key value } } } }",
            json!({
                "contentType": mime,
                "filename": name,
                "size": bytes.len(),
            }),
        )?;
        let file = answer["fileUpload"]["uploadFile"].take();
        let (Some(url), Some(asset)) = (file["uploadUrl"].as_str(), file["assetUrl"].as_str())
        else {
            return Err("Linear didn't say where the file goes.".into());
        };
        pictures::put(
            url,
            upload_headers(&file, mime),
            bytes,
        )?;
        Ok(asset.to_owned())
    }

    /// Runs one mutation, which says whether it was applied.
    fn change(&self, name: &str, args: &str, call: &str, variables: Value) -> Result<(), String> {
        let query = format!("mutation({args}) {{ {name}({call}) {{ success }} }}");
        let answer = self.ask(&query, variables)?;
        if answer[name]["success"] == true {
            Ok(())
        } else {
            Err("Linear didn't make the change.".into())
        }
    }

    /// Reacts to the issue, or to one of its comments, or takes it back.
    fn react(
        &self,
        issue: &Value,
        comment: Option<&str>,
        emoji: Emoji,
        add: bool,
    ) -> Result<(), String> {
        let subject = match comment {
            None => {
                let query =
                    "query($id: String!) { issue(id: $id) { reactions { id emoji user { id } } } }";
                self.ask(query, json!({"id": issue}))?["issue"].take()
            }
            Some(id) => {
                let query = "query($id: String!) { comment(id: $id) { issue { id } \
                     reactions { id emoji user { id } } } }";
                let found = self.ask(query, json!({"id": id}))?["comment"].take();
                if found["issue"]["id"] != *issue {
                    return Err("That comment is on another issue.".into());
                }
                found
            }
        };
        let mine = list(&subject["reactions"]).iter().find(|one| {
            one["user"]["id"] == self.id.as_str() && known(&one["emoji"]) == Some(emoji)
        });
        match (mine, add) {
            (None, true) => {
                let mut input = json!({"emoji": EMOJIS[emoji as usize].0});
                match comment {
                    Some(id) => input["commentId"] = json!(id),
                    None => input["issueId"] = issue.clone(),
                }
                self.change(
                    "reactionCreate",
                    "$input: ReactionCreateInput!",
                    "input: $input",
                    json!({"input": input}),
                )
            }
            (Some(mine), false) => self.change(
                "reactionDelete",
                "$id: String!",
                "id: $id",
                json!({"id": mine["id"]}),
            ),
            _ => Ok(()),
        }
    }

    fn update(&self, key: &str, input: Value) -> Result<(), String> {
        self.change(
            "issueUpdate",
            "$id: String!, $input: IssueUpdateInput!",
            "id: $id, input: $input",
            json!({"id": key, "input": input}),
        )
    }
}

/// What Linear's storage checks a file against: the headers it signed, and
/// the two its docs ask for.
fn upload_headers(file: &Value, content_type: &str) -> HeaderMap {
    let mut headers = HeaderMap::new();
    if let Ok(content_type) = content_type.parse() {
        headers.insert(CONTENT_TYPE, content_type);
    }
    headers.insert(
        CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=31536000"),
    );
    for header in list(&file["headers"]) {
        let name = text(&header["key"]).parse::<HeaderName>();
        let value = text(&header["value"]).parse::<HeaderValue>();
        if let (Ok(name), Ok(value)) = (name, value) {
            headers.insert(name, value);
        }
    }
    headers
}

impl Source for Linear {
    fn read_picture(&self, path: &str) -> Result<Vec<u8>, String> {
        self.read_file(path)
    }

    fn send_picture(&self, picture: &Picture) -> Result<String, String> {
        self.send_file(&picture.name, picture.content_type, &picture.bytes)
    }

    fn inbox(&self, _repositories: &[String]) -> Result<IssueInbox, String> {
        let me = json!({"isMe": {"eq": true}});
        let open = json!({"type": {"nin": CLOSED}});
        let filters = [
            json!({"assignee": me, "state": open}),
            json!({"creator": me, "state": open}),
            json!({"subscribers": {"some": me}, "state": open}),
            json!({"state": open}),
            json!({"state": {"type": {"in": CLOSED}}, "or": [{"assignee": me}, {"creator": me}]}),
        ];
        let query = format!(
            "query($first: Int!, $filter: IssueFilter!) {{ \
             issues(first: $first, filter: $filter, orderBy: updatedAt) {{ nodes {{ {ROW} }} }} }}"
        );
        let answers = all_of(
            "Linear",
            filters
                .iter()
                .map(|filter| {
                    let query = &query;
                    Box::new(move || self.ask(query, json!({"first": LISTED, "filter": filter})))
                        as Job<_>
                })
                .collect(),
        )?;
        let mut lists = answers.iter().map(|answer: &Value| {
            list(&answer["issues"]["nodes"])
                .iter()
                .filter_map(summary)
                .collect::<Vec<_>>()
        });
        let mut next = || lists.next().unwrap_or_default();
        Ok(Lists {
            login: self.login.clone(),
            notice: None,
            assigned: next(),
            created: next(),
            involved: next(),
            others: next(),
            closed: next(),
        }
        .into_inbox())
    }

    fn detail(&self, link: &Link) -> Result<IssueDetail, String> {
        let query = format!(
            "query($id: String!) {{ issue(id: $id) {{ {ROW} description \
             allLabels: labels(first: 100) {{ nodes {{ id name color }} }} \
             states: team {{ states(first: 100) {{ nodes {{ name type color position }} }} }} \
             reactions {{ id emoji user {{ id }} }} \
             comments(first: 100, orderBy: createdAt) {{ {COMMENTS} }} \
             attachments(first: 50) {{ nodes {{ url title metadata }} }} \
             history(first: 100, orderBy: createdAt) {{ nodes {{ id createdAt \
               actor {{ {USER} }} botActor {{ name avatarUrl }} \
               fromState {{ name type }} toState {{ name type }} \
               fromAssignee {{ displayName }} toAssignee {{ displayName }} \
               addedLabels {{ name }} removedLabels {{ name }} fromTitle toTitle }} }} }} }}"
        );
        let answer = self.ask(&query, json!({"id": link.key}))?;
        let detail = detail(&answer["issue"], &self.id)
            .ok_or("Linear doesn't know that issue, or this account can't see it.")?;
        // A key belongs to one workspace, and the same number is another issue
        // in another one.
        if is_in(&json!(detail.summary.url), link) {
            Ok(detail)
        } else {
            Err(OTHER_WORKSPACE.into())
        }
    }

    fn older_comments(&self, link: &Link, before: &str) -> Result<CommentPage, String> {
        let query = format!(
            "query($id: String!, $after: String!) {{ issue(id: $id) {{ url \
             comments(first: 100, after: $after, orderBy: createdAt) {{ {COMMENTS} }} }} }}"
        );
        let answer = self.ask(&query, json!({"id": link.key, "after": before}))?;
        if !is_in(&answer["issue"]["url"], link) {
            return Err(OTHER_WORKSPACE.into());
        }
        Ok(comment_page(&answer["issue"]["comments"], &self.id))
    }

    fn choices(&self, link: &Link) -> Result<IssueChoices, String> {
        let query = format!(
            "query($id: String!) {{ issue(id: $id) {{ team {{ \
             members(first: 250) {{ nodes {{ {USER} }} }} \
             labels(first: 250) {{ nodes {{ id name color isGroup }} }} }} }} \
             issueLabels(first: 250, filter: {{ team: {{ null: true }} }}) {{ \
               nodes {{ id name color isGroup }} }} }}"
        );
        let answer = self.ask(&query, json!({"id": link.key}))?;
        let team = &answer["issue"]["team"];
        let mut labels: Vec<Label> = Vec::new();
        for found in list(&team["labels"]["nodes"])
            .iter()
            .chain(list(&answer["issueLabels"]["nodes"]))
            // A group only holds other labels.
            .filter(|label| label["isGroup"] != true)
            .filter_map(label)
        {
            if !labels.iter().any(|one| one.id == found.id) {
                labels.push(found);
            }
        }
        labels.sort_by_key(|label| label.name.to_lowercase());
        Ok(IssueChoices {
            people: list(&team["members"]["nodes"])
                .iter()
                .filter_map(user)
                .collect(),
            labels,
        })
    }

    fn edit(&self, link: &Link, change: &Change) -> Result<(), String> {
        let key = &link.key;
        // Every change starts by reading it, so a link to another workspace
        // never changes the issue that has the same number in this one.
        let query = "query($id: String!) { issue(id: $id) { id url description \
             team { states(first: 100) { nodes { id name } } } } }";
        let current = &self.ask(query, json!({"id": key}))?["issue"];
        if !is_in(&current["url"], link) {
            return Err(OTHER_WORKSPACE.into());
        }
        match change {
            Change::Title { title } => self.update(key, json!({"title": title.trim()})),
            Change::Body { body, expected } => {
                check_unchanged(&text(&current["description"]), expected)?;
                self.update(key, json!({"description": body}))
            }
            Change::State { name } => {
                let id = list(&current["team"]["states"]["nodes"])
                    .iter()
                    .find(|state| state["name"] == name.as_str())
                    .and_then(|state| optional(&state["id"]))
                    .ok_or_else(|| format!("This issue's team has no state “{name}”."))?;
                self.update(key, json!({"stateId": id}))
            }
            Change::Label { id, add } => self.change(
                if *add {
                    "issueAddLabel"
                } else {
                    "issueRemoveLabel"
                },
                "$id: String!, $label: String!",
                "id: $id, labelId: $label",
                json!({"id": current["id"], "label": id}),
            ),
            Change::Assignee { id, add } => {
                self.update(key, json!({"assigneeId": add.then_some(id)}))
            }
            Change::Comment { body } => self.change(
                "commentCreate",
                "$input: CommentCreateInput!",
                "input: $input",
                json!({"input": {"issueId": current["id"], "body": body}}),
            ),
            Change::Priority { level } => self.update(key, json!({"priority": level.unwrap_or(0)})),
            // Linear's issues have a due date, and no start or time estimate.
            Change::Schedule { due, .. } => {
                self.update(key, json!({"dueDate": due.as_ref().map(|day| &day.on)}))
            }
            Change::Reaction {
                emoji,
                comment,
                add,
            } => self.react(&current["id"], comment.as_deref(), *emoji, *add),
        }
    }

    fn comment_with_files(&self, link: &Link, body: &str, files: &[NewFile]) -> Result<(), String> {
        // Files of an issue in another workspace would stay in this one.
        let found = &self.ask(
            "query($id: String!) { issue(id: $id) { url } }",
            json!({"id": link.key}),
        )?["issue"];
        if !is_in(&found["url"], link) {
            return Err(OTHER_WORKSPACE.into());
        }
        let links = files::upload_all(&link.id(), files, |file| {
            let asset = self.send_file(&file.name, &file.mime, &file.read()?)?;
            Ok(file.markdown(&asset))
        })?;
        let body = files::append(body, &links);
        self.edit(link, &Change::Comment { body })
    }

    fn places(&self, _repositories: &[String]) -> Result<Vec<Place>, String> {
        let answer = self.ask(
            "query { teams(first: 250) { nodes { id name } } }",
            json!({}),
        )?;
        Ok(list(&answer["teams"]["nodes"])
            .iter()
            .filter_map(|team| {
                Some(Place {
                    id: optional(&team["id"])?,
                    name: text(&team["name"]),
                })
            })
            .collect())
    }

    fn templates(&self, place: &str) -> Result<Vec<Template>, String> {
        const FIELDS: &str =
            "nodes { id name description content type hasFormFields templateData }";
        let query = format!(
            "query($id: String!) {{ team(id: $id) {{ key templates(first: 100) {{ {FIELDS} }} }} \
             organization {{ templates(first: 100) {{ {FIELDS} }} }} }}"
        );
        Ok(templates(&self.ask(&query, json!({"id": place}))?))
    }

    fn create(&self, issue: &NewIssue) -> Result<String, String> {
        let input = new_issue(issue);
        let answer = self.ask(
            "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { url } } }",
            json!({"input": input}),
        )?;
        optional(&answer["issueCreate"]["issue"]["url"])
            .ok_or_else(|| "Linear didn't create the issue.".into())
    }
}

const OTHER_WORKSPACE: &str = "That issue is in another Linear workspace than the connected one.";

/// Whether an issue's address is in the workspace of a link.
fn is_in(url: &Value, link: &Link) -> bool {
    Link::parse(&text(url)).is_ok_and(|found| found.place.eq_ignore_ascii_case(&link.place))
}

/// What is left out takes the template's own value.
fn new_issue(issue: &NewIssue) -> Value {
    let mut input = json!({"teamId": issue.place, "title": issue.title.trim()});
    if !issue.body.trim().is_empty() {
        input["description"] = json!(issue.body);
    }
    if let Some(level) = issue.priority {
        input["priority"] = json!(level);
    }
    if let Some(day) = &issue.due {
        input["dueDate"] = json!(day.on);
    }
    if let Some(id) = &issue.template {
        input["templateId"] = json!(id);
    }
    input
}

/// The team's templates for issues, then the workspace's. One with a form is
/// only a link to Linear, which draws it.
fn templates(answer: &Value) -> Vec<Template> {
    let team = text(&answer["team"]["key"]);
    let mut templates: Vec<Template> = Vec::new();
    for found in list(&answer["team"]["templates"]["nodes"])
        .iter()
        .chain(list(&answer["organization"]["templates"]["nodes"]))
    {
        let Some(id) = optional(&found["id"]) else {
            continue;
        };
        if found["type"] != "issue" || templates.iter().any(|one| one.id == id) {
            continue;
        }
        // It comes as JSON, or as text that holds it.
        let data = match &found["templateData"] {
            Value::String(data) => serde_json::from_str(data).unwrap_or_default(),
            data => data.clone(),
        };
        templates.push(Template {
            name: text(&found["name"]),
            about: text(&found["description"]),
            title: text(&data["title"]),
            body: text(&found["content"]),
            format: TemplateFormat::Markdown,
            labels: Vec::new(),
            url: (found["hasFormFields"] == true).then(|| {
                format!(
                    "https://linear.app/team/{}/new?template={}",
                    encode(&team),
                    encode(&id)
                )
            }),
            id,
        });
    }
    templates
}

fn known(emoji: &Value) -> Option<Emoji> {
    let at = EMOJIS
        .iter()
        .position(|(character, name)| emoji == character || emoji == name)?;
    Some(Emoji::ALL[at])
}

fn reactions(subject: &Value, me: &str) -> Vec<Reaction> {
    count_reactions(
        list(&subject["reactions"])
            .iter()
            .filter_map(|one| Some((known(&one["emoji"])?, one["user"]["id"] == me))),
    )
}

fn comment_page(comments: &Value, me: &str) -> CommentPage {
    let page = &comments["pageInfo"];
    // Linear sends the latest first.
    let mut found: Vec<_> = list(&comments["nodes"])
        .iter()
        .map(|comment| Comment {
            id: text(&comment["id"]),
            person: actor(&comment["user"], &comment["botActor"]),
            body: text(&comment["body"]),
            at: text(&comment["createdAt"]),
            is_internal: false,
            reactions: reactions(comment, me),
        })
        .collect();
    found.sort_by(|a, b| a.at.cmp(&b.at));
    CommentPage {
        comments: found,
        older_comments: optional(&page["endCursor"]).filter(|_| page["hasNextPage"] == true),
    }
}

fn user(value: &Value) -> Option<Person> {
    Some(Person {
        login: optional(&value["displayName"])?,
        id: optional(&value["id"]),
        avatar_url: optional(&value["avatarUrl"]),
        is_bot: false,
    })
}

/// Who did it: a person, or an integration.
fn actor(person: &Value, bot: &Value) -> Option<Person> {
    user(person).or_else(|| {
        Some(Person {
            login: optional(&bot["name"])?,
            id: None,
            avatar_url: optional(&bot["avatarUrl"]),
            is_bot: true,
        })
    })
}

fn label(value: &Value) -> Option<Label> {
    Some(Label {
        name: optional(&value["name"])?,
        id: optional(&value["id"]),
        color: color(&value["color"]),
    })
}

fn is_closed(state: &Value) -> bool {
    state["type"]
        .as_str()
        .is_some_and(|kind| CLOSED.contains(&kind))
}

fn state(value: &Value) -> State {
    State {
        category: if is_closed(value) {
            Category::Closed
        } else {
            Category::Open
        },
        name: text(&value["name"]),
        color: color(&value["color"]),
    }
}

fn summary(issue: &Value) -> Option<IssueSummary> {
    let priority = issue["priority"].as_f64().map(|level| level as u8);
    Some(IssueSummary {
        tracker: Tracker::Linear,
        host: HOST.into(),
        place: text(&issue["team"]["name"]),
        key: optional(&issue["identifier"])?,
        url: optional(&issue["url"])?,
        title: text(&issue["title"]),
        author: actor(&issue["creator"], &issue["botActor"]),
        state: state(&issue["state"]),
        created_at: text(&issue["createdAt"]),
        updated_at: text(&issue["updatedAt"]),
        closed_at: optional(&issue["completedAt"]).or_else(|| optional(&issue["canceledAt"])),
        assignees: user(&issue["assignee"]).into_iter().collect(),
        labels: list(&issue["labels"]["nodes"])
            .iter()
            .filter_map(label)
            .collect(),
        comment_count: None,
        priority: priority.filter(|level| (1..=4).contains(level)),
        due_at: optional(&issue["dueDate"]),
    })
}

/// One entry of the history can hold several changes.
fn events(entry: &Value) -> Vec<Event> {
    let mut found = Vec::new();
    let mut add = |kind, detail: Option<String>| {
        found.push(Event {
            id: format!("{}:{}", text(&entry["id"]), found.len()),
            kind,
            person: actor(&entry["actor"], &entry["botActor"]),
            at: text(&entry["createdAt"]),
            detail,
            url: None,
        });
    };
    let (from, to) = (&entry["fromState"], &entry["toState"]);
    if to.is_object() {
        let kind = match (from.is_object() && is_closed(from), is_closed(to)) {
            (false, true) => EventKind::Closed,
            (true, false) => EventKind::Reopened,
            _ => EventKind::StateChanged,
        };
        add(kind, optional(&to["name"]));
    }
    if let Some(name) = optional(&entry["toAssignee"]["displayName"]) {
        add(EventKind::Assigned, Some(name));
    } else if let Some(name) = optional(&entry["fromAssignee"]["displayName"]) {
        add(EventKind::Unassigned, Some(name));
    }
    for label in list(&entry["addedLabels"]) {
        add(EventKind::Labeled, optional(&label["name"]));
    }
    for label in list(&entry["removedLabels"]) {
        add(EventKind::Unlabeled, optional(&label["name"]));
    }
    if let Some(title) = optional(&entry["toTitle"]) {
        add(EventKind::Renamed, Some(title));
    }
    found
}

fn detail(issue: &Value, me: &str) -> Option<IssueDetail> {
    let mut summary = summary(issue)?;
    summary.labels = list(&issue["allLabels"]["nodes"])
        .iter()
        .filter_map(label)
        .collect();
    let mut states: Vec<&Value> = list(&issue["states"]["states"]["nodes"]).iter().collect();
    states.sort_by(|a, b| {
        let rank = |state: &Value| {
            let kind = ORDER.iter().position(|kind| state["type"] == *kind);
            (
                kind.unwrap_or(ORDER.len()),
                state["position"].as_f64().unwrap_or_default(),
            )
        };
        rank(a)
            .partial_cmp(&rank(b))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    let mut events: Vec<_> = list(&issue["history"]["nodes"])
        .iter()
        .flat_map(events)
        .collect();
    events.sort_by(|a, b| a.at.cmp(&b.at));
    Some(IssueDetail {
        body: text(&issue["description"]),
        format: Format::Markdown,
        page: comment_page(&issue["comments"], me),
        reactions: reactions(issue, me),
        events,
        // Linear's GitHub and GitLab integrations attach them as links.
        linked_pull_requests: list(&issue["attachments"]["nodes"])
            .iter()
            .filter_map(|attachment| {
                let url = optional(&attachment["url"]).filter(|url| link::is_pull_request(url))?;
                let state = attachment["metadata"]["status"]
                    .as_str()
                    .filter(|state| ["open", "draft", "merged", "closed"].contains(state));
                Some(LinkedPullRequest {
                    title: text(&attachment["title"]),
                    url,
                    state: state.map(str::to_owned),
                })
            })
            .collect(),
        states: states.into_iter().map(state).collect(),
        permissions: Permissions::ALL,
        has_one_assignee: true,
        has_priority: true,
        schedule: Schedule {
            due: true,
            ..Schedule::default()
        },
        start_at: None,
        estimate_minutes: None,
        comments_internally: false,
        attaches: Attaches::Anything,
        summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn issue() -> Value {
        json!({
            "identifier": "ENG-9", "title": "Ship", "url": "https://linear.app/acme/issue/ENG-9/ship",
            "createdAt": "2026-01-01", "updatedAt": "2026-01-02", "priority": 2.0,
            "state": {"name": "In Progress", "type": "started", "color": "#f2c94c"},
            "team": {"name": "Engineering"},
            "creator": null, "botActor": {"name": "Zapier"},
            "assignee": {"id": "u1", "displayName": "ana"},
            "labels": {"nodes": []},
            "allLabels": {"nodes": [{"id": "l1", "name": "bug", "color": "#eb5757"}]},
            "description": "Do it",
            "states": {"states": {"nodes": [
                {"name": "Done", "type": "completed", "position": 1},
                {"name": "Review", "type": "started", "position": 2},
                {"name": "In Progress", "type": "started", "position": 1},
                {"name": "Backlog", "type": "backlog", "position": 9}
            ]}},
            "comments": {"pageInfo": {"hasNextPage": true, "endCursor": "c9"}, "nodes": [
                {"id": "2", "body": "Later", "createdAt": "2026-01-03", "user": {"displayName": "leo"}},
                {"id": "1", "body": "First", "createdAt": "2026-01-02", "user": {"displayName": "ana"}, "reactions": [
                    {"id": "r1", "emoji": "+1", "user": {"id": "u1"}},
                    {"id": "r2", "emoji": "👍", "user": {"id": "u2"}},
                    {"id": "r3", "emoji": "partyparrot", "user": {"id": "u2"}}
                ]}
            ]},
            "attachments": {"nodes": [
                {"url": "https://github.com/me/app/pull/7", "title": "PR", "metadata": {"status": "merged"}},
                {"url": "https://figma.com/x", "title": "Design"}
            ]},
            "history": {"nodes": [{
                "id": "h", "createdAt": "2026-01-02", "actor": {"displayName": "ana"},
                "fromState": {"name": "Done", "type": "completed"},
                "toState": {"name": "In Progress", "type": "started"},
                "addedLabels": [{"name": "bug"}], "toAssignee": {"displayName": "ana"}
            }]}
        })
    }

    #[test]
    fn reads_an_issue_in_the_boards_order() {
        let detail = detail(&issue(), "u1").unwrap();
        let states: Vec<_> = detail.states.iter().map(|state| &state.name[..]).collect();
        assert_eq!(states, ["Backlog", "In Progress", "Review", "Done"]);
        assert_eq!(detail.summary.priority, Some(2));
        assert_eq!(detail.summary.author.unwrap().login, "Zapier");
        assert_eq!(detail.page.comments[0].body, "First");
        assert_eq!(
            detail.page.comments[0].reactions,
            [Reaction {
                emoji: Emoji::ThumbsUp,
                count: 2,
                is_mine: true
            }]
        );
        assert_eq!(detail.page.older_comments.as_deref(), Some("c9"));
        assert_eq!(detail.linked_pull_requests.len(), 1);
        let kinds: Vec<_> = detail.events.iter().map(|event| event.kind).collect();
        assert_eq!(
            kinds,
            [EventKind::Reopened, EventKind::Assigned, EventKind::Labeled]
        );
    }

    #[test]
    fn lists_issue_templates_once_and_links_to_forms() {
        let template = |id: &str, kind: &str, has_form: bool| {
            json!({"id": id, "name": id, "type": kind, "content": "Steps",
                "hasFormFields": has_form, "templateData": "{\"title\": \"Bug: \"}"})
        };
        let found = templates(&json!({
            "team": {"key": "ENG", "templates": {"nodes": [
                template("a", "issue", false), template("b", "project", false)]}},
            "organization": {"templates": {"nodes": [
                template("a", "issue", false), template("c", "issue", true)]}}
        }));
        let ids: Vec<_> = found.iter().map(|one| &one.id[..]).collect();
        assert_eq!(ids, ["a", "c"]);
        assert_eq!((&found[0].title[..], &found[0].url), ("Bug: ", &None));
        assert_eq!(
            found[1].url.as_deref(),
            Some("https://linear.app/team/ENG/new?template=c")
        );
    }

    #[test]
    fn a_new_issue_only_replaces_what_was_filled_in() {
        let mut issue: NewIssue = serde_json::from_value(json!({
            "place": "t", "title": " One ", "body": "", "template": "x"
        }))
        .unwrap();
        assert_eq!(
            new_issue(&issue),
            json!({"teamId": "t", "title": "One", "templateId": "x"})
        );
        issue.due = Some(super::super::Day {
            on: "2026-05-04".into(),
            at: 0,
        });
        assert_eq!(new_issue(&issue)["dueDate"], "2026-05-04");
    }

    #[test]
    fn a_picture_goes_with_the_headers_linear_signed() {
        let headers = upload_headers(
            &json!({"headers": [
                {"key": "x-goog-content-length-range", "value": "1,2"},
                {"key": "cache-control", "value": "no-store"},
                {"key": "bad header", "value": "x"},
            ]}),
            "image/png",
        );
        assert_eq!(headers.len(), 3);
        assert_eq!(headers["content-type"], "image/png");
        assert_eq!(headers["cache-control"], "no-store");
        assert_eq!(headers["x-goog-content-length-range"], "1,2");
    }

    #[test]
    fn no_priority_reads_as_none() {
        let mut issue = issue();
        issue["priority"] = json!(0);
        assert_eq!(summary(&issue).unwrap().priority, None);
    }
}
