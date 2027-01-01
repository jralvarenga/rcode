//! ClickUp, over its API v2 with a personal token. An issue is a task, its
//! labels are the space's tags, and it's created in a list.
use super::http::{Auth, Http, refusal};
use super::store::{Connection, Form};
use super::{
    Attaches, CANT_READ_OLDER, Category, Change, Comment, CommentPage, Day, Format, IssueChoices,
    IssueDetail, IssueInbox, IssueSummary, Label, Link, Lists, NewFile, NewIssue, Permissions,
    Person, Place, Schedule, Source, State, Tracker, all_of, check_unchanged, color, encode, files,
    from_millis, list, optional, text,
};
use crate::pull_request_view::Job;
use reqwest::Method;
use serde_json::{Value, json};
use std::{
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const NAME: &str = "ClickUp";
const HOST: &str = "app.clickup.com";
/// ClickUp counts a key's calls by the minute.
const LIMIT_RESETS_AFTER: Duration = Duration::from_secs(61);
/// How often one read waits for that before it gives up.
const MAX_WAITS: usize = 4;
/// How far back closed tasks go.
const CLOSED_DAYS: u128 = 60;
const DAY: u128 = 24 * 60 * 60 * 1000;
const MINUTE: i64 = 60 * 1000;
/// How many comments ClickUp sends at once.
const COMMENTS: usize = 25;

pub(super) struct Clickup {
    http: Http,
    login: String,
    id: String,
}

/// Checks a token, and says whose it is.
pub(super) fn connect(form: Form) -> Result<Connection, String> {
    let token = form.token.trim().to_owned();
    if !token.starts_with("pk_") || token.contains(char::is_whitespace) {
        return Err("Paste a personal API token from ClickUp. It starts with pk_.".into());
    }
    let mut connection = Connection {
        host: HOST.into(),
        login: String::new(),
        id: String::new(),
        email: None,
        token,
        reference: None,
    };
    let me = person(&Clickup::new(&connection)?.http.get("/user")?["user"])
        .ok_or("ClickUp couldn't be read.")?;
    connection.login = me.login;
    connection.id = me.id.unwrap_or_default();
    Ok(connection)
}

impl Clickup {
    pub(super) fn new(connection: &Connection) -> Result<Self, String> {
        Ok(Self {
            http: Http::new(
                NAME,
                "https://api.clickup.com/api/v2".into(),
                Auth::Key(connection.token.clone()),
            )?,
            login: connection.login.clone(),
            id: connection.id.clone(),
        })
    }

    fn teams(&self) -> Result<Vec<String>, String> {
        Ok(list(&self.http.get("/team")?["teams"])
            .iter()
            .filter_map(|team| optional(&team["id"]))
            .collect())
    }

    fn put(&self, link: &Link, body: Value) -> Result<(), String> {
        self.http
            .send(Method::PUT, &task(link, "", ""), Some(&body))
            .map(|_| ())
    }

    fn get_all(&self, paths: &[String]) -> Result<Vec<Value>, String> {
        all_of(
            NAME,
            paths
                .iter()
                .map(|path| Box::new(move || self.http.get(path)) as Job<_>)
                .collect(),
        )
    }
}

/// A task's address. A custom id, like `WEB-12`, only means something in its
/// workspace.
fn task(link: &Link, part: &str, query: &str) -> String {
    let mut query = query.to_owned();
    if !link.place.is_empty() {
        if !query.is_empty() {
            query.push('&');
        }
        query.push_str(&format!("custom_task_ids=true&team_id={}", link.place));
    }
    let mark = if query.is_empty() { "" } else { "?" };
    format!("/task/{}{part}{mark}{query}", link.key)
}

impl Source for Clickup {
    fn inbox(&self, _repositories: &[String]) -> Result<IssueInbox, String> {
        let teams = self.teams()?;
        let since = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis()
            .saturating_sub(CLOSED_DAYS * DAY);
        let me = &self.id;
        let paths: Vec<String> = teams
            .iter()
            .flat_map(|team| {
                let tasks = format!("/team/{team}/task?order_by=updated&subtasks=true");
                [
                    format!("{tasks}&assignees[]={me}"),
                    tasks.clone(),
                    format!("{tasks}&assignees[]={me}&include_closed=true&date_updated_gt={since}"),
                ]
            })
            .collect();
        let answers = self.get_all(&paths)?;
        let mut assigned = Vec::new();
        let mut created = Vec::new();
        let mut others = Vec::new();
        let mut closed = Vec::new();
        for (at, answer) in answers.iter().enumerate() {
            for task in list(&answer["tasks"]) {
                let Some(issue) = summary(task) else { continue };
                if issue.state.category == Category::Closed {
                    // Those that are done but not closed come in every list.
                    let is_mine = at % 3 != 1 || is_by(&issue, me);
                    if is_mine {
                        closed.push(issue);
                    }
                } else if at % 3 != 1 {
                    assigned.push(issue);
                } else if is_by(&issue, me) {
                    created.push(issue);
                } else {
                    others.push(issue);
                }
            }
        }
        Ok(Lists {
            login: self.login.clone(),
            // Its API has no filter for who created a task, nor for who
            // follows it.
            notice: list(&answers.get(1).unwrap_or(&Value::Null)["tasks"])
                .len()
                .ge(&100)
                .then(|| {
                    "ClickUp only sends its last 100 tasks here, so older ones you created may be missing."
                        .to_owned()
                }),
            assigned,
            created,
            involved: Vec::new(),
            others,
            closed,
        }
        .into_inbox())
    }

    fn detail(&self, link: &Link) -> Result<IssueDetail, String> {
        let answers = self.get_all(&[
            task(link, "", "include_markdown_description=true"),
            task(link, "/comment", ""),
        ])?;
        let list_id = text(&answers[0]["list"]["id"]);
        // The list knows its states. Without them it still reads.
        let states = self
            .http
            .get(&format!("/list/{}", encode(&list_id)))
            .unwrap_or_default();
        detail(&answers[0], &answers[1], &states["statuses"])
            .ok_or_else(|| "ClickUp couldn't be read.".into())
    }

    fn older_comments(&self, link: &Link, before: &str) -> Result<CommentPage, String> {
        // When the oldest one read was written, and its id.
        let is_number = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
        let (date, id) = before
            .split_once(':')
            .filter(|(date, id)| is_number(date) && is_number(id))
            .ok_or(CANT_READ_OLDER)?;
        let query = format!("start={date}&start_id={id}");
        let answer = self.http.get(&task(link, "/comment", &query))?;
        Ok(comment_page(&answer))
    }

    fn choices(&self, link: &Link) -> Result<IssueChoices, String> {
        let current = self.http.get(&task(link, "", ""))?;
        let answers = self.get_all(&[
            format!("/list/{}/member", encode(&text(&current["list"]["id"]))),
            format!("/space/{}/tag", encode(&text(&current["space"]["id"]))),
        ])?;
        Ok(IssueChoices {
            people: list(&answers[0]["members"])
                .iter()
                .filter_map(person)
                .collect(),
            labels: list(&answers[1]["tags"]).iter().filter_map(label).collect(),
        })
    }

    fn edit(&self, link: &Link, change: &Change) -> Result<(), String> {
        match change {
            Change::Title { title } => self.put(link, json!({"name": title.trim()})),
            Change::Body { body, expected } => {
                let current =
                    self.http
                        .get(&task(link, "", "include_markdown_description=true"))?;
                check_unchanged(&written(&current), expected)?;
                // ClickUp only empties a description that is sent as a space.
                let body = if body.trim().is_empty() { " " } else { body };
                self.put(link, json!({"markdown_content": body}))
            }
            Change::State { name } => self.put(link, json!({"status": name})),
            Change::Label { id, add } => {
                let method = if *add { Method::POST } else { Method::DELETE };
                let path = task(link, &format!("/tag/{}", encode(id)), "");
                self.http.send(method, &path, None).map(|_| ())
            }
            Change::Assignee { id, add } => {
                let id: i64 = id
                    .parse()
                    .map_err(|_| "ClickUp doesn't know that person.")?;
                let (added, removed) = if *add {
                    (vec![id], vec![])
                } else {
                    (vec![], vec![id])
                };
                self.put(link, json!({"assignees": {"add": added, "rem": removed}}))
            }
            Change::Comment { body } => self
                .http
                .send(
                    Method::POST,
                    &task(link, "/comment", ""),
                    Some(&json!({"comment_markdown": body, "notify_all": false})),
                )
                .map(|_| ()),
            Change::Priority { level } => self.put(link, json!({"priority": level})),
            Change::Schedule {
                start,
                due,
                estimate_minutes,
            } => self.put(link, schedule(start, due, *estimate_minutes)),
            Change::Reaction { .. } => Err("ClickUp doesn't let rcode react.".into()),
        }
    }

    fn comment_with_files(&self, link: &Link, body: &str, files: &[NewFile]) -> Result<(), String> {
        let links = files::upload_all(&link.id(), files, |file| {
            let answer = self
                .http
                .upload(&task(link, "/attachment", ""), "attachment", file)?;
            let url = optional(&answer["url"]).ok_or("ClickUp didn't keep the file.")?;
            Ok(file.link(&url))
        })?;
        let body = files::append(body, &links);
        self.edit(link, &Change::Comment { body })
    }

    fn places(&self, _repositories: &[String]) -> Result<Vec<Place>, String> {
        let of = |answers: Vec<Value>, field: &str| -> Vec<(String, String)> {
            answers
                .iter()
                .flat_map(|answer| list(&answer[field]))
                .filter_map(|one| Some((optional(&one["id"])?, text(&one["name"]))))
                .collect()
        };
        let spaces: Vec<_> = self
            .teams()?
            .iter()
            .map(|team| format!("/team/{team}/space?archived=false"))
            .collect();
        let spaces = of(self.get_all(&spaces)?, "spaces");
        let mut places = Vec::new();
        let mut waits = MAX_WAITS;
        // A few spaces at a time, since each is two calls of ClickUp's 100 a
        // minute.
        for some in spaces.chunks(8) {
            let paths: Vec<_> = some
                .iter()
                .flat_map(|(id, _)| {
                    let id = encode(id);
                    [
                        format!("/space/{id}/folder?archived=false"),
                        format!("/space/{id}/list?archived=false"),
                    ]
                })
                .collect();
            let answers = patiently(&mut waits, || self.get_all(&paths), thread::sleep)?;
            for ((_, space), found) in some.iter().zip(answers.chunks(2)) {
                places.extend(lists_of(space, &found[0], &found[1]));
            }
        }
        Ok(places)
    }

    fn create(&self, issue: &NewIssue) -> Result<String, String> {
        let mut body = schedule(&issue.start, &issue.due, issue.estimate_minutes);
        body["name"] = json!(issue.title.trim());
        body["markdown_content"] = json!(issue.body);
        body["priority"] = json!(issue.priority);
        let answer = self.http.send(
            Method::POST,
            &format!("/list/{}/task", encode(&issue.place)),
            Some(&body),
        )?;
        optional(&answer["url"]).ok_or_else(|| "ClickUp didn't say where it is.".into())
    }
}

/// Reads again after ClickUp's minute is over when it asked to slow down, as
/// it does with the calls that a workspace with many spaces takes.
fn patiently<T>(
    waits: &mut usize,
    read: impl Fn() -> Result<T, String>,
    wait: impl Fn(Duration),
) -> Result<T, String> {
    loop {
        match read() {
            Err(error) if *waits > 0 && error == refusal(NAME, 429, None) => {
                *waits -= 1;
                wait(LIMIT_RESETS_AFTER);
            }
            answer => return answer,
        }
    }
}

fn is_by(issue: &IssueSummary, id: &str) -> bool {
    issue
        .author
        .as_ref()
        .is_some_and(|author| author.id.as_deref() == Some(id))
}

/// The lists of a space, named by where they are: `Space / Folder / List`.
fn lists_of(space: &str, folders: &Value, lists: &Value) -> Vec<Place> {
    let place = |list: &Value, path: &str| {
        Some(Place {
            id: optional(&list["id"])?,
            name: format!("{path} / {}", text(&list["name"])),
        })
    };
    let mut places: Vec<_> = list(&lists["lists"])
        .iter()
        .filter_map(|list| place(list, space))
        .collect();
    for folder in list(&folders["folders"]) {
        let path = format!("{space} / {}", text(&folder["name"]));
        places.extend(
            list(&folder["lists"])
                .iter()
                .filter_map(|list| place(list, &path)),
        );
    }
    places
}

/// The dates and estimate as ClickUp takes them: days, without a time.
fn schedule(start: &Option<Day>, due: &Option<Day>, estimate_minutes: Option<i64>) -> Value {
    json!({
        "start_date": start.as_ref().map(|day| day.at),
        "start_date_time": false,
        "due_date": due.as_ref().map(|day| day.at),
        "due_date_time": false,
        "time_estimate": estimate_minutes.map(|minutes| minutes.saturating_mul(MINUTE)),
    })
}

fn person(value: &Value) -> Option<Person> {
    let id = value["id"].as_i64()?;
    // ClickUp's own automations have a negative id.
    let is_bot = id < 0;
    Some(Person {
        login: optional(&value["username"])
            .or_else(|| is_bot.then(|| "ClickUp".to_owned()))
            .unwrap_or_else(|| "Someone".into()),
        id: Some(id.to_string()),
        avatar_url: optional(&value["profilePicture"]),
        is_bot,
    })
}

fn label(tag: &Value) -> Option<Label> {
    Some(Label {
        name: optional(&tag["name"])?,
        id: None,
        color: color(&tag["tag_bg"]),
    })
}

fn state(status: &Value) -> State {
    State {
        category: if matches!(status["type"].as_str(), Some("closed" | "done")) {
            Category::Closed
        } else {
            Category::Open
        },
        name: text(&status["status"]),
        color: color(&status["color"]),
    }
}

fn written(task: &Value) -> String {
    let text = optional(&task["markdown_description"])
        .or_else(|| optional(&task["description"]))
        .unwrap_or_default();
    if text.trim().is_empty() {
        String::new()
    } else {
        text
    }
}

fn number(value: &Value) -> Option<i64> {
    value.as_i64().or_else(|| value.as_str()?.parse().ok())
}

fn summary(task: &Value) -> Option<IssueSummary> {
    let id = optional(&task["id"])?;
    let state = state(&task["status"]);
    Some(IssueSummary {
        tracker: Tracker::Clickup,
        host: HOST.into(),
        place: text(&task["list"]["name"]),
        url: format!("https://{HOST}/t/{id}"),
        key: optional(&task["custom_id"]).unwrap_or(id),
        title: text(&task["name"]),
        author: person(&task["creator"]),
        created_at: from_millis(&task["date_created"]).unwrap_or_default(),
        updated_at: from_millis(&task["date_updated"]).unwrap_or_default(),
        closed_at: from_millis(&task["date_closed"]).or_else(|| from_millis(&task["date_done"])),
        assignees: list(&task["assignees"]).iter().filter_map(person).collect(),
        labels: list(&task["tags"]).iter().filter_map(label).collect(),
        comment_count: None,
        priority: number(&task["priority"]["id"])
            .and_then(|level| u8::try_from(level).ok())
            .filter(|level| (1..=4).contains(level)),
        due_at: from_millis(&task["due_date"]),
        state,
    })
}

/// A page of comments, which come the latest first.
fn comment_page(answer: &Value) -> CommentPage {
    let found = list(&answer["comments"]);
    let comments = found
        .iter()
        .rev()
        .map(|comment| Comment {
            id: text(&comment["id"]),
            person: person(&comment["user"]),
            body: text(&comment["comment_text"]),
            at: from_millis(&comment["date"]).unwrap_or_default(),
            is_internal: false,
            reactions: Vec::new(),
        })
        .collect();
    let oldest = found.last().filter(|_| found.len() >= COMMENTS);
    CommentPage {
        comments,
        older_comments: oldest.and_then(|comment| {
            Some(format!(
                "{}:{}",
                number(&comment["date"])?,
                number(&comment["id"])?
            ))
        }),
    }
}

fn detail(task: &Value, comments: &Value, statuses: &Value) -> Option<IssueDetail> {
    let summary = summary(task)?;
    let mut states: Vec<_> = list(statuses).iter().map(state).collect();
    if !states.iter().any(|one| one.name == summary.state.name) {
        states.insert(0, summary.state.clone());
    }
    Some(IssueDetail {
        body: written(task),
        format: Format::Markdown,
        page: comment_page(comments),
        reactions: Vec::new(),
        events: Vec::new(),
        linked_pull_requests: Vec::new(),
        states,
        permissions: Permissions {
            // Its API has no way to react to a task or a comment.
            react: false,
            ..Permissions::ALL
        },
        has_one_assignee: false,
        has_priority: true,
        schedule: Schedule {
            start: true,
            due: true,
            estimate: true,
        },
        start_at: from_millis(&task["start_date"]),
        estimate_minutes: number(&task["time_estimate"]).map(|millis| millis / MINUTE),
        comments_internally: false,
        attaches: Attaches::Anything,
        summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn waits_for_the_limit_and_goes_on_a_few_times_only() {
        let (reads, slept) = (Cell::new(0), Cell::new(0));
        let slow = || Err::<u8, _>(refusal(NAME, 429, None));
        let sleep = |_| slept.set(slept.get() + 1);

        let mut waits = 2;
        let answer = patiently(
            &mut waits,
            || {
                reads.set(reads.get() + 1);
                if reads.get() == 1 { slow() } else { Ok(7) }
            },
            sleep,
        );
        assert_eq!((answer, slept.get(), waits), (Ok(7), 1, 1));

        assert!(patiently(&mut waits, slow, sleep).is_err());
        assert_eq!((slept.get(), waits), (2, 0));

        let mut waits = 2;
        assert!(patiently(&mut waits, || Err::<u8, _>("No.".into()), sleep).is_err());
        assert_eq!((slept.get(), waits), (2, 2));
    }

    fn found() -> Value {
        json!({
            "id": "86abc", "custom_id": null, "name": "Landing", "markdown_description": "**Hi**",
            "status": {"status": "in progress", "type": "custom", "color": "#5f55ee"},
            "date_created": "1767225600000", "date_updated": "1767225600000", "date_closed": null,
            "creator": {"id": 5, "username": "Ana"},
            "assignees": [{"id": 6, "username": "Leo", "profilePicture": null}],
            "tags": [{"name": "web", "tag_bg": "#ff0000"}],
            "priority": {"id": "2", "priority": "high"}, "due_date": "1767225600000",
            "time_estimate": 5400000, "list": {"id": "1", "name": "Sprint"}
        })
    }

    #[test]
    fn reads_a_task() {
        let comments = json!({"comments": [
            {"id": "2", "comment_text": "Second", "date": "1767225700000", "user": {"id": -1}},
            {"id": "1", "comment_text": "First", "date": "1767225600000", "user": {"id": 5, "username": "Ana"}}
        ]});
        let statuses = json!([
            {"status": "to do", "type": "open"},
            {"status": "in progress", "type": "custom"},
            {"status": "complete", "type": "closed"}
        ]);
        let detail = detail(&found(), &comments, &statuses).unwrap();
        assert_eq!(detail.summary.url, "https://app.clickup.com/t/86abc");
        assert_eq!(detail.summary.priority, Some(2));
        assert_eq!(detail.estimate_minutes, Some(90));
        assert_eq!(detail.body, "**Hi**");
        assert_eq!(detail.page.comments[0].body, "First");
        assert_eq!(detail.page.older_comments, None);
        assert!(detail.page.comments[1].person.as_ref().unwrap().is_bot);
        assert_eq!(detail.states.len(), 3);
        assert_eq!(detail.states[2].category, Category::Closed);
    }

    #[test]
    fn a_full_page_says_which_comment_the_next_one_goes_before() {
        let comments: Vec<_> = (0..COMMENTS)
            .map(|at| json!({"id": (900 - at).to_string(), "date": (5000 - at).to_string()}))
            .collect();
        let page = comment_page(&json!({"comments": comments}));
        assert_eq!(page.older_comments.as_deref(), Some("4976:876"));
    }

    #[test]
    fn a_custom_id_names_its_workspace() {
        let link = |url| Link::parse(url).unwrap();
        assert_eq!(
            task(&link("https://app.clickup.com/t/86abc"), "/comment", ""),
            "/task/86abc/comment"
        );
        assert_eq!(
            task(&link("https://app.clickup.com/t/9/WEB-1"), "", "a=1"),
            "/task/WEB-1?a=1&custom_task_ids=true&team_id=9"
        );
    }

    #[test]
    fn names_lists_by_where_they_are() {
        let folders = json!({"folders": [{"name": "Q1", "lists": [{"id": "2", "name": "Ads"}]}]});
        let lists = json!({"lists": [{"id": "1", "name": "Inbox"}]});
        let names: Vec<_> = lists_of("Prestige", &folders, &lists)
            .into_iter()
            .map(|place| place.name)
            .collect();
        assert_eq!(names, ["Prestige / Inbox", "Prestige / Q1 / Ads"]);
    }

    #[test]
    fn sends_estimates_in_milliseconds() {
        assert_eq!(schedule(&None, &None, Some(90))["time_estimate"], 5_400_000);
        assert_eq!(schedule(&None, &None, None)["due_date"], Value::Null);
    }
}
