//! GitLab's issues, through `glab api`, on gitlab.com or a self-managed
//! instance glab is signed in to.
use super::{
    Attaches, CANT_READ_OLDER, Category, Change, Comment, CommentPage, Emoji, Event, EventKind,
    Format, IssueChoices, IssueDetail, IssueInbox, IssueSummary, LISTED, Label, Link,
    LinkedPullRequest, Lists, NewFile, NewIssue, Permissions, Person, Place, Reaction, Schedule,
    Source, State, Template, TemplateFormat, Tracker, all_of, check_unchanged, color,
    count_reactions, encode, files, list, optional, signed_in, text,
};
use crate::accounts::HostId;
use crate::pull_request_view::{Cli, Host, Job};
use serde_json::{Value, json};

const CLI: Cli = Cli {
    binary: "glab",
    host: Host::Gitlab,
};

/// How many comments each page has, in both of GitLab's APIs.
const COMMENTS: usize = 100;
const MAX_TEMPLATES: usize = 40;

/// GitLab's names, in the order of `Emoji::ALL`.
const EMOJIS: [&str; 8] = [
    "thumbsup",
    "thumbsdown",
    "laughing",
    "tada",
    "confused",
    "heart",
    "rocket",
    "eyes",
];

/// The reactions to comments, which REST only gives one comment at a time.
const AWARDS: &str = "query($path: ID!, $iid: String!, $before: String) { \
     currentUser { username } project(fullPath: $path) { issue(iid: $iid) { \
     notes(filter: ONLY_COMMENTS, last: 100, before: $before) { \
     pageInfo { hasPreviousPage startCursor } \
     nodes { id awardEmoji { nodes { name user { username } } } } } } } }";

pub(super) struct Gitlab {
    hostname: String,
    login: String,
}

impl Gitlab {
    pub(super) fn new(hostname: &str) -> Result<Self, String> {
        let login = signed_in(HostId::Gitlab)
            .into_iter()
            .find(|(name, _)| name == hostname)
            .ok_or_else(|| format!("Sign in to GitLab at {hostname} in Settings → Accounts."))?
            .1;
        Ok(Self {
            hostname: hostname.to_owned(),
            login: login.unwrap_or_default(),
        })
    }

    fn args(&self, method: &str, endpoint: &str) -> Vec<String> {
        [
            "api",
            endpoint,
            "--hostname",
            &self.hostname,
            "--method",
            method,
        ]
        .map(str::to_owned)
        .into()
    }

    fn get(&self, endpoint: &str) -> Result<Value, String> {
        CLI.read_json(&self.args("GET", endpoint))
            .map_err(about_issue)
    }

    /// A change, whose body goes on stdin as JSON.
    fn send(&self, method: &str, endpoint: &str, body: &Value) -> Result<Value, String> {
        let mut args = self.args(method, endpoint);
        args.extend(["--input", "-", "--header", "Content-Type: application/json"].map(Into::into));
        let answer = CLI
            .write(&args, Some(&body.to_string()))
            .map_err(about_issue)?;
        Ok(serde_json::from_str(&answer).unwrap_or_default())
    }

    fn me(&self) -> Result<String, String> {
        if self.login.is_empty() {
            Ok(text(&self.get("user")?["username"]))
        } else {
            Ok(self.login.clone())
        }
    }

    /// The reactions to a page of comments. An instance too old to say them
    /// answers with nothing, and the comments still read.
    fn awards(&self, link: &Link, before: Option<&str>) -> Value {
        let body = json!({"query": AWARDS, "variables": {
            "path": link.place, "iid": link.key, "before": before,
        }});
        self.send("POST", "graphql", &body)
            .map(|mut answer| answer["data"].take())
            .unwrap_or_default()
    }

