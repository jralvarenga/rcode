//! GitHub's issues, through `gh`. GraphQL for reads, REST for changes.
use super::{
    Attaches, Category, Change, Comment, CommentPage, Emoji, Event, EventKind, Format,
    IssueChoices, IssueDetail, IssueInbox, IssueSummary, LISTED, Label, Link, LinkedPullRequest,
    Lists, NewFile, NewIssue, Permissions, Person, Place, Reaction, Schedule, Source, State,
    Template, TemplateFormat, Tracker, all_of, check_unchanged, color, encode, files, list,
    optional, text,
};
use crate::pull_request_view::{Cli, Host, Job};
use serde_json::{Value, json};

const CLI: Cli = Cli {
    binary: "gh",
    host: Host::Github,
};
const HOST: &str = "github.com";

const ROW: &str = "number title url state stateReason createdAt updatedAt closedAt \
     author { __typename login avatarUrl } repository { nameWithOwner } \
     assignees(first: 10) { nodes { login avatarUrl } } \
     labels(first: 20) { nodes { name color } }";

const REACTIONS: &str = "reactionGroups { content viewerHasReacted reactors { totalCount } }";

/// GitHub's names, in the order of `Emoji::ALL`.
const EMOJIS: [&str; 8] = [
    "THUMBS_UP",
    "THUMBS_DOWN",
    "LAUGH",
    "HOORAY",
    "CONFUSED",
    "HEART",
    "ROCKET",
    "EYES",
];

const ACTOR: &str = "id createdAt actor { __typename login avatarUrl }";

pub(super) struct Github;

impl Source for Github {
    fn inbox(&self, repositories: &[String]) -> Result<IssueInbox, String> {
        let open = "is:issue is:open archived:false sort:updated-desc";
        let mut searches = vec![
            format!("{open} assignee:@me"),
            format!("{open} author:@me"),
            format!("{open} involves:@me"),
            "is:issue is:closed archived:false sort:updated-desc involves:@me".to_owned(),
        ];
        if !repositories.is_empty() {
            let of: Vec<_> = repositories
                .iter()
                .map(|path| format!("repo:{path}"))
                .collect();
            searches.push(format!("{open} {}", of.join(" ")));
        }
        let query = format!(
            "query($q: String!, $rows: Int!) {{ viewer {{ login }} \
             search(query: $q, type: ISSUE, first: $rows) {{ \
             nodes {{ ... on Issue {{ {ROW} comments {{ totalCount }} }} }} }} }}"
        );
        let answers = all_of(
            "GitHub",
            searches
                .iter()
                .map(|search| {
                    let query = &query;
                    Box::new(move || graphql(query, &[("q", search)], &[("rows", LISTED as i64)]))
                        as Job<_>
                })
                .collect(),
        )?;
        let rows = |at: usize| -> Vec<IssueSummary> {
            answers
                .get(at)
                .map(|answer: &Value| list(&answer["search"]["nodes"]).iter().filter_map(summary))
                .into_iter()
                .flatten()
                .collect()
        };
        Ok(Lists {
            login: text(&answers[0]["viewer"]["login"]),
            notice: None,
            assigned: rows(0),
            created: rows(1),
            involved: rows(2),
            others: rows(4),
            closed: rows(3),
        }
        .into_inbox())
    }

