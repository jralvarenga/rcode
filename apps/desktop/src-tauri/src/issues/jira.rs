//! Jira Cloud, over its REST API with an Atlassian account's email and API
//! token. The calls follow T3 Code's Jira tracker (see THIRD_PARTY_NOTICES).
//! Jira keeps text as Atlassian Document Format, which goes to the page and
//! comes back as JSON: `lib/issues/adf.ts` turns it into Markdown and back.
use super::http::{Auth, Http};
use super::store::{Connection, Form};
use super::{
    Attaches, CANT_READ_OLDER, CHANGED_MEANWHILE, Category, Change, Comment, CommentPage, Day,
    Event, EventKind, Format, IssueChoices, IssueDetail, IssueInbox, IssueSummary, LISTED, Label,
    Link, Lists, NewFile, NewIssue, Permissions, Person, Place, Schedule, Source, State, Tracker,
    all_of, encode, files, list, optional, text,
};
use crate::pull_request_view::Job;
use reqwest::Method;
use serde_json::{Value, json};

const FIELDS: [&str; 10] = [
    "summary",
    "status",
    "reporter",
    "assignee",
    "labels",
    "created",
    "updated",
    "resolutiondate",
    "duedate",
    "project",
];
/// How Jira's board orders its kinds of states.
const ORDER: [&str; 3] = ["new", "indeterminate", "done"];
/// How far back an open list without a person looks: Jira refuses a search
/// with no bound.
const RECENT: &str = "updated >= -60d";

pub(super) struct Jira {
    http: Http,
    host: String,
    login: String,
}

/// `acme`, `acme.atlassian.net` or its link, as the site's host. Only Jira
/// Cloud's own addresses, since the token goes there.
fn site_host(site: &str) -> Option<String> {
    let site = site.trim().to_ascii_lowercase();
    let site = site.strip_prefix("https://").unwrap_or(&site);
    let site = site.split('/').next()?;
    let name = site.strip_suffix(".atlassian.net").unwrap_or(site);
    let is_name = !name.is_empty()
        && !name.starts_with('-')
        && !name.ends_with('-')
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
    is_name.then(|| format!("{name}.atlassian.net"))
}

/// Checks a token, and says whose it is.
pub(super) fn connect(form: Form) -> Result<Connection, String> {
    let host = site_host(form.site.as_deref().unwrap_or_default())
        .ok_or("Write your Jira site, like acme.atlassian.net.")?;
    let email = form.email.unwrap_or_default().trim().to_owned();
    let token = form.token.trim().to_owned();
    if !email.contains('@') || token.is_empty() {
        return Err("Jira needs your Atlassian email and an API token.".into());
    }
    let mut connection = Connection {
        host,
        login: String::new(),
        id: String::new(),
        email: Some(email),
        token,
        reference: None,
    };
    let me = Jira::new(&connection)?.http.get("/myself")?;
    connection.login = person(&me).map(|person| person.login).unwrap_or_default();
    connection.id = text(&me["accountId"]);
    Ok(connection)
}

impl Jira {
    pub(super) fn new(connection: &Connection) -> Result<Self, String> {
        let host = site_host(&connection.host).ok_or("Connect Jira again.")?;
        Ok(Self {
            http: Http::new(
                "Jira",
                format!("https://{host}/rest/api/3"),
                Auth::Basic {
                    user: connection.email.clone().unwrap_or_default(),
                    password: connection.token.clone(),
                },
            )?,
            host,
            login: connection.login.clone(),
        })
    }

    fn search(&self, jql: &str) -> Result<Vec<IssueSummary>, String> {
        let body = json!({
            "jql": format!("{jql} ORDER BY updated DESC"),
            "maxResults": LISTED,
            "fields": FIELDS,
        });
        let answer = self.http.send(Method::POST, "/search/jql", Some(&body))?;
        Ok(list(&answer["issues"])
            .iter()
            .filter_map(|issue| summary(issue, &self.host))
            .collect())
    }

    fn is_service_desk(&self, link: &Link) -> Result<bool, String> {
        let issue = self
            .http
            .get(&format!("/issue/{}?fields=project", link.key))?;
        Ok(is_service_desk(&issue))
    }
}