    fn react(&self, subject: &str, emoji: Emoji, add: bool) -> Result<(), String> {
        let name = EMOJIS[emoji as usize];
        let awards = format!("{subject}/award_emoji");
        let me = self.me()?;
        let found = self.get(&format!("{awards}?per_page=100"))?;
        let mine = list(&found)
            .iter()
            .find(|award| award["name"] == name && award["user"]["username"] == me.as_str())
            .and_then(|award| award["id"].as_i64());
        match (mine, add) {
            (None, true) => self
                .send("POST", &awards, &json!({"name": name}))
                .map(|_| ()),
            (Some(id), false) => CLI
                .write(&self.args("DELETE", &format!("{awards}/{id}")), None)
                .map(|_| ())
                .map_err(about_issue),
            _ => Ok(()),
        }
    }

    fn rows(&self, answer: &Value) -> Vec<IssueSummary> {
        list(answer)
            .iter()
            .filter_map(|issue| summary(issue, &self.hostname))
            .collect()
    }
}

impl Source for Gitlab {
    fn inbox(&self, repositories: &[String]) -> Result<IssueInbox, String> {
        let page =
            format!("order_by=updated_at&sort=desc&with_labels_details=true&per_page={LISTED}");
        let mut endpoints = vec![
            format!("issues?scope=assigned_to_me&state=opened&{page}"),
            format!("issues?scope=created_by_me&state=opened&{page}"),
            format!("issues?scope=assigned_to_me&state=closed&{page}"),
            format!("issues?scope=created_by_me&state=closed&{page}"),
        ];
        endpoints.extend(
            repositories
                .iter()
                .map(|path| format!("projects/{}/issues?state=opened&{page}", encode(path))),
        );
        let answers = crate::pull_request_view::together(
            endpoints
                .iter()
                .map(|endpoint| Box::new(move || self.get(endpoint)) as Job<_>)
                .collect(),
        );
        let mut lists: Vec<Vec<IssueSummary>> = Vec::new();
        let mut is_partial = false;
        for (at, answer) in answers.into_iter().enumerate() {
            match answer.unwrap_or_else(|| Err("GitLab didn't answer.".into())) {
                Ok(answer) => lists.push(self.rows(&answer)),
                // One project this account can't read doesn't hold back the rest.
                Err(_) if at >= 4 => is_partial = true,
                Err(error) => return Err(error),
            }
        }
        let others = lists.split_off(4).into_iter().flatten().collect();
        let mut closed = lists.split_off(2);
        let closed = closed.drain(..).flatten().collect();
        let created = lists.pop().unwrap_or_default();
        let assigned = lists.pop().unwrap_or_default();
        Ok(Lists {
            login: self.login.clone(),
            notice: is_partial
                .then(|| "Some of your projects on GitLab couldn't be read.".to_owned()),
            assigned,
            created,
            // GitLab has no search for the issues that mention someone.
            involved: Vec::new(),
            others,
            closed,
        }
        .into_inbox())
    }

    fn detail(&self, link: &Link) -> Result<IssueDetail, String> {
        let project = format!("projects/{}", encode(&link.place));
        let issue = format!("{project}/issues/{}", link.key);
        let endpoints = [
            issue.clone(),
            notes(&issue, "only_comments", 1),
            notes(&issue, "only_activity", 1),
            format!("{issue}/closed_by?per_page=50"),
            format!("{issue}/related_merge_requests?per_page=50"),
            format!("{project}/labels?per_page=100"),
            format!("{issue}/award_emoji?per_page=100"),
        ];
        let mut jobs: Vec<Job<Result<Value, String>>> = endpoints
            .iter()
            .map(|endpoint| Box::new(move || self.get(endpoint)) as Job<_>)
            .collect();
        jobs.push(Box::new(|| Ok(self.awards(link, None))));
        let mut answers = crate::pull_request_view::together(jobs)
            .into_iter()
            .map(|answer| answer.unwrap_or_else(|| Err("GitLab didn't answer.".into())));
        let mut next = || answers.next().unwrap_or(Ok(Value::Null));
        let issue = next()?;
        let comments = next()?;
        // The rest are extras.
        let activity = next().unwrap_or_default();
        let closing = next().unwrap_or_default();
        let related = next().unwrap_or_default();
        let colors = next().unwrap_or_default();
        let awards = next().unwrap_or_default();
        let on_comments = next().unwrap_or_default();
        let mut detail = detail(
            &issue,
            comment_page(&comments, &on_comments, 1),
            &activity,
            [&closing, &related],
            &colors,
            &self.hostname,
        )
        .ok_or("GitLab couldn't be read.")?;
        let me = match text(&on_comments["currentUser"]["username"]) {
            me if me.is_empty() => self.login.clone(),
            me => me,
        };
        detail.reactions = reactions(&awards, &me);
        Ok(detail)
    }