    fn detail(&self, link: &Link) -> Result<IssueDetail, String> {
        let query = format!(
            "query($owner: String!, $name: String!, $number: Int!) {{ \
             repository(owner: $owner, name: $name) {{ viewerPermission issue(number: $number) {{ {ROW} \
             body viewerCanUpdate viewerCanClose viewerCanReopen viewerCanReact locked {REACTIONS} \
             comments(last: 100) {{ totalCount {} }} \
             closedByPullRequestsReferences(first: 20, includeClosedPrs: true) {{ \
               nodes {{ title url state isDraft }} }} \
             timelineItems(last: 100, itemTypes: [CLOSED_EVENT, REOPENED_EVENT, LABELED_EVENT, \
               UNLABELED_EVENT, ASSIGNED_EVENT, UNASSIGNED_EVENT, RENAMED_TITLE_EVENT, \
               CROSS_REFERENCED_EVENT]) {{ nodes {{ __typename \
               ... on ClosedEvent {{ {ACTOR} stateReason }} \
               ... on ReopenedEvent {{ {ACTOR} }} \
               ... on LabeledEvent {{ {ACTOR} label {{ name }} }} \
               ... on UnlabeledEvent {{ {ACTOR} label {{ name }} }} \
               ... on AssignedEvent {{ {ACTOR} assignee {{ ... on User {{ login }} ... on Bot {{ login }} }} }} \
               ... on UnassignedEvent {{ {ACTOR} assignee {{ ... on User {{ login }} ... on Bot {{ login }} }} }} \
               ... on RenamedTitleEvent {{ {ACTOR} currentTitle }} \
               ... on CrossReferencedEvent {{ {ACTOR} source {{ __typename \
                 ... on PullRequest {{ title url state isDraft }} \
                 ... on Issue {{ title url }} }} }} }} }} }} }} }}",
            comment_fields()
        );
        let (owner, name) = link.owner_and_name();
        let answer = graphql(
            &query,
            &[("owner", owner), ("name", name)],
            &[("number", number(link)?)],
        )?;
        detail(&answer["repository"]).ok_or_else(|| {
            "GitHub doesn't know that issue, or this account can't see it.".to_owned()
        })
    }

    fn older_comments(&self, link: &Link, before: &str) -> Result<CommentPage, String> {
        let query = format!(
            "query($owner: String!, $name: String!, $number: Int!, $before: String!) {{ \
             repository(owner: $owner, name: $name) {{ issue(number: $number) {{ \
             comments(last: 100, before: $before) {{ {} }} }} }} }}",
            comment_fields()
        );
        let (owner, name) = link.owner_and_name();
        let answer = graphql(
            &query,
            &[("owner", owner), ("name", name), ("before", before)],
            &[("number", number(link)?)],
        )?;
        Ok(comment_page(&answer["repository"]["issue"]["comments"]))
    }

    fn choices(&self, link: &Link) -> Result<IssueChoices, String> {
        let (owner, name) = link.owner_and_name();
        let answer = graphql(
            "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { \
             assignableUsers(first: 100) { nodes { login avatarUrl } } \
             labels(first: 100, orderBy: { field: NAME, direction: ASC }) { nodes { name color } } } }",
            &[("owner", owner), ("name", name)],
            &[],
        )?;
        let repository = &answer["repository"];
        Ok(IssueChoices {
            people: people(&repository["assignableUsers"]),
            labels: labels(&repository["labels"]),
        })
    }

    fn edit(&self, link: &Link, change: &Change) -> Result<(), String> {
        let issue = format!("repos/{}/issues/{}", link.place, number(link)?);
        if let Change::Body { expected, .. } = change {
            let current = CLI
                .read_json(&["api".into(), issue.clone()])
                .map_err(about_issue)?;
            check_unchanged(&text(&current["body"]), expected)?;
        }
        if let Change::Reaction {
            emoji,
            comment,
            add,
        } = change
        {
            let subject = match comment {
                Some(id) => id.clone(),
                None => {
                    let issue = CLI.read_json(&["api".into(), issue]).map_err(about_issue)?;
                    text(&issue["node_id"])
                }
            };
            return react(&subject, *emoji, *add);
        }
        let (method, path, body) = request(&issue, change)?;
        send(method, &path, body.as_ref()).map(|_| ())
    }

    fn comment_with_files(&self, link: &Link, body: &str, files: &[NewFile]) -> Result<(), String> {
        let mut args = [
            "issue",
            "comment",
            &number(link)?.to_string(),
            "--repo",
            &link.place,
            "--body-file",
            "-",
        ]
        .map(str::to_owned)
        .to_vec();
        let staged = files::stage(files)?;
        for file in &staged.files {
            args.extend(["--attach".into(), file.path.display().to_string()]);
        }
        CLI.upload(&args, Some(body)).map_err(about_issue)?;
        Ok(())
    }