impl Source for Jira {
    fn inbox(&self, _repositories: &[String]) -> Result<IssueInbox, String> {
        let open = "statusCategory != Done";
        let searches = [
            format!("assignee = currentUser() AND {open}"),
            format!("reporter = currentUser() AND {open}"),
            // Jira can't search for who was mentioned. Watching is the nearest.
            format!("watcher = currentUser() AND {open}"),
            format!("{open} AND {RECENT}"),
            "statusCategory = Done AND (assignee = currentUser() OR reporter = currentUser())"
                .to_owned(),
        ];
        let mut answers = all_of(
            "Jira",
            searches
                .iter()
                .map(|jql| Box::new(move || self.search(jql)) as Job<_>)
                .collect(),
        )?
        .into_iter();
        let mut next = || answers.next().unwrap_or_default();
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
        let key = &link.key;
        let paths = [
            format!(
                "/issue/{key}?fields=*all,-comment,-worklog,-attachment&expand=transitions,changelog,editmeta,names"
            ),
            comments_from(key, 0),
            format!(
                "/mypermissions?issueKey={key}&permissions=TRANSITION_ISSUES,ADD_COMMENTS,EDIT_ISSUES,ASSIGN_ISSUES"
            ),
        ];
        let mut answers = crate::pull_request_view::together(
            paths
                .iter()
                .map(|path| Box::new(move || self.http.get(path)) as Job<_>)
                .collect(),
        )
        .into_iter()
        .map(|answer| answer.unwrap_or_else(|| Err("Jira didn't answer.".into())));
        let mut next = || answers.next().unwrap_or(Ok(Value::Null));
        let (issue, comments) = (next()?, next()?);
        let allowed = next().unwrap_or_default();
        detail(&issue, &comments, &allowed, &self.host)
            .ok_or_else(|| "Jira couldn't be read.".into())
    }

    fn older_comments(&self, link: &Link, before: &str) -> Result<CommentPage, String> {
        let start: u64 = before.parse().map_err(|_| CANT_READ_OLDER)?;
        let answer = self.http.get(&comments_from(&link.key, start))?;
        Ok(comment_page(&answer, start))
    }

    fn choices(&self, link: &Link) -> Result<IssueChoices, String> {
        let paths = [
            format!(
                "/user/assignable/search?issueKey={}&maxResults=200",
                link.key
            ),
            "/label?maxResults=1000".to_owned(),
        ];
        let answers = all_of(
            "Jira",
            paths
                .iter()
                .map(|path| Box::new(move || self.http.get(path)) as Job<_>)
                .collect(),
        )?;
        Ok(IssueChoices {
            people: list(&answers[0]).iter().filter_map(person).collect(),
            labels: list(&answers[1]["values"])
                .iter()
                .filter_map(optional)
                .map(plain_label)
                .collect(),
        })
    }

    fn edit(&self, link: &Link, change: &Change) -> Result<(), String> {
        let issue = format!("/issue/{}", link.key);
        let put = |path: &str, body: Value| self.http.send(Method::PUT, path, Some(&body));
        match change {
            Change::Title { title } => put(&issue, json!({"fields": {"summary": title.trim()}})),
            Change::Body { body, expected } => {
                let current = self.http.get(&format!("{issue}?fields=description"))?;
                if current["fields"]["description"] != document(expected)? {
                    return Err(CHANGED_MEANWHILE.into());
                }
                put(&issue, json!({"fields": {"description": document(body)?}}))
            }
            Change::State { name } => {
                let current = self
                    .http
                    .get(&format!("{issue}?fields=status&expand=transitions"))?;
                let id = moves(&current)
                    .into_iter()
                    .find(|(state, _)| state.name == *name)
                    .map(|(_, id)| id)
                    .ok_or_else(|| format!("This issue can't go to “{name}” from where it is."))?;
                self.http.send(
                    Method::POST,
                    &format!("{issue}/transitions"),
                    Some(&json!({"transition": {"id": id}})),
                )
            }
            Change::Label { id, .. } if id.contains(char::is_whitespace) => {
                Err("A Jira label has no spaces.".into())
            }
            Change::Label { id, add } => {
                let change = if *add { "add" } else { "remove" };
                put(&issue, json!({"update": {"labels": [{change: id}]}}))
            }
            Change::Assignee { id, add } => put(
                &format!("{issue}/assignee"),
                json!({"accountId": add.then_some(id)}),
            ),
            Change::Comment { body } => {
                let mut comment = json!({"body": document(body)?});
                // On a service desk a comment reaches the customer unless it
                // says it's internal, so rcode's always are.
                if self.is_service_desk(link)? {
                    comment["properties"] =
                        json!([{"key": "sd.public.comment", "value": {"internal": true}}]);
                }
                self.http
                    .send(Method::POST, &format!("{issue}/comment"), Some(&comment))
            }
            Change::Schedule { start, due, .. } => {
                let meta = self.http.get(&format!("{issue}/editmeta"))?;
                let editable = DateFields::of(each_field(&meta["fields"]));
                let mut fields = json!({});
                if editable.has_due {
                    fields["duedate"] = json!(due.as_ref().map(|day| &day.on));
                }
                if let Some(id) = editable.start {
                    fields[id] = json!(start.as_ref().map(|day| &day.on));
                }
                if fields == json!({}) {
                    return Err("This account can't change this issue's dates on Jira.".into());
                }
                put(&issue, json!({"fields": fields}))
            }
            Change::Priority { .. } | Change::Reaction { .. } => {
                Err("rcode can't set that on Jira.".into())
            }
        }
        .map(|_| ())
    }