    fn older_comments(&self, link: &Link, before: &str) -> Result<CommentPage, String> {
        // The page, and where its reactions start in GitLab's other API.
        let (page, cursor) = before.split_once(':').unwrap_or((before, ""));
        let page: usize = page.parse().map_err(|_| CANT_READ_OLDER)?;
        let issue = format!("projects/{}/issues/{}", encode(&link.place), link.key);
        let endpoint = notes(&issue, "only_comments", page);
        let mut answers = all_of(
            "GitLab",
            vec![
                Box::new(|| self.get(&endpoint)) as Job<_>,
                Box::new(|| {
                    Ok(if cursor.is_empty() {
                        Value::Null
                    } else {
                        self.awards(link, Some(cursor))
                    })
                }),
            ],
        )?
        .into_iter();
        let mut next = || answers.next().unwrap_or_default();
        Ok(comment_page(&next(), &next(), page))
    }

    fn choices(&self, link: &Link) -> Result<IssueChoices, String> {
        let project = format!("projects/{}", encode(&link.place));
        let endpoints = [
            format!("{project}/members/all?per_page=100"),
            format!("{project}/labels?per_page=100"),
        ];
        let answers = all_of(
            "GitLab",
            endpoints
                .iter()
                .map(|endpoint| Box::new(move || self.get(endpoint)) as Job<_>)
                .collect(),
        )?;
        Ok(IssueChoices {
            people: list(&answers[0]).iter().filter_map(person).collect(),
            labels: list(&answers[1]).iter().filter_map(label).collect(),
        })
    }

    fn edit(&self, link: &Link, change: &Change) -> Result<(), String> {
        let issue = format!("projects/{}/issues/{}", encode(&link.place), link.key);
        let body = match change {
            Change::Title { title } => json!({"title": title.trim()}),
            Change::Body { body, expected } => {
                check_unchanged(&text(&self.get(&issue)?["description"]), expected)?;
                json!({"description": body})
            }
            Change::State { name } => match name.as_str() {
                "Open" => json!({"state_event": "reopen"}),
                "Closed" => json!({"state_event": "close"}),
                _ => return Err(format!("GitLab has no state “{name}”.")),
            },
            Change::Label { id, add: true } => json!({"add_labels": id}),
            Change::Label { id, add: false } => json!({"remove_labels": id}),
            Change::Assignee { id, add } => {
                let id: i64 = id.parse().map_err(|_| "GitLab doesn't know that person.")?;
                let current = self.get(&issue)?;
                json!({"assignee_ids": assignees(&current, id, *add)})
            }
            Change::Reaction {
                emoji,
                comment,
                add,
            } => {
                let subject = match comment {
                    Some(id) => {
                        let id: u64 = id.parse().map_err(|_| "GitLab has no such comment.")?;
                        format!("{issue}/notes/{id}")
                    }
                    None => issue,
                };
                return self.react(&subject, *emoji, *add);
            }
            Change::Comment { body } => {
                return self
                    .send("POST", &format!("{issue}/notes"), &json!({"body": body}))
                    .map(|_| ());
            }
            Change::Priority { .. } | Change::Schedule { .. } => {
                return Err("rcode can't set that on GitLab.".into());
            }
        };
        self.send("PUT", &issue, &body).map(|_| ())
    }

    fn comment_with_files(&self, link: &Link, body: &str, files: &[NewFile]) -> Result<(), String> {
        let endpoint = format!("projects/{}/uploads", encode(&link.place));
        let links = files::upload_all(&link.id(), files, |file| {
            let mut args = self.args("POST", &endpoint);
            // The last form of a value: what follows `@` is the file's path.
            let staged = files::stage(std::slice::from_ref(file))?;
            let path = staged.files[0].path.display();
            args.extend(["--form".into(), format!("file=@{path}")]);
            let answer: Value =
                serde_json::from_str(&CLI.upload(&args, None).map_err(about_issue)?)
                    .unwrap_or_default();
            // GitLab's own Markdown for it, which its pages can show.
            optional(&answer["markdown"]).ok_or_else(|| "GitLab didn't keep the file.".into())
        })?;
        let body = files::append(body, &links);
        self.edit(link, &Change::Comment { body })
    }