    fn places(&self, repositories: &[String]) -> Result<Vec<Place>, String> {
        let answer = graphql(
            "query { viewer { repositories(first: 100, orderBy: { field: PUSHED_AT, direction: DESC }, \
             ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]) { \
             nodes { nameWithOwner hasIssuesEnabled isArchived } } } }",
            &[],
            &[],
        )?;
        let place = |path: String| Place {
            id: path.clone(),
            name: path,
        };
        let mut places: Vec<_> = repositories.iter().cloned().map(place).collect();
        for repository in list(&answer["viewer"]["repositories"]["nodes"]) {
            let Some(path) = optional(&repository["nameWithOwner"]) else {
                continue;
            };
            let is_open =
                repository["hasIssuesEnabled"] == true && repository["isArchived"] != true;
            let is_listed = places.iter().any(|one| one.id.eq_ignore_ascii_case(&path));
            if is_open && !is_listed {
                places.push(place(path));
            }
        }
        Ok(places)
    }

    fn templates(&self, place: &str) -> Result<Vec<Template>, String> {
        let (owner, name) = repository(place)?;
        // GitHub only lists the Markdown ones. Forms are read from their files.
        let answer = graphql(
            "query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { \
             issueTemplates { filename name about title body labels(first: 50) { nodes { name } } } \
             folder: object(expression: \"HEAD:.github/ISSUE_TEMPLATE\") { ... on Tree { \
             entries { name object { ... on Blob { text isTruncated } } } } } } }",
            &[("owner", owner), ("name", name)],
            &[],
        )?;
        Ok(templates(&answer["repository"]))
    }

    fn create(&self, issue: &NewIssue) -> Result<String, String> {
        repository(&issue.place)?;
        let mut body = json!({"title": issue.title.trim(), "body": issue.body});
        if !issue.labels.is_empty() {
            body["labels"] = json!(issue.labels);
        }
        let answer = send(
            "POST",
            &format!("repos/{}/issues", issue.place),
            Some(&body),
        )?;
        let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
        optional(&answer["html_url"]).ok_or_else(|| "GitHub didn't say where it is.".into())
    }
}

/// The owner and name of a repository, as `owner/name`.
fn repository(place: &str) -> Result<(&str, &str), String> {
    place
        .split_once('/')
        .filter(|(_, name)| super::link::is_path(place) && !name.contains('/'))
        .ok_or_else(|| "That isn't a GitHub repository.".into())
}

fn number(link: &Link) -> Result<i64, String> {
    link.key
        .parse::<i32>()
        .map(i64::from)
        .map_err(|_| "That isn't an issue's number.".into())
}

/// The CLI's words are about pull requests, which it's shared with.
fn about_issue(error: String) -> String {
    error.replace("that pull request", "that issue")
}

fn graphql(query: &str, texts: &[(&str, &str)], numbers: &[(&str, i64)]) -> Result<Value, String> {
    let mut args = vec![
        "api".to_owned(),
        "graphql".into(),
        "-f".into(),
        format!("query={query}"),
    ];
    for (name, value) in texts {
        args.extend(["-f".into(), format!("{name}={value}")]);
    }
    for (name, value) in numbers {
        args.extend(["-F".into(), format!("{name}={value}")]);
    }
    let mut answer = CLI.read_json(&args).map_err(about_issue)?;
    Ok(answer["data"].take())
}

/// A change through REST, whose body goes on stdin so no value is read as a
/// file or seen in the process list.
fn send(method: &str, path: &str, body: Option<&Value>) -> Result<String, String> {
    let mut args = vec![
        "api".to_owned(),
        path.into(),
        "--method".into(),
        method.into(),
    ];
    let input = body.map(Value::to_string);
    if input.is_some() {
        args.extend(["--input".into(), "-".into()]);
    }
    CLI.write(&args, input.as_deref()).map_err(about_issue)
}

fn react(subject: &str, emoji: Emoji, add: bool) -> Result<(), String> {
    let name = if add { "addReaction" } else { "removeReaction" };
    let body = json!({
        "query": format!(
            "mutation($id: ID!, $content: ReactionContent!) {{ \
             {name}(input: {{ subjectId: $id, content: $content }}) {{ clientMutationId }} }}"
        ),
        "variables": {"id": subject, "content": EMOJIS[emoji as usize]},
    });
    send("POST", "graphql", Some(&body)).map(|_| ())
}