    fn comment_with_files(&self, link: &Link, body: &str, files: &[NewFile]) -> Result<(), String> {
        if self.is_service_desk(link)? {
            return Err(NOT_ON_A_SERVICE_DESK.into());
        }
        // Before any file goes up, since a comment Jira can't take would leave
        // them on the issue.
        let document = document(body)?;
        let path = format!("/issue/{}/attachments", link.key);
        let site = format!("https://{}/", self.host);
        let urls = files::upload_all(&link.id(), files, |file| {
            optional(&self.http.upload(&path, "file", file)?[0]["content"])
                .filter(|url| url.starts_with(&site))
                .ok_or_else(|| "Jira didn't keep the file.".into())
        })?;
        let body = with_links(document, files, &urls).to_string();
        self.edit(link, &Change::Comment { body })
    }

    fn places(&self, _repositories: &[String]) -> Result<Vec<Place>, String> {
        let answer = self
            .http
            .get("/project/search?maxResults=100&orderBy=-lastIssueUpdatedTime&action=create")?;
        Ok(list(&answer["values"])
            .iter()
            .filter_map(|project| {
                Some(Place {
                    id: optional(&project["key"])?,
                    name: text(&project["name"]),
                })
            })
            .collect())
    }

    fn create(&self, issue: &NewIssue) -> Result<String, String> {
        let project = &issue.place;
        let types = self.http.get(&format!(
            "/issue/createmeta/{}/issuetypes?maxResults=100",
            encode(project)
        ))?;
        // Jira files nothing without a type, and nearly every project has Task.
        let types = list(&types["issueTypes"]);
        let kind = types
            .iter()
            .find(|kind| kind["name"] == "Task")
            .or_else(|| types.iter().find(|kind| kind["subtask"] != true))
            .ok_or("This account can't create issues in that project.")?;
        let mut fields = json!({
            "project": {"key": project},
            "issuetype": {"id": kind["id"]},
            "summary": issue.title.trim(),
        });
        let description = document(&issue.body)?;
        if !description.is_null() {
            fields["description"] = description;
        }
        if issue.start.is_some() || issue.due.is_some() {
            let meta = self.http.get(&format!(
                "/issue/createmeta/{}/issuetypes/{}?maxResults=200",
                encode(project),
                encode(&text(&kind["id"]))
            ))?;
            let found = list(&meta["fields"])
                .iter()
                .chain(list(&meta["results"]))
                .filter_map(|field| Some((field["fieldId"].as_str()?, field)));
            DateFields::of(found).fill(&mut fields, &issue.start, &issue.due)?;
        }
        let answer = self
            .http
            .send(Method::POST, "/issue", Some(&json!({"fields": fields})))?;
        optional(&answer["key"])
            .map(|key| format!("https://{}/browse/{key}", self.host))
            .ok_or_else(|| "Jira didn't say where it is.".into())
    }
}