    fn places(&self, repositories: &[String]) -> Result<Vec<Place>, String> {
        let answer = self.get(
            "projects?membership=true&archived=false&with_issues_enabled=true&simple=true&order_by=last_activity_at&per_page=100",
        )?;
        let place = |path: String| Place {
            id: path.clone(),
            name: path,
        };
        let mut places: Vec<_> = repositories.iter().cloned().map(place).collect();
        for path in list(&answer)
            .iter()
            .filter_map(|project| optional(&project["path_with_namespace"]))
        {
            if !places.iter().any(|one| one.id.eq_ignore_ascii_case(&path)) {
                places.push(place(path));
            }
        }
        Ok(places)
    }

    fn templates(&self, place: &str) -> Result<Vec<Template>, String> {
        if !super::link::is_path(place) {
            return Err("That isn't a GitLab project.".into());
        }
        let folder = format!("projects/{}/templates/issues", encode(place));
        let listed = self.get(&format!("{folder}?per_page={MAX_TEMPLATES}"))?;
        let mut templates = Vec::new();
        // The list has no texts, and each is a call of its own.
        for some in list(&listed).chunks(8) {
            let texts: Vec<Value> = all_of(
                "GitLab",
                some.iter()
                    .map(|one| {
                        let endpoint = format!("{folder}/{}", encode(&text(&one["key"])));
                        Box::new(move || self.get(&endpoint)) as Job<_>
                    })
                    .collect(),
            )?;
            templates.extend(some.iter().zip(texts).filter_map(|(one, found)| {
                Some(Template {
                    id: optional(&one["key"])?,
                    name: text(&one["name"]),
                    about: String::new(),
                    title: String::new(),
                    body: text(&found["content"]),
                    format: TemplateFormat::Markdown,
                    labels: Vec::new(),
                    url: None,
                })
            }));
        }
        Ok(templates)
    }

    fn create(&self, issue: &NewIssue) -> Result<String, String> {
        if !super::link::is_path(&issue.place) {
            return Err("That isn't a GitLab project.".into());
        }
        let answer = self.send(
            "POST",
            &format!("projects/{}/issues", encode(&issue.place)),
            &json!({"title": issue.title.trim(), "description": issue.body}),
        )?;
        optional(&answer["web_url"]).ok_or_else(|| "GitLab didn't say where it is.".into())
    }
}

/// The CLI's words are about pull requests, which it's shared with.
fn about_issue(error: String) -> String {
    error.replace("that pull request", "that issue")
}

/// Everyone assigned after the change, since GitLab replaces them all.
fn assignees(issue: &Value, id: i64, add: bool) -> Vec<i64> {
    let mut ids: Vec<i64> = list(&issue["assignees"])
        .iter()
        .filter_map(|person| person["id"].as_i64())
        .filter(|one| *one != id)
        .collect();
    if add {
        ids.push(id);
    }
    ids
}

fn person(value: &Value) -> Option<Person> {
    Some(Person {
        login: optional(&value["username"])?,
        id: value["id"].as_i64().map(|id| id.to_string()),
        avatar_url: optional(&value["avatar_url"]),
        is_bot: value["bot"] == true,
    })
}

/// A label with its color, or only its name where GitLab sends just that.
fn label(value: &Value) -> Option<Label> {
    Some(Label {
        name: optional(value).or_else(|| optional(&value["name"]))?,
        id: None,
        color: color(&value["color"]),
    })
}

fn state(name: &str) -> State {
    State {
        category: if name == "Closed" {
            Category::Closed
        } else {
            Category::Open
        },
        name: name.into(),
        color: None,
    }
}