fn request(issue: &str, change: &Change) -> Result<(&'static str, String, Option<Value>), String> {
    let patch = |body| ("PATCH", issue.to_owned(), Some(body));
    Ok(match change {
        Change::Title { title } => patch(json!({"title": title.trim()})),
        Change::Body { body, .. } => patch(json!({"body": body})),
        Change::State { name } => patch(match name.as_str() {
            "Open" => json!({"state": "open"}),
            "Completed" => json!({"state": "closed", "state_reason": "completed"}),
            "Not planned" => json!({"state": "closed", "state_reason": "not_planned"}),
            _ => return Err(format!("GitHub has no state “{name}”.")),
        }),
        Change::Label { id, add: true } => (
            "POST",
            format!("{issue}/labels"),
            Some(json!({"labels": [id]})),
        ),
        Change::Label { id, add: false } => {
            ("DELETE", format!("{issue}/labels/{}", encode(id)), None)
        }
        Change::Assignee { id, add } => (
            if *add { "POST" } else { "DELETE" },
            format!("{issue}/assignees"),
            Some(json!({"assignees": [id]})),
        ),
        Change::Comment { body } => (
            "POST",
            format!("{issue}/comments"),
            Some(json!({"body": body})),
        ),
        Change::Priority { .. } | Change::Schedule { .. } | Change::Reaction { .. } => {
            return Err("GitHub's issues have no priority or dates.".into());
        }
    })
}

fn person(value: &Value) -> Option<Person> {
    Some(Person {
        login: optional(&value["login"])?,
        id: None,
        avatar_url: optional(&value["avatarUrl"]),
        is_bot: value["__typename"] == "Bot",
    })
}

fn people(value: &Value) -> Vec<Person> {
    list(&value["nodes"]).iter().filter_map(person).collect()
}

fn labels(value: &Value) -> Vec<Label> {
    list(&value["nodes"])
        .iter()
        .filter_map(|label| {
            Some(Label {
                name: optional(&label["name"])?,
                id: None,
                color: color(&label["color"]),
            })
        })
        .collect()
}

fn state(issue: &Value) -> State {
    let (category, name) = match (issue["state"].as_str(), issue["stateReason"].as_str()) {
        (Some("CLOSED"), Some("NOT_PLANNED")) => (Category::Closed, "Not planned"),
        (Some("CLOSED"), Some("DUPLICATE")) => (Category::Closed, "Duplicate"),
        (Some("CLOSED"), _) => (Category::Closed, "Completed"),
        _ => (Category::Open, "Open"),
    };
    State {
        category,
        name: name.into(),
        color: None,
    }
}

fn summary(issue: &Value) -> Option<IssueSummary> {
    Some(IssueSummary {
        tracker: Tracker::Github,
        host: HOST.into(),
        place: text(&issue["repository"]["nameWithOwner"]),
        key: issue["number"].as_i64()?.to_string(),
        url: optional(&issue["url"])?,
        title: text(&issue["title"]),
        author: person(&issue["author"]),
        state: state(issue),
        created_at: text(&issue["createdAt"]),
        updated_at: text(&issue["updatedAt"]),
        closed_at: optional(&issue["closedAt"]),
        assignees: people(&issue["assignees"]),
        labels: labels(&issue["labels"]),
        comment_count: issue["comments"]["totalCount"].as_i64(),
        priority: None,
        due_at: None,
    })
}

fn pull_request(value: &Value) -> Option<LinkedPullRequest> {
    let state = match (value["state"].as_str()?, value["isDraft"] == true) {
        ("MERGED", _) => "merged",
        ("CLOSED", _) => "closed",
        (_, true) => "draft",
        _ => "open",
    };
    Some(LinkedPullRequest {
        title: text(&value["title"]),
        url: optional(&value["url"])?,
        state: Some(state.into()),
    })
}