/// The dates a form of Jira has. The start date is a field each site has with
/// an id of its own, so it's found by its name.
#[derive(Debug, Default, PartialEq)]
struct DateFields {
    has_due: bool,
    start: Option<String>,
}

impl DateFields {
    fn of<'a>(fields: impl Iterator<Item = (&'a str, &'a Value)>) -> Self {
        let mut found = Self::default();
        for (id, field) in fields {
            if id == "duedate" {
                found.has_due = true;
            } else if field["schema"]["type"] == "date" && is_start(&field["name"]) {
                found.start = Some(id.to_owned());
            }
        }
        found
    }

    /// Adds the dates to a new issue, or says which one its form lacks.
    fn fill(
        self,
        fields: &mut Value,
        start: &Option<Day>,
        due: &Option<Day>,
    ) -> Result<(), String> {
        if let Some(day) = due {
            if !self.has_due {
                return Err("New issues of this project have no due date on Jira.".into());
            }
            fields["duedate"] = json!(day.on);
        }
        if let Some(day) = start {
            let id = self
                .start
                .ok_or("New issues of this project have no start date on Jira.")?;
            fields[id] = json!(day.on);
        }
        Ok(())
    }
}

fn is_start(name: &Value) -> bool {
    name.as_str()
        .is_some_and(|name| name.trim().eq_ignore_ascii_case("start date"))
}

fn each_field(fields: &Value) -> impl Iterator<Item = (&str, &Value)> {
    fields
        .as_object()
        .into_iter()
        .flatten()
        .map(|(id, field)| (id.as_str(), field))
}

/// When it starts, whichever field its site keeps that in.
fn start_date(issue: &Value) -> Option<String> {
    each_field(&issue["names"])
        .filter(|(_, name)| is_start(name))
        .find_map(|(id, _)| optional(&issue["fields"][id]))
}

fn comments_from(key: &str, start: u64) -> String {
    format!("/issue/{key}/comment?startAt={start}&maxResults=100&orderBy=-created")
}

/// The document as the page takes it. No text at all is empty.
fn written(document: &Value) -> String {
    match document {
        Value::Null => String::new(),
        document => document.to_string(),
    }
}

/// A page of comments, which come the latest first.
fn comment_page(comments: &Value, start: u64) -> CommentPage {
    let read = list(&comments["comments"]);
    let end = start + read.len() as u64;
    CommentPage {
        comments: read
            .iter()
            .rev()
            .map(|comment| Comment {
                id: text(&comment["id"]),
                person: person(&comment["author"]),
                body: written(&comment["body"]),
                at: date(&comment["created"]).unwrap_or_default(),
                is_internal: comment["jsdPublic"] == false,
                reactions: Vec::new(),
            })
            .collect(),
        older_comments: (!read.is_empty() && comments["total"].as_u64().unwrap_or_default() > end)
            .then(|| end.to_string()),
    }
}

/// The document the page wrote, as JSON. Empty is no text at all.
fn document(body: &str) -> Result<Value, String> {
    if body.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str::<Value>(body)
        .ok()
        .filter(|value| value.is_null() || value["type"] == "doc")
        .ok_or_else(|| "That text isn't in Jira's format.".into())
}

/// A comment's document with a link to each file after its text.
fn with_links(mut document: Value, files: &[NewFile], urls: &[String]) -> Value {
    if document.is_null() {
        document = json!({"type": "doc", "version": 1, "content": []});
    }
    if let Some(content) = document["content"].as_array_mut() {
        content.extend(files.iter().zip(urls).map(|(file, url)| {
            json!({"type": "paragraph", "content": [{
                "type": "text",
                "text": file.name,
                "marks": [{"type": "link", "attrs": {"href": url}}],
            }]})
        }));
    }
    document
}

/// Jira writes `+0000` where every date reader wants `+00:00`.
fn date(value: &Value) -> Option<String> {
    let date = optional(value)?;
    let (head, zone) = date.split_at_checked(date.len().saturating_sub(5))?;
    let is_short = zone.starts_with(['+', '-']) && zone[1..].bytes().all(|b| b.is_ascii_digit());
    Some(if is_short && head.contains('T') {
        format!("{head}{}:{}", &zone[..3], &zone[3..])
    } else {
        date
    })
}