fn summary(issue: &Value, hostname: &str) -> Option<IssueSummary> {
    // `group/app#12`, which is the only place a list names the project.
    let place = issue["references"]["full"]
        .as_str()
        .and_then(|full| full.rsplit_once('#'))
        .map(|(path, _)| path.to_owned());
    Some(IssueSummary {
        tracker: Tracker::Gitlab,
        host: hostname.into(),
        place: place.unwrap_or_default(),
        key: issue["iid"].as_i64()?.to_string(),
        url: optional(&issue["web_url"])?,
        title: text(&issue["title"]),
        author: person(&issue["author"]),
        state: state(if issue["state"] == "closed" {
            "Closed"
        } else {
            "Open"
        }),
        created_at: text(&issue["created_at"]),
        updated_at: text(&issue["updated_at"]),
        closed_at: optional(&issue["closed_at"]),
        assignees: list(&issue["assignees"])
            .iter()
            .filter_map(person)
            .collect(),
        labels: list(&issue["labels"]).iter().filter_map(label).collect(),
        comment_count: issue["user_notes_count"].as_i64(),
        priority: None,
        due_at: optional(&issue["due_date"]),
    })
}

fn notes(issue: &str, kind: &str, page: usize) -> String {
    format!(
        "{issue}/notes?sort=desc&order_by=created_at&activity_filter={kind}&per_page={COMMENTS}&page={page}"
    )
}

/// Awards as they come from either API.
fn reactions(awards: &Value, me: &str) -> Vec<Reaction> {
    count_reactions(list(awards).iter().filter_map(|award| {
        let at = EMOJIS.iter().position(|name| award["name"] == *name)?;
        Some((Emoji::ALL[at], award["user"]["username"] == me))
    }))
}

/// A page of comments, which come the latest first, with their reactions.
fn comment_page(notes: &Value, awards: &Value, page: usize) -> CommentPage {
    let me = text(&awards["currentUser"]["username"]);
    let on = &awards["project"]["issue"]["notes"];
    let comments = list(notes)
        .iter()
        .rev()
        // An older GitLab sends its own notes too.
        .filter(|note| note["system"] != true)
        .map(|note| {
            let id = id(note);
            // `gid://gitlab/Note/12`, or `DiscussionNote`.
            let awards = list(&on["nodes"])
                .iter()
                .find(|one| text(&one["id"]).rsplit('/').next() == Some(&id))
                .map(|one| reactions(&one["awardEmoji"]["nodes"], &me));
            Comment {
                id,
                person: person(&note["author"]),
                body: text(&note["body"]),
                at: text(&note["created_at"]),
                is_internal: note["internal"] == true || note["confidential"] == true,
                reactions: awards.unwrap_or_default(),
            }
        })
        .collect();
    let cursor = optional(&on["pageInfo"]["startCursor"])
        .filter(|_| on["pageInfo"]["hasPreviousPage"] == true)
        .unwrap_or_default();
    CommentPage {
        comments,
        older_comments: (list(notes).len() >= COMMENTS).then(|| format!("{}:{cursor}", page + 1)),
    }
}

fn id(note: &Value) -> String {
    note["id"].as_i64().unwrap_or_default().to_string()
}