fn event(value: &Value) -> Option<Event> {
    let (kind, detail, url) = match value["__typename"].as_str()? {
        "ClosedEvent" => {
            let reason = match value["stateReason"].as_str() {
                Some("NOT_PLANNED") => Some("not planned".to_owned()),
                Some("DUPLICATE") => Some("a duplicate".to_owned()),
                _ => None,
            };
            (EventKind::Closed, reason, None)
        }
        "ReopenedEvent" => (EventKind::Reopened, None, None),
        "LabeledEvent" => (EventKind::Labeled, optional(&value["label"]["name"]), None),
        "UnlabeledEvent" => (
            EventKind::Unlabeled,
            optional(&value["label"]["name"]),
            None,
        ),
        "AssignedEvent" => (
            EventKind::Assigned,
            optional(&value["assignee"]["login"]),
            None,
        ),
        "UnassignedEvent" => (
            EventKind::Unassigned,
            optional(&value["assignee"]["login"]),
            None,
        ),
        "RenamedTitleEvent" => (EventKind::Renamed, optional(&value["currentTitle"]), None),
        "CrossReferencedEvent" => (
            EventKind::Referenced,
            optional(&value["source"]["title"]),
            optional(&value["source"]["url"]),
        ),
        _ => return None,
    };
    Some(Event {
        id: optional(&value["id"])?,
        kind,
        person: person(&value["actor"]),
        at: text(&value["createdAt"]),
        detail,
        url,
    })
}

fn comment_fields() -> String {
    format!(
        "pageInfo {{ hasPreviousPage startCursor }} nodes {{ id body createdAt isMinimized \
         {REACTIONS} author {{ __typename login avatarUrl }} }}"
    )
}

fn comment_page(comments: &Value) -> CommentPage {
    let page = &comments["pageInfo"];
    CommentPage {
        comments: list(&comments["nodes"])
            .iter()
            .filter(|comment| comment["isMinimized"] != true)
            .map(|comment| Comment {
                id: text(&comment["id"]),
                person: person(&comment["author"]),
                body: text(&comment["body"]),
                at: text(&comment["createdAt"]),
                is_internal: false,
                reactions: reactions(comment),
            })
            .collect(),
        older_comments: optional(&page["startCursor"]).filter(|_| page["hasPreviousPage"] == true),
    }
}

fn reactions(subject: &Value) -> Vec<Reaction> {
    list(&subject["reactionGroups"])
        .iter()
        .filter_map(|group| {
            let at = EMOJIS.iter().position(|name| group["content"] == *name)?;
            let count = group["reactors"]["totalCount"].as_u64()?;
            (count > 0).then(|| Reaction {
                emoji: Emoji::ALL[at],
                count: count as usize,
                is_mine: group["viewerHasReacted"] == true,
            })
        })
        .collect()
}

fn templates(repository: &Value) -> Vec<Template> {
    let written = list(&repository["issueTemplates"])
        .iter()
        .filter_map(|template| {
            let title = text(&template["title"]);
            Some(Template {
                id: optional(&template["filename"])?,
                name: optional(&template["name"])?,
                about: text(&template["about"]),
                title: title.trim().to_owned(),
                body: text(&template["body"]),
                format: TemplateFormat::Markdown,
                labels: labels(&template["labels"])
                    .into_iter()
                    .map(|label| label.name)
                    .collect(),
                url: None,
            })
        });
    let forms = list(&repository["folder"]["entries"])
        .iter()
        .filter_map(|file| {
            let name = optional(&file["name"])?;
            let (stem, kind) = name.rsplit_once('.')?;
            let is_form = ["yml", "yaml"].contains(&kind.to_ascii_lowercase().as_str())
                && !stem.eq_ignore_ascii_case("config")
                && file["object"]["isTruncated"] != true;
            is_form.then(|| Template {
                name: stem.to_owned(),
                about: String::new(),
                title: String::new(),
                body: text(&file["object"]["text"]),
                format: TemplateFormat::Form,
                labels: Vec::new(),
                url: None,
                id: name.clone(),
            })
        });
    written.chain(forms).collect()
}