fn person(value: &Value) -> Option<Person> {
    let id = optional(&value["accountId"])?;
    Some(Person {
        login: optional(&value["displayName"]).unwrap_or_else(|| id.clone()),
        id: Some(id),
        avatar_url: optional(&value["avatarUrls"]["48x48"]),
        is_bot: value["accountType"] == "app",
    })
}

fn plain_label(name: String) -> Label {
    Label {
        name,
        id: None,
        color: None,
    }
}

fn state(status: &Value) -> State {
    State {
        category: if status["statusCategory"]["key"] == "done" {
            Category::Closed
        } else {
            Category::Open
        },
        name: text(&status["name"]),
        color: None,
    }
}

/// Files go on the issue, not on the comment, so nothing says they're as
/// internal as the comment is.
const NOT_ON_A_SERVICE_DESK: &str =
    "rcode doesn't attach files on a service desk, where the customer could see them.";

fn is_service_desk(issue: &Value) -> bool {
    issue["fields"]["project"]["projectTypeKey"] == "service_desk"
}

fn summary(issue: &Value, host: &str) -> Option<IssueSummary> {
    let fields = &issue["fields"];
    let key = optional(&issue["key"])?;
    let state = state(&fields["status"]);
    Some(IssueSummary {
        tracker: Tracker::Jira,
        host: host.into(),
        place: text(&fields["project"]["name"]),
        url: format!("https://{host}/browse/{key}"),
        key,
        title: text(&fields["summary"]),
        author: person(&fields["reporter"]),
        created_at: date(&fields["created"]).unwrap_or_default(),
        updated_at: date(&fields["updated"]).unwrap_or_default(),
        closed_at: date(&fields["resolutiondate"]).filter(|_| state.category == Category::Closed),
        state,
        assignees: person(&fields["assignee"]).into_iter().collect(),
        labels: list(&fields["labels"])
            .iter()
            .filter_map(optional)
            .map(plain_label)
            .collect(),
        comment_count: None,
        priority: None,
        due_at: optional(&fields["duedate"]),
    })
}

/// Where the workflow lets it go, with the move that takes it there. When two
/// moves reach the same state, they go by their own names.
fn moves(issue: &Value) -> Vec<(State, String)> {
    let transitions = list(&issue["transitions"]);
    transitions
        .iter()
        .filter_map(|transition| {
            let mut state = state(&transition["to"]);
            let reaching = transitions
                .iter()
                .filter(|other| other["to"]["name"] == transition["to"]["name"])
                .count();
            if reaching > 1 {
                state.name = text(&transition["name"]);
            }
            Some((state, optional(&transition["id"])?))
        })
        .collect()
}

fn events(history: &Value) -> Vec<Event> {
    let items = list(&history["items"]);
    // Jira records a resolution beside the change that closes or reopens it.
    let resolution = items.iter().find(|item| item["field"] == "resolution");
    let mut found = Vec::new();
    let mut add = |kind, detail: Option<String>| {
        found.push(Event {
            id: format!("{}:{}", text(&history["id"]), found.len()),
            kind,
            person: person(&history["author"]),
            at: date(&history["created"]).unwrap_or_default(),
            detail,
            url: None,
        });
    };
    for item in items {
        let from = optional(&item["fromString"]);
        let to = optional(&item["toString"]);
        match item["field"].as_str() {
            Some("status") => {
                let kind = match resolution.map(|one| one["toString"].is_string()) {
                    None => EventKind::StateChanged,
                    Some(true) => EventKind::Closed,
                    Some(false) => EventKind::Reopened,
                };
                add(kind, to);
            }
            Some("labels") => {
                let (from, to) = (from.unwrap_or_default(), to.unwrap_or_default());
                let had: Vec<_> = from.split_whitespace().collect();
                let has: Vec<_> = to.split_whitespace().collect();
                for label in has.iter().filter(|label| !had.contains(label)) {
                    add(EventKind::Labeled, Some((*label).to_owned()));
                }
                for label in had.iter().filter(|label| !has.contains(label)) {
                    add(EventKind::Unlabeled, Some((*label).to_owned()));
                }
            }
            Some("assignee") => match (from, to) {
                (_, Some(to)) => add(EventKind::Assigned, Some(to)),
                (Some(from), None) => add(EventKind::Unassigned, Some(from)),
                _ => {}
            },
            Some("summary") => add(EventKind::Renamed, to),
            _ => {}
        }
    }
    found
}