fn detail(
    issue: &Value,
    page: CommentPage,
    activity: &Value,
    merge_requests: [&Value; 2],
    colors: &Value,
    hostname: &str,
) -> Option<IssueDetail> {
    let mut summary = summary(issue, hostname)?;
    for label in &mut summary.labels {
        label.color = list(colors)
            .iter()
            .find(|one| one["name"] == label.name.as_str())
            .and_then(|one| color(&one["color"]));
    }
    let mut linked: Vec<LinkedPullRequest> = Vec::new();
    for request in merge_requests.into_iter().flat_map(list) {
        let Some(url) = optional(&request["web_url"]) else {
            continue;
        };
        if linked.iter().any(|one| one.url == url) {
            continue;
        }
        let state = match request["state"].as_str() {
            Some("merged") => "merged",
            Some("closed") => "closed",
            _ if request["draft"] == true => "draft",
            _ => "open",
        };
        linked.push(LinkedPullRequest {
            title: text(&request["title"]),
            url,
            state: Some(state.into()),
        });
    }
    Some(IssueDetail {
        body: text(&issue["description"]),
        format: Format::Markdown,
        page,
        reactions: Vec::new(),
        events: list(activity)
            .iter()
            .rev()
            .filter(|note| note["system"] == true)
            .map(|note| Event {
                id: id(note),
                kind: EventKind::Note,
                person: person(&note["author"]),
                at: text(&note["created_at"]),
                detail: text(&note["body"]).lines().next().map(str::to_owned),
                url: None,
            })
            .collect(),
        linked_pull_requests: linked,
        states: vec![state("Open"), state("Closed")],
        // GitLab doesn't say what this account may do with an issue, and the
        // person who opened it may always change it.
        permissions: Permissions::ALL,
        has_one_assignee: false,
        has_priority: false,
        schedule: Schedule::default(),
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

    #[test]
    fn reads_an_issue_and_tells_activity_from_comments() {
        let issue = json!({
            "iid": 3, "title": "Slow", "web_url": "https://gitlab.com/a/b/-/issues/3",
            "state": "opened", "references": {"full": "a/b#3"}, "labels": ["perf"],
            "author": {"id": 1, "username": "ana"}, "assignees": [{"id": 7, "username": "leo"}],
            "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
            "due_date": "2026-02-01", "description": "Why"
        });
        let notes = json!([
            {"id": 2, "body": "assigned to @leo", "system": true, "author": {"username": "ana"}, "created_at": "2"},
            {"id": 1, "body": "Agreed", "system": false, "author": {"username": "leo"}, "created_at": "1"}
        ]);
        let request = json!([{"title": "Fix", "web_url": "https://gitlab.com/a/b/-/merge_requests/4", "state": "opened", "draft": true}]);
        let awards = json!({"currentUser": {"username": "me"}, "project": {"issue": {"notes": {"nodes": [
            {"id": "gid://gitlab/DiscussionNote/1", "awardEmoji": {"nodes": [
                {"name": "tada", "user": {"username": "me"}},
                {"name": "tada", "user": {"username": "leo"}},
                {"name": "parrot", "user": {"username": "leo"}}
            ]}}
        ]}}}});
        let detail = detail(
            &issue,
            comment_page(&notes, &awards, 1),
            &notes,
            [&request, &request],
            &json!([{"name": "perf", "color": "#00ff00"}]),
            "gitlab.com",
        )
        .unwrap();
        assert_eq!(detail.summary.place, "a/b");
        assert_eq!(detail.summary.labels[0].color.as_deref(), Some("00ff00"));
        assert_eq!(detail.page.comments.len(), 1);
        assert_eq!(detail.page.older_comments, None);
        assert_eq!(
            detail.page.comments[0].reactions,
            [Reaction {
                emoji: Emoji::Hooray,
                count: 2,
                is_mine: true
            }]
        );
        assert_eq!(detail.events.len(), 1);
        assert_eq!(detail.events[0].detail.as_deref(), Some("assigned to @leo"));
        assert_eq!(detail.linked_pull_requests.len(), 1);
        assert_eq!(
            detail.linked_pull_requests[0].state.as_deref(),
            Some("draft")
        );
    }

    #[test]
    fn a_full_page_says_where_the_next_one_and_its_reactions_are() {
        let notes = Value::Array(vec![json!({"id": 1, "system": false}); COMMENTS]);
        let awards = json!({"project": {"issue": {"notes": {
            "pageInfo": {"hasPreviousPage": true, "startCursor": "abc"}
        }}}});
        let older = |awards| comment_page(&notes, awards, 2).older_comments;
        assert_eq!(older(&awards).as_deref(), Some("3:abc"));
        assert_eq!(older(&Value::Null).as_deref(), Some("3:"));
    }

    #[test]
    fn keeps_the_other_assignees() {
        let issue = json!({"assignees": [{"id": 1}, {"id": 2}]});
        assert_eq!(assignees(&issue, 3, true), [1, 2, 3]);
        assert_eq!(assignees(&issue, 1, false), [2]);
        assert_eq!(assignees(&issue, 2, true), [1, 2]);
    }
}