fn detail(repository: &Value) -> Option<IssueDetail> {
    let issue = &repository["issue"];
    let summary = summary(issue)?;
    let timeline = list(&issue["timelineItems"]["nodes"]);
    let mut linked: Vec<LinkedPullRequest> = Vec::new();
    // Those that close it first, then the ones that only mention it.
    let mentioned = timeline.iter().map(|event| &event["source"]);
    for found in list(&issue["closedByPullRequestsReferences"]["nodes"])
        .iter()
        .chain(mentioned)
        .filter_map(pull_request)
    {
        if !linked.iter().any(|one| one.url == found.url) {
            linked.push(found);
        }
    }
    let can_triage = matches!(
        repository["viewerPermission"].as_str(),
        Some("ADMIN" | "MAINTAIN" | "WRITE" | "TRIAGE")
    );
    let mut states: Vec<_> = [
        ("Open", Category::Open),
        ("Completed", Category::Closed),
        ("Not planned", Category::Closed),
    ]
    .map(|(name, category)| State {
        category,
        name: name.into(),
        color: None,
    })
    .into();
    if !states.contains(&summary.state) {
        states.push(summary.state.clone());
    }
    Some(IssueDetail {
        body: text(&issue["body"]),
        format: Format::Markdown,
        page: comment_page(&issue["comments"]),
        reactions: reactions(issue),
        // A pull request that mentions it is already with the linked ones.
        events: timeline
            .iter()
            .filter(|event| event["source"]["__typename"] != "PullRequest")
            .filter_map(event)
            .collect(),
        linked_pull_requests: linked,
        states,
        permissions: Permissions {
            edit: issue["viewerCanUpdate"] == true,
            state: issue["viewerCanClose"] == true || issue["viewerCanReopen"] == true,
            comment: issue["locked"] != true || can_triage,
            labels: can_triage,
            assignees: can_triage,
            react: issue["viewerCanReact"] == true,
        },
        has_one_assignee: false,
        has_priority: false,
        schedule: Schedule::default(),
        start_at: None,
        estimate_minutes: None,
        comments_internally: false,
        attaches: match repository["viewerPermission"].as_str() {
            // GitHub only takes files from who can write to the repository.
            Some("ADMIN" | "MAINTAIN" | "WRITE") => Attaches::Media,
            _ => Attaches::Nothing,
        },
        summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn issue() -> Value {
        json!({
            "viewerPermission": "WRITE",
            "issue": {
                "number": 12, "title": "Crash", "url": "https://github.com/me/app/issues/12",
                "state": "CLOSED", "stateReason": "DUPLICATE",
                "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-02T00:00:00Z",
                "closedAt": "2026-01-02T00:00:00Z",
                "author": {"__typename": "Bot", "login": "robot"},
                "repository": {"nameWithOwner": "me/app"},
                "assignees": {"nodes": [{"login": "ana"}]},
                "labels": {"nodes": [{"name": "bug", "color": "D73A4A"}]},
                "body": "It breaks", "viewerCanUpdate": true, "viewerCanReopen": true,
                "comments": {"totalCount": 2, "pageInfo": {"hasPreviousPage": true, "startCursor": "c1"}, "nodes": [
                    {"id": "a", "body": "Same", "createdAt": "2026-01-01T01:00:00Z", "author": null, "reactionGroups": [
                        {"content": "THUMBS_UP", "viewerHasReacted": false, "reactors": {"totalCount": 0}},
                        {"content": "HEART", "viewerHasReacted": true, "reactors": {"totalCount": 3}}
                    ]},
                    {"id": "b", "body": "spam", "createdAt": "2026-01-01T02:00:00Z", "isMinimized": true}
                ]},
                "closedByPullRequestsReferences": {"nodes": [
                    {"title": "Fix", "url": "https://github.com/me/app/pull/13", "state": "MERGED"}
                ]},
                "timelineItems": {"nodes": [
                    {"__typename": "CrossReferencedEvent", "id": "1", "createdAt": "x", "source":
                        {"__typename": "PullRequest", "title": "Fix", "url": "https://github.com/me/app/pull/13", "state": "MERGED"}},
                    {"__typename": "CrossReferencedEvent", "id": "2", "createdAt": "x", "source":
                        {"__typename": "Issue", "title": "Other", "url": "https://github.com/me/app/issues/9"}},
                    {"__typename": "LabeledEvent", "id": "3", "createdAt": "x", "label": {"name": "bug"}}
                ]}
            }
        })
    }

    #[test]
    fn reads_an_issue_with_its_conversation() {
        let detail = detail(&issue()).unwrap();
        assert_eq!(detail.summary.key, "12");
        assert_eq!(detail.summary.state.name, "Duplicate");
        assert!(detail.states.contains(&detail.summary.state));
        assert!(detail.summary.author.unwrap().is_bot);
        assert_eq!(detail.page.comments.len(), 1);
        assert_eq!(
            detail.page.comments[0].reactions,
            [Reaction {
                emoji: Emoji::Heart,
                count: 3,
                is_mine: true
            }]
        );
        assert_eq!(detail.page.older_comments.as_deref(), Some("c1"));
        assert_eq!(detail.linked_pull_requests.len(), 1);
        assert_eq!(
            detail.linked_pull_requests[0].state.as_deref(),
            Some("merged")
        );
        let kinds: Vec<_> = detail.events.iter().map(|event| event.kind).collect();
        assert_eq!(kinds, [EventKind::Referenced, EventKind::Labeled]);
        assert!(detail.permissions.edit && detail.permissions.labels);
    }

    #[test]
    fn a_number_that_is_a_pull_request_reads_as_nothing() {
        assert!(detail(&json!({"viewerPermission": "READ", "issue": null})).is_none());
    }

    #[test]
    fn asks_for_each_change_the_way_rest_wants_it() {
        let sent = |change: Value| {
            request(
                "repos/me/app/issues/1",
                &serde_json::from_value(change).unwrap(),
            )
        };
        let (method, path, body) =
            sent(json!({"kind": "label", "id": "good first/issue", "add": false})).unwrap();
        assert_eq!((method, body), ("DELETE", None));
        assert_eq!(path, "repos/me/app/issues/1/labels/good%20first%2Fissue");
        let (_, _, body) = sent(json!({"kind": "state", "name": "Not planned"})).unwrap();
        assert_eq!(body.unwrap()["state_reason"], "not_planned");
        assert!(sent(json!({"kind": "state", "name": "Doing"})).is_err());
        assert!(sent(json!({"kind": "priority", "level": 1})).is_err());
    }

    #[test]
    fn finds_templates_and_forms_but_not_their_config() {
        let found = templates(&json!({
            "issueTemplates": [{"filename": "bug.md", "name": "Bug", "about": null, "title": "",
                "body": "### What", "labels": {"nodes": [{"name": "bug", "color": "ff0000"}]}}],
            "folder": {"entries": [
                {"name": "bug.md", "object": {"text": "x"}},
                {"name": "config.yml", "object": {"text": "x"}},
                {"name": "idea.YAML", "object": {"text": "name: Idea", "isTruncated": false}}
            ]}
        }));
        let ids: Vec<_> = found.iter().map(|one| (&one.id[..], one.format)).collect();
        assert_eq!(
            ids,
            [
                ("bug.md", TemplateFormat::Markdown),
                ("idea.YAML", TemplateFormat::Form)
            ]
        );
        assert_eq!(found[0].labels, ["bug"]);
        assert!(repository("a/b").is_ok() && repository("a/b/c").is_err());
    }

    #[test]
    #[ignore = "asks GitHub with this computer's gh"]
    fn live_reads_older_comments_reactions_and_templates() {
        let link = Link::parse("https://github.com/cli/cli/issues/326").unwrap();
        let detail = Github.detail(&link).unwrap();
        assert!(!detail.reactions.is_empty());
        let before = detail.page.older_comments.unwrap();
        let older = Github.older_comments(&link, &before).unwrap();
        let first = &detail.page.comments[0];
        assert!(older.comments.iter().all(|one| one.at <= first.at));
        assert!(!older.comments.is_empty());
        let forms = Github.templates("astral-sh/uv").unwrap();
        assert!(forms.iter().any(|one| one.format == TemplateFormat::Form));
        assert!(!Github.templates("cli/cli").unwrap().is_empty());
    }

    #[test]
    #[ignore = "asks GitHub with this computer's gh"]
    fn live_reads_issues() {
        let inbox = Github.inbox(&["cli/cli".into()]).unwrap();
        assert!(!inbox.others.is_empty());
        let url = &inbox.others[0].url;
        let detail = Github.detail(&Link::parse(url).unwrap()).unwrap();
        assert_eq!(&detail.summary.url, url);
        println!(
            "{url}: {} comments, {} events",
            detail.page.comments.len(),
            detail.events.len()
        );
    }
}