fn detail(issue: &Value, comments: &Value, allowed: &Value, host: &str) -> Option<IssueDetail> {
    let summary = summary(issue, host)?;
    let mut states: Vec<State> = vec![summary.state.clone()];
    let mut ranked: Vec<_> = list(&issue["transitions"])
        .iter()
        .zip(moves(issue))
        .collect();
    ranked.sort_by_key(|(transition, _)| {
        ORDER
            .iter()
            .position(|key| transition["to"]["statusCategory"]["key"] == *key)
            .unwrap_or(1)
    });
    for (_, (state, _)) in ranked {
        if !states.iter().any(|one| one.name == state.name) {
            states.push(state);
        }
    }
    let mut events: Vec<_> = list(&issue["changelog"]["histories"])
        .iter()
        .flat_map(events)
        .collect();
    events.sort_by(|a, b| a.at.cmp(&b.at));
    let may = |name: &str| allowed["permissions"][name]["havePermission"] != false;
    let dates = DateFields::of(each_field(&issue["editmeta"]["fields"]));
    Some(IssueDetail {
        body: written(&issue["fields"]["description"]),
        format: Format::Adf,
        page: comment_page(comments, 0),
        reactions: Vec::new(),
        events,
        linked_pull_requests: Vec::new(),
        states,
        permissions: Permissions {
            edit: may("EDIT_ISSUES"),
            state: may("TRANSITION_ISSUES"),
            comment: may("ADD_COMMENTS"),
            labels: may("EDIT_ISSUES"),
            assignees: may("ASSIGN_ISSUES"),
            // Its API has no reactions.
            react: false,
        },
        has_one_assignee: true,
        has_priority: false,
        schedule: Schedule {
            start: dates.start.is_some(),
            due: dates.has_due,
            estimate: false,
        },
        start_at: start_date(issue),
        estimate_minutes: None,
        comments_internally: is_service_desk(issue),
        attaches: if is_service_desk(issue) {
            Attaches::Nothing
        } else {
            Attaches::Anything
        },
        summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(name: &str, category: &str) -> Value {
        json!({"name": name, "statusCategory": {"key": category}})
    }

    fn issue() -> Value {
        json!({
            "key": "OPS-4",
            "fields": {
                "summary": "Rotate", "status": status("To Do", "new"),
                "reporter": {"accountId": "a1", "displayName": "Ana"},
                "assignee": null, "labels": ["infra"],
                "created": "2026-01-01T10:00:00.000+0000", "updated": "2026-01-02T10:00:00.000-0600",
                "duedate": "2026-03-01", "description": {"type": "doc", "version": 1, "content": []},
                "project": {"name": "Operations", "projectTypeKey": "service_desk"}
            },
            "transitions": [
                {"id": "31", "name": "Resolve", "to": status("Done", "done")},
                {"id": "41", "name": "Cancel", "to": status("Done", "done")},
                {"id": "21", "name": "Start", "to": status("Doing", "indeterminate")}
            ],
            "changelog": {"histories": [{
                "id": "9", "created": "2026-01-01T11:00:00.000+0000", "author": {"accountId": "a1"},
                "items": [
                    {"field": "status", "fromString": "Done", "toString": "To Do"},
                    {"field": "resolution", "fromString": "Done", "toString": null},
                    {"field": "labels", "fromString": "old infra", "toString": "infra new"}
                ]
            }]}
        })
    }

    #[test]
    fn links_files_after_the_text() {
        let file = NewFile {
            path: "/copies/2-log.txt".into(),
            name: "log.txt".into(),
            mime: "text/plain".into(),
        };
        let urls = ["https://acme.atlassian.net/rest/api/3/attachment/content/1".to_owned()];
        let alone = with_links(Value::Null, std::slice::from_ref(&file), &urls);
        assert_eq!(alone["content"][0]["content"][0]["text"], "log.txt");
        assert_eq!(
            alone["content"][0]["content"][0]["marks"][0]["attrs"]["href"],
            urls[0].as_str()
        );
        let written = json!({"type": "doc", "version": 1, "content": [{"type": "rule"}]});
        let both = with_links(written, &[file], &urls);
        assert_eq!(both["content"][0]["type"], "rule");
        assert_eq!(both["content"][1]["type"], "paragraph");
    }

    #[test]
    fn reads_an_issue_and_its_moves() {
        let comments = json!({"total": 5, "comments": [
            {"id": "2", "created": "2026-01-03T10:00:00.000+0000", "body": {"type": "doc"}, "jsdPublic": false}
        ]});
        let detail = detail(&issue(), &comments, &Value::Null, "acme.atlassian.net").unwrap();
        assert_eq!(
            detail.summary.url,
            "https://acme.atlassian.net/browse/OPS-4"
        );
        assert_eq!(detail.summary.created_at, "2026-01-01T10:00:00.000+00:00");
        assert_eq!(detail.summary.updated_at, "2026-01-02T10:00:00.000-06:00");
        let states: Vec<_> = detail.states.iter().map(|state| &state.name[..]).collect();
        assert_eq!(states, ["To Do", "Doing", "Resolve", "Cancel"]);
        assert_eq!(detail.page.older_comments.as_deref(), Some("1"));
        assert!(detail.page.comments[0].is_internal);
        assert_eq!(comment_page(&comments, 4).older_comments, None);
        assert!(detail.comments_internally);
        assert_eq!(detail.attaches, Attaches::Nothing);
        let kinds: Vec<_> = detail.events.iter().map(|event| event.kind).collect();
        assert_eq!(
            kinds,
            [
                EventKind::Reopened,
                EventKind::Labeled,
                EventKind::Unlabeled
            ]
        );
    }

    #[test]
    fn finds_the_start_date_by_its_name() {
        let mut issue = issue();
        issue["names"] = json!({"customfield_7": "Start date", "duedate": "Due date"});
        issue["fields"]["customfield_7"] = json!("2026-02-01");
        issue["editmeta"] = json!({"fields": {
            "duedate": {"name": "Due date", "schema": {"type": "date"}},
            "customfield_7": {"name": "Start date", "schema": {"type": "date"}},
            "customfield_8": {"name": "Start date", "schema": {"type": "string"}}
        }});
        let detail = detail(&issue, &Value::Null, &Value::Null, "a.atlassian.net").unwrap();
        assert_eq!(detail.start_at.as_deref(), Some("2026-02-01"));
        assert!(detail.schedule.start && detail.schedule.due);
        assert_eq!(
            DateFields::of(each_field(&issue["editmeta"]["fields"])).start,
            Some("customfield_7".into())
        );
    }

    #[test]
    fn a_new_issue_only_takes_dates_its_form_has() {
        let day = Some(Day {
            on: "2026-05-04".into(),
            at: 0,
        });
        let form = || DateFields {
            has_due: true,
            start: None,
        };
        let mut fields = json!({});
        form().fill(&mut fields, &None, &day).unwrap();
        assert_eq!(fields, json!({"duedate": "2026-05-04"}));
        assert!(form().fill(&mut fields, &day, &None).is_err());
    }

    #[test]
    fn permissions_it_was_told_it_lacks_are_off() {
        let allowed = json!({"permissions": {"EDIT_ISSUES": {"havePermission": false}}});
        let detail = detail(&issue(), &Value::Null, &allowed, "a.atlassian.net").unwrap();
        assert!(!detail.permissions.edit && !detail.permissions.labels);
        assert!(detail.permissions.comment);
    }

    #[test]
    fn a_token_only_goes_to_jira_cloud() {
        assert_eq!(site_host("Acme").as_deref(), Some("acme.atlassian.net"));
        assert_eq!(
            site_host("https://acme.atlassian.net/jira/x").as_deref(),
            Some("acme.atlassian.net")
        );
        for site in ["", "evil.com", "acme.atlassian.net.evil.com", "a@b", "a:80"] {
            assert_eq!(site_host(site), None, "{site}");
        }
    }

    #[test]
    fn only_takes_text_in_jiras_format() {
        assert_eq!(document(" ").unwrap(), Value::Null);
        assert!(document(r#"{"type":"doc","version":1,"content":[]}"#).is_ok());
        assert!(document("# Hello").is_err());
    }
}
