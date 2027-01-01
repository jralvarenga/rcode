//! Azure DevOps' work items, through `az` and its azure-devops extension,
//! after T3 Code's `AzureDevOpsIssueTracker` and `azureDevOpsIssueJson` (MIT,
//! see THIRD_PARTY_NOTICES). Lists are WIQL queries, a work item's text is
//! Azure's own HTML, and what is typed always goes in a file, since `az` reads
//! a value starting with `@` as one.
use super::{
    Attaches, Category, Change, Comment, CommentPage, Format, IssueChoices, IssueDetail,
    IssueInbox, IssueSummary, LISTED, Label, Link, Lists, NewIssue, Permissions, Person, Place,
    Schedule, Source, State, Tracker, all_of, check_unchanged, list, optional, text,
};
use crate::cli::azure::{self as az, Invoke};
use crate::pull_request_view::Job;
use serde_json::{Value, json};
use std::path::Path;

pub(super) const HOST: &str = "dev.azure.com";
/// Comments are only in a preview of the API.
const COMMENTS_VERSION: &str = "7.1-preview.4";
const COMMENTS_PER_PAGE: usize = 50;
/// The fields a row of the list needs.
const FIELDS: [&str; 12] = [
    "System.Id",
    "System.Title",
    "System.State",
    "System.WorkItemType",
    "System.TeamProject",
    "System.CreatedDate",
    "System.ChangedDate",
    "System.CreatedBy",
    "System.AssignedTo",
    "System.CommentCount",
    "System.Tags",
    "Microsoft.VSTS.Common.ClosedDate",
];
const PRIORITY: &str = "Microsoft.VSTS.Common.Priority";
const DESCRIPTION: &str = "System.Description";
const REPRO_STEPS: &str = "Microsoft.VSTS.TCM.ReproSteps";
/// The finished states of Azure's own processes. A project's own are read from
/// its work item types where it matters, as T3 Code does.
const STOCK_CLOSED: [&str; 5] = ["Closed", "Done", "Removed", "Resolved", "Completed"];
/// State categories that are finished.
const FINISHED: [&str; 3] = ["Resolved", "Completed", "Removed"];
/// The type a new work item gets, the first a project has.
const NEW_TYPES: [&str; 5] = ["Issue", "User Story", "Product Backlog Item", "Task", "Bug"];

pub(super) struct Azure;

fn organization_arg(organization: &str) -> String {
    format!("--organization={}", az::organization_url(organization))
}

/// A work item's page.
pub(super) fn url(organization: &str, project: &str, id: i64) -> String {
    format!(
        "https://{HOST}/{organization}/{}/_workitems/edit/{id}",
        az::encode(project)
    )
}

/// The organization and project of a link, and its number.
fn target(link: &Link) -> Result<(&str, &str, i64), String> {
    let (organization, project) = link.place.split_once('/').unwrap_or_default();
    let id = link.key.parse().ok().filter(|id| *id > 0);
    match id {
        Some(id) if az::is_organization(organization) && az::is_name(project) => {
            Ok((organization, project, id))
        }
        _ => Err("That isn't an Azure DevOps work item.".into()),
    }
}

/// WIQL quotes text with `'`, doubled inside.
fn quoted(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

fn closed_clause() -> String {
    let names: Vec<String> = STOCK_CLOSED.iter().map(|name| quoted(name)).collect();
    format!("({})", names.join(", "))
}

/// The queries of an organization's lists: assigned, created and closed.
fn queries() -> [String; 3] {
    let closed = closed_clause();
    let select = "SELECT [System.Id] FROM WorkItems WHERE";
    [
        format!(
            "{select} [System.AssignedTo] = @Me AND [System.State] NOT IN {closed} ORDER BY [System.ChangedDate] DESC"
        ),
        format!(
            "{select} [System.CreatedBy] = @Me AND [System.State] NOT IN {closed} ORDER BY [System.ChangedDate] DESC"
        ),
        format!(
            "{select} ([System.AssignedTo] = @Me OR [System.CreatedBy] = @Me) AND [System.State] IN {closed} ORDER BY [System.ChangedDate] DESC"
        ),
    ]
}

/// The work items a query finds, with the fields of a row.
fn find(organization: &str, query: &str) -> Result<Vec<Value>, String> {
    let found = az::invoke(
        organization,
        &Invoke::new("wit", "wiql")
            .query("$top", LISTED.to_string())
            .send("POST", Some(json!({ "query": query }))),
    )?;
    let ids: Vec<i64> = list(&found["workItems"])
        .iter()
        .filter_map(|item| item["id"].as_i64())
        .take(LISTED)
        .collect();
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    let items = az::invoke(
        organization,
        &Invoke::new("wit", "workitemsbatch").send(
            "POST",
            Some(json!({ "ids": ids, "fields": FIELDS, "errorPolicy": "omit" })),
        ),
    )?;
    Ok(list(&items["value"]).to_vec())
}

/// A person, as Azure's identities name them. Their pictures need Azure's
/// sign-in, so none is shown. A rule can leave a plain `Name <email>`.
fn person(identity: &Value) -> Option<Person> {
    if let Some(plain) = identity.as_str().filter(|plain| !plain.trim().is_empty()) {
        let (name, email) = plain.split_once(" <").unwrap_or((plain, ""));
        return Some(Person {
            login: name.trim().to_owned(),
            id: Some(email.trim_end_matches('>').to_owned()).filter(|email| !email.is_empty()),
            avatar_url: None,
            is_bot: false,
        });
    }
    let login = optional(&identity["displayName"]).or_else(|| optional(&identity["uniqueName"]))?;
    Some(Person {
        login,
        // What `--assigned-to` takes.
        id: optional(&identity["uniqueName"]),
        avatar_url: None,
        is_bot: false,
    })
}

fn tags(fields: &Value) -> Vec<String> {
    text(&fields["System.Tags"])
        .split(';')
        .map(str::trim)
        .filter(|tag| !tag.is_empty())
        .map(str::to_owned)
        .collect()
}

fn is_closed(state: &str, closed: &[String]) -> bool {
    closed.iter().any(|name| name.eq_ignore_ascii_case(state))
}

fn stock_closed() -> Vec<String> {
    STOCK_CLOSED.map(str::to_owned).to_vec()
}

fn summary(organization: &str, item: &Value, closed: &[String]) -> Option<IssueSummary> {
    let fields = &item["fields"];
    let id = item["id"]
        .as_i64()
        .or(fields["System.Id"].as_i64())
        .filter(|id| *id > 0)?;
    let project = optional(&fields["System.TeamProject"]).filter(|project| az::is_name(project))?;
    let state = text(&fields["System.State"]);
    let category = if is_closed(&state, closed) {
        Category::Closed
    } else {
        Category::Open
    };
    let priority = fields[PRIORITY]
        .as_u64()
        .and_then(|level| u8::try_from(level).ok())
        .filter(|level| (1..=4).contains(level));
    Some(IssueSummary {
        tracker: Tracker::Azure,
        host: HOST.into(),
        place: format!("{organization}/{project}"),
        key: id.to_string(),
        url: url(organization, &project, id),
        title: text(&fields["System.Title"]),
        author: person(&fields["System.CreatedBy"]),
        state: State {
            category,
            name: state,
            color: None,
        },
        created_at: text(&fields["System.CreatedDate"]),
        updated_at: text(&fields["System.ChangedDate"]),
        closed_at: optional(&fields["Microsoft.VSTS.Common.ClosedDate"])
            .filter(|_| category == Category::Closed),
        assignees: person(&fields["System.AssignedTo"]).into_iter().collect(),
        labels: tags(fields)
            .into_iter()
            .map(|name| Label {
                name,
                id: None,
                color: None,
            })
            .collect(),
        comment_count: fields["System.CommentCount"].as_i64(),
        priority,
        due_at: None,
    })
}

/// The states of a work item's type, with whether each is finished.
fn states_of(types: &Value, kind: &str) -> Vec<State> {
    let found = list(&types["value"])
        .iter()
        .find(|found| text(&found["name"]).eq_ignore_ascii_case(kind))
        .map(|found| list(&found["states"]).to_vec())
        .unwrap_or_default();
    found
        .iter()
        .filter_map(|state| {
            let name = optional(&state["name"])?;
            let category = if FINISHED.contains(&text(&state["category"]).as_str()) {
                Category::Closed
            } else {
                Category::Open
            };
            Some(State {
                category,
                name,
                color: super::color(&state["color"]),
            })
        })
        .collect()
}

/// The field a work item keeps its text in: a Bug has Repro Steps where other
/// types have a Description, as T3 Code reads it.
fn body_field(fields: &Value) -> &'static str {
    let is_empty = |field: &str| text(&fields[field]).trim().is_empty();
    let is_bug = text(&fields["System.WorkItemType"]).eq_ignore_ascii_case("Bug");
    if is_empty(DESCRIPTION) && (is_bug || !is_empty(REPRO_STEPS)) {
        REPRO_STEPS
    } else {
        DESCRIPTION
    }
}

/// A work item, by its number alone, once it's the link's project's.
fn show(organization: &str, project: &str, id: i64) -> Result<Value, String> {
    let item = az::read(&[
        "boards".into(),
        "work-item".into(),
        "show".into(),
        "--detect".into(),
        "false".into(),
        "--id".into(),
        id.to_string(),
        organization_arg(organization),
    ])?;
    if !text(&item["fields"]["System.TeamProject"]).eq_ignore_ascii_case(project) {
        return Err("Azure DevOps doesn't know that work item.".into());
    }
    Ok(item)
}

/// A project's id, which routes take as they are where a name can't go.
fn project_id(organization: &str, project: &str) -> Result<String, String> {
    let found = az::read(&[
        "devops".into(),
        "project".into(),
        "show".into(),
        "--detect".into(),
        "false".into(),
        format!("--project={project}"),
        organization_arg(organization),
    ])?;
    optional(&found["id"])
        .filter(|id| az::is_guid(id))
        .ok_or_else(|| "Azure DevOps doesn't know that project.".into())
}

fn work_item_types(organization: &str, project: &str) -> Result<Value, String> {
    az::invoke(
        organization,
        &Invoke::new("wit", "workitemtypes").route("project", project),
    )
}

/// A page of comments, newest first from Azure, oldest first here.
fn comments(
    organization: &str,
    project: &str,
    id: i64,
    before: Option<&str>,
) -> Result<CommentPage, String> {
    let mut request = Invoke::new("wit", "comments")
        .version(COMMENTS_VERSION)
        .route("project", project)
        .route("workItemId", id.to_string())
        .query("$top", COMMENTS_PER_PAGE.to_string())
        .query("order", "desc");
    if let Some(token) = before {
        request = request.query("continuationToken", encode_token(token));
    }
    Ok(comment_page(&az::invoke(organization, &request)?))
}

/// A continuation token as a query value `az` passes as it is.
fn encode_token(token: &str) -> String {
    token
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

fn comment_page(page: &Value) -> CommentPage {
    let mut comments: Vec<Comment> = list(&page["comments"])
        .iter()
        .filter(|comment| comment["isDeleted"] != true)
        .map(|comment| Comment {
            id: comment["id"].to_string(),
            person: person(&comment["createdBy"]),
            body: text(&comment["text"]),
            at: text(&comment["createdDate"]),
            is_internal: false,
            reactions: Vec::new(),
        })
        .collect();
    comments.reverse();
    CommentPage {
        comments,
        older_comments: optional(&page["continuationToken"]),
    }
}

fn parse_detail(
    organization: &str,
    item: &Value,
    types: &Value,
    page: CommentPage,
) -> Option<IssueDetail> {
    let fields = &item["fields"];
    let mut states = states_of(types, &text(&fields["System.WorkItemType"]));
    let closed: Vec<String> = if states.is_empty() {
        stock_closed()
    } else {
        states
            .iter()
            .filter(|state| state.category == Category::Closed)
            .map(|state| state.name.clone())
            .collect()
    };
    let summary = summary(organization, item, &closed)?;
    if !states.iter().any(|state| state.name == summary.state.name) {
        states.push(summary.state.clone());
    }
    let field = body_field(fields);
    Some(IssueDetail {
        body: text(&fields[field]),
        format: Format::Markdown,
        page,
        reactions: Vec::new(),
        events: Vec::new(),
        linked_pull_requests: Vec::new(),
        states,
        permissions: Permissions {
            // Azure's API has no reactions rcode can add.
            react: false,
            ..Permissions::ALL
        },
        has_one_assignee: true,
        has_priority: fields[PRIORITY].is_number(),
        schedule: Schedule::default(),
        start_at: None,
        estimate_minutes: None,
        comments_internally: false,
        // `az` only sends JSON, so no file can go through it.
        attaches: Attaches::Nothing,
        summary,
    })
}

/// `az boards work-item update`, with what was typed in files.
fn update(organization: &str, id: i64, args: Vec<String>) -> Result<(), String> {
    let mut all: Vec<String> = ["boards", "work-item", "update", "--detect", "false"]
        .map(str::to_owned)
        .into();
    all.extend([
        "--id".into(),
        id.to_string(),
        organization_arg(organization),
    ]);
    all.extend(args);
    az::write(&all).map(|_| ())
}

/// Markdown as the HTML Azure's descriptions are made of, line breaks
/// included. HTML in it stays as it is, since that's what a description
/// written there is when it's edited here, and Azure cleans what it shows.
fn to_html(markdown: &str) -> String {
    use pulldown_cmark::{Event, Options, Parser, html};
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let events = Parser::new_ext(markdown, options).map(|event| match event {
        Event::SoftBreak => Event::HardBreak,
        event => event,
    });
    let mut out = String::new();
    html::push_html(&mut out, events);
    out.trim_end().to_owned()
}

/// A file holding what was typed, which `az` reads with `@path`.
fn typed(folder: &Path, name: &str, value: &str) -> Result<String, String> {
    let file = folder.join(name);
    std::fs::write(&file, value)
        .map_err(|_| "rcode couldn't write that for Azure DevOps.".to_owned())?;
    Ok(format!("@{}", file.display()))
}

/// The tags, in a file too: `az` also reads `System.Tags=@path` as one, and
/// anyone in the project can name a tag `@/some/file`.
fn tags_field(folder: &Path, tags: &str) -> Result<String, String> {
    Ok(format!("System.Tags={}", typed(folder, "tags.txt", tags)?))
}

/// A name `az` takes as an option's value: never a file or another option.
fn is_plain(value: &str) -> bool {
    !value.trim().is_empty()
        && !value.starts_with(['@', '-'])
        && !value.contains(['\n', '\r', '\0'])
}

/// The arguments of a change, once what it's made from still holds.
fn change_args(
    item: &Value,
    states: &[State],
    change: &Change,
    folder: &Path,
) -> Result<Vec<String>, String> {
    let fields = &item["fields"];
    Ok(match change {
        Change::Title { title } => vec![format!("--title={}", typed(folder, "title.txt", title)?)],
        Change::Body { body, expected } => {
            let field = body_field(fields);
            check_unchanged(&text(&fields[field]), expected)?;
            if field == DESCRIPTION {
                vec![format!(
                    "--description={}",
                    typed(folder, "body.html", &to_html(body))?
                )]
            } else {
                vec![
                    "--fields".into(),
                    format!(
                        "{REPRO_STEPS}={}",
                        typed(folder, "body.html", &to_html(body))?
                    ),
                ]
            }
        }
        Change::State { name } => {
            if !is_plain(name) || !states.iter().any(|state| state.name == *name) {
                return Err(format!("This work item has no “{name}” state."));
            }
            vec![format!("--state={name}")]
        }
        Change::Label { id, add } => {
            let name = id.trim();
            if name.is_empty() || name.contains(';') {
                return Err("That isn't a tag.".into());
            }
            let mut all = tags(fields);
            all.retain(|tag| !tag.eq_ignore_ascii_case(name));
            if *add {
                all.push(name.to_owned());
            }
            vec!["--fields".into(), tags_field(folder, &all.join("; "))?]
        }
        Change::Assignee { id, add: true } => {
            if !is_plain(id) {
                return Err("That isn't an Azure DevOps account.".into());
            }
            vec![format!("--assigned-to={id}")]
        }
        Change::Assignee { add: false, .. } => vec!["--assigned-to=".into()],
        Change::Priority { level: Some(level) } => {
            vec!["--fields".into(), format!("{PRIORITY}={level}")]
        }
        Change::Priority { level: None } => {
            return Err("An Azure DevOps work item always has a priority.".into());
        }
        Change::Schedule { .. } => {
            return Err("rcode doesn't change the schedule of Azure DevOps work items.".into());
        }
        Change::Reaction { .. } => {
            return Err("Azure DevOps doesn't take reactions from rcode.".into());
        }
        Change::Comment { .. } => unreachable!("sent as a comment"),
    })
}

impl Source for Azure {
    fn inbox(&self, _repositories: &[String]) -> Result<IssueInbox, String> {
        let login = az::me().ok_or("Sign in to Azure DevOps in Settings → Accounts.")?;
        let mut organizations = az::organizations();
        let mut notice = if organizations.is_empty() {
            Some("rcode couldn't find your Azure DevOps organizations. Set one with az devops configure --defaults organization=https://dev.azure.com/<name>.".to_owned())
        } else if organizations.len() > az::MAX_ORGANIZATIONS {
            Some(format!(
                "Work items are read from your first {} organizations.",
                az::MAX_ORGANIZATIONS
            ))
        } else {
            None
        };
        organizations.truncate(az::MAX_ORGANIZATIONS);
        let queries = queries();
        type Found = Result<(String, Vec<Value>), String>;
        let mut jobs: Vec<Job<Found>> = Vec::new();
        for organization in &organizations {
            for query in &queries {
                let organization = organization.clone();
                jobs.push(Box::new(move || {
                    find(&organization, query).map(|found| (organization, found))
                }));
            }
        }
        let mut lists = Lists {
            login,
            notice: None,
            assigned: Vec::new(),
            created: Vec::new(),
            involved: Vec::new(),
            others: Vec::new(),
            closed: Vec::new(),
        };
        let total = jobs.len();
        let mut failed = 0;
        let closed = stock_closed();
        for (index, answer) in crate::pull_request_view::together(jobs)
            .into_iter()
            .enumerate()
        {
            let Some(Ok((organization, found))) = answer else {
                failed += 1;
                continue;
            };
            let rows = found
                .iter()
                .filter_map(|item| summary(&organization, item, &closed));
            match index % 3 {
                0 => lists.assigned.extend(rows),
                1 => lists.created.extend(rows),
                _ => lists.closed.extend(rows),
            }
        }
        if failed > 0 && failed == total {
            return Err("Couldn't read Azure DevOps. Try again in a moment.".into());
        }
        if failed > 0 {
            notice =
                Some("Some organizations couldn't be read, so work items may be missing.".into());
        }
        lists.notice = notice;
        Ok(lists.into_inbox())
    }

    fn detail(&self, link: &Link) -> Result<IssueDetail, String> {
        let (organization, project, id) = target(link)?;
        let item = show(organization, project, id)?;
        let project = project_id(organization, project)?;
        let project = project.as_str();
        let (types, page) = std::thread::scope(|scope| {
            let types = scope.spawn(|| work_item_types(organization, project));
            let page = comments(organization, project, id, None);
            let types = types
                .join()
                .unwrap_or_else(|_| Err("Azure DevOps didn't answer.".into()));
            (types, page)
        });
        // Without its types, the work item shows the states Azure's own processes have.
        let types = types.unwrap_or_default();
        let page = page?;
        parse_detail(organization, &item, &types, page)
            .ok_or_else(|| "Azure DevOps doesn't know that work item.".into())
    }

    fn older_comments(&self, link: &Link, before: &str) -> Result<CommentPage, String> {
        let (organization, project, id) = target(link)?;
        show(organization, project, id)?;
        let project = project_id(organization, project)?;
        comments(organization, &project, id, Some(before))
    }

    fn choices(&self, link: &Link) -> Result<IssueChoices, String> {
        let (organization, project, _) = target(link)?;
        let project = project_id(organization, project)?;
        let found = az::invoke(
            organization,
            &Invoke::new("core", "projects").route("projectId", project.as_str()),
        )?;
        let people = match optional(&found["defaultTeam"]["id"]).filter(|id| az::is_guid(id)) {
            Some(team) => az::read(&[
                "devops".into(),
                "team".into(),
                "list-member".into(),
                "--detect".into(),
                "false".into(),
                format!("--team={team}"),
                format!("--project={project}"),
                "--top=200".into(),
                organization_arg(organization),
            ])?
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|member| person(&member["identity"]))
            .filter(|person| person.id.is_some())
            .collect(),
            None => Vec::new(),
        };
        let tags = az::invoke(
            organization,
            &Invoke::new("wit", "tags").route("project", project.as_str()),
        )
        .unwrap_or_default();
        let labels = list(&tags["value"])
            .iter()
            .filter_map(|tag| optional(&tag["name"]))
            .map(|name| Label {
                name,
                id: None,
                color: None,
            })
            .collect();
        Ok(IssueChoices { people, labels })
    }

    fn edit(&self, link: &Link, change: &Change) -> Result<(), String> {
        let (organization, project, id) = target(link)?;
        let item = show(organization, project, id)?;
        if let Change::Comment { body } = change {
            let project = project_id(organization, project)?;
            return az::invoke(
                organization,
                &Invoke::new("wit", "comments")
                    .version(COMMENTS_VERSION)
                    .route("project", project.as_str())
                    .route("workItemId", id.to_string())
                    .query("format", "markdown")
                    .send("POST", Some(json!({ "text": body }))),
            )
            .map(|_| ());
        }
        let states = if matches!(change, Change::State { .. }) {
            let project = project_id(organization, project)?;
            states_of(
                &work_item_types(organization, &project)?,
                &text(&item["fields"]["System.WorkItemType"]),
            )
        } else {
            Vec::new()
        };
        let folder = az::scratch()?;
        update(
            organization,
            id,
            change_args(&item, &states, change, folder.path())?,
        )
    }

    fn places(&self, _repositories: &[String]) -> Result<Vec<Place>, String> {
        let mut organizations = az::organizations();
        organizations.truncate(az::MAX_ORGANIZATIONS);
        let jobs: Vec<Job<Result<Vec<Place>, String>>> = organizations
            .into_iter()
            .map(|organization| {
                Box::new(move || {
                    let found = az::read(&[
                        "devops".into(),
                        "project".into(),
                        "list".into(),
                        "--detect".into(),
                        "false".into(),
                        "--top=100".into(),
                        organization_arg(&organization),
                    ])?;
                    Ok(projects(&organization, &found))
                }) as Job<Result<Vec<Place>, String>>
            })
            .collect();
        Ok(all_of("Azure DevOps", jobs)?
            .into_iter()
            .flatten()
            .collect())
    }

    fn create(&self, issue: &NewIssue) -> Result<String, String> {
        let (organization, project) = issue.place.split_once('/').unwrap_or_default();
        if !az::is_organization(organization) || !az::is_name(project) {
            return Err("Choose an Azure DevOps project first.".into());
        }
        let id = project_id(organization, project)?;
        let kind = new_type(&work_item_types(organization, &id)?)
            .ok_or("That project has no type of work item rcode can create.")?;
        let folder = az::scratch()?;
        let mut args: Vec<String> = ["boards", "work-item", "create", "--detect", "false"]
            .map(str::to_owned)
            .into();
        args.extend([
            format!("--project={project}"),
            format!("--type={kind}"),
            format!(
                "--title={}",
                typed(folder.path(), "title.txt", &issue.title)?
            ),
            organization_arg(organization),
        ]);
        if !issue.body.trim().is_empty() {
            args.push(format!(
                "--description={}",
                typed(folder.path(), "body.html", &to_html(&issue.body))?
            ));
        }
        let mut fields = Vec::new();
        if let Some(level) = issue.priority {
            fields.push(format!("{PRIORITY}={level}"));
        }
        let wanted: Vec<&String> = issue
            .labels
            .iter()
            .filter(|label| !label.contains(';') && !label.trim().is_empty())
            .collect();
        if !wanted.is_empty() {
            let tags: Vec<&str> = wanted.iter().map(|label| label.trim()).collect();
            fields.push(tags_field(folder.path(), &tags.join("; "))?);
        }
        if !fields.is_empty() {
            args.push("--fields".into());
            args.extend(fields);
        }
        let made = az::write(&args)?;
        made["id"]
            .as_i64()
            .filter(|id| *id > 0)
            .map(|id| url(organization, project, id))
            .ok_or_else(|| "Azure DevOps didn't say where the work item is.".into())
    }
}

fn projects(organization: &str, found: &Value) -> Vec<Place> {
    let rows = found["value"]
        .as_array()
        .or(found.as_array())
        .cloned()
        .unwrap_or_default();
    rows.iter()
        .filter_map(|project| optional(&project["name"]))
        .filter(|name| az::is_name(name) && !name.starts_with('_'))
        .map(|name| {
            let id = format!("{organization}/{name}");
            Place {
                name: id.clone(),
                id,
            }
        })
        .collect()
}

/// The first type of work item of `NEW_TYPES` a project has and hasn't
/// turned off.
fn new_type(types: &Value) -> Option<String> {
    let enabled: Vec<String> = list(&types["value"])
        .iter()
        .filter(|kind| kind["isDisabled"] != true)
        .filter_map(|kind| optional(&kind["name"]))
        .collect();
    NEW_TYPES
        .iter()
        .find_map(|wanted| {
            enabled
                .iter()
                .find(|name| name.eq_ignore_ascii_case(wanted))
        })
        .filter(|name| is_plain(name))
        .cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item() -> Value {
        json!({
            "id": 77,
            "fields": {
                "System.Id": 77,
                "System.Title": "The page loads slowly",
                "System.State": "Active",
                "System.WorkItemType": "Bug",
                "System.TeamProject": "My Platform",
                "System.CreatedDate": "2026-07-01T00:00:00Z",
                "System.ChangedDate": "2026-07-03T00:00:00Z",
                "System.CreatedBy": { "displayName": "Bilal Hassan", "uniqueName": "bilal@acme.dev" },
                "System.AssignedTo": "Julius Ng <julius@acme.dev>",
                "System.CommentCount": 2,
                "System.Tags": "perf; web",
                "Microsoft.VSTS.Common.Priority": 2,
                "Microsoft.VSTS.TCM.ReproSteps": "<p>Open it.</p>",
            },
        })
    }

    fn types() -> Value {
        json!({ "value": [
            { "name": "Bug", "states": [
                { "name": "New", "category": "Proposed", "color": "b2b2b2" },
                { "name": "Active", "category": "InProgress" },
                { "name": "Shipped", "category": "Completed" },
            ] },
            { "name": "Issue", "isDisabled": true },
            { "name": "Task" },
        ]})
    }

    #[test]
    fn reads_a_work_item_as_an_issue() {
        let page = comment_page(&json!({
            "comments": [
                { "id": 9, "text": "Second", "createdBy": { "displayName": "Ana" }, "createdDate": "t2" },
                { "id": 8, "text": "First", "createdBy": { "displayName": "Julius" }, "createdDate": "t1" },
                { "id": 7, "text": "gone", "isDeleted": true },
            ],
            "continuationToken": "abc+/=",
        }));
        assert_eq!(
            page.comments
                .iter()
                .map(|c| c.body.as_str())
                .collect::<Vec<_>>(),
            ["First", "Second"]
        );
        assert_eq!(page.older_comments.as_deref(), Some("abc+/="));
        assert_eq!(encode_token("abc+/="), "abc%2B%2F%3D");
        let detail = parse_detail("acme", &item(), &types(), page).unwrap();
        let summary = &detail.summary;
        assert_eq!(
            summary.url,
            "https://dev.azure.com/acme/My%20Platform/_workitems/edit/77"
        );
        assert_eq!(
            (summary.place.as_str(), summary.key.as_str()),
            ("acme/My Platform", "77")
        );
        assert_eq!(summary.assignees[0].login, "Julius Ng");
        assert_eq!(summary.assignees[0].id.as_deref(), Some("julius@acme.dev"));
        assert_eq!(summary.labels.len(), 2);
        assert_eq!(summary.priority, Some(2));
        // A Bug keeps its text in Repro Steps.
        assert_eq!(detail.body, "<p>Open it.</p>");
        let names: Vec<_> = detail
            .states
            .iter()
            .map(|s| (s.name.as_str(), s.category))
            .collect();
        assert_eq!(
            names,
            [
                ("New", Category::Open),
                ("Active", Category::Open),
                ("Shipped", Category::Closed)
            ]
        );
        assert!(detail.has_priority && !detail.permissions.react);
    }

    #[test]
    fn lists_with_wiql_and_quotes_text() {
        let queries = queries();
        assert!(queries[0].contains("[System.AssignedTo] = @Me"));
        assert!(queries[2].contains("IN ('Closed', 'Done', 'Removed', 'Resolved', 'Completed')"));
        assert_eq!(quoted("it's"), "'it''s'");
        let mut closed = item();
        closed["fields"]["System.State"] = json!("Done");
        closed["fields"]["Microsoft.VSTS.Common.ClosedDate"] = json!("t9");
        let row = summary("acme", &closed, &stock_closed()).unwrap();
        assert_eq!(
            (row.state.category, row.closed_at.as_deref()),
            (Category::Closed, Some("t9"))
        );
        let mut elsewhere = item();
        elsewhere["fields"]["System.TeamProject"] = json!("@etc");
        assert!(summary("acme", &elsewhere, &stock_closed()).is_none());
    }

    #[test]
    fn changes_go_as_arguments_az_never_reads_as_files() {
        let folder = tempfile::tempdir().unwrap();
        let states = states_of(&types(), "Bug");
        let args = |change: Change| change_args(&item(), &states, &change, folder.path());
        let title = args(Change::Title {
            title: "@/etc/passwd".into(),
        })
        .unwrap();
        assert!(title[0].starts_with("--title=@"));
        assert_eq!(
            std::fs::read_to_string(folder.path().join("title.txt")).unwrap(),
            "@/etc/passwd"
        );
        let body = args(Change::Body {
            body: "Steps".into(),
            expected: "<p>Open it.</p>".into(),
        })
        .unwrap();
        let written = |name: &str| std::fs::read_to_string(folder.path().join(name)).unwrap();
        assert!(body[1].starts_with("Microsoft.VSTS.TCM.ReproSteps=@"));
        assert_eq!(written("body.html"), "<p>Steps</p>");
        assert!(
            args(Change::Body {
                body: "x".into(),
                expected: "old".into()
            })
            .is_err()
        );
        assert_eq!(
            args(Change::State {
                name: "Shipped".into()
            })
            .unwrap(),
            ["--state=Shipped"]
        );
        assert!(
            args(Change::State {
                name: "Nope".into()
            })
            .is_err()
        );
        let tags = args(Change::Label {
            id: "ux".into(),
            add: true,
        })
        .unwrap();
        assert!(tags[1].starts_with("System.Tags=@"));
        assert_eq!(written("tags.txt"), "perf; web; ux");
        args(Change::Label {
            id: "PERF".into(),
            add: false,
        })
        .unwrap();
        assert_eq!(written("tags.txt"), "web");
        assert!(
            args(Change::Label {
                id: "a;b".into(),
                add: true
            })
            .is_err()
        );
        assert_eq!(
            args(Change::Assignee {
                id: "ana@acme.dev".into(),
                add: true
            })
            .unwrap(),
            ["--assigned-to=ana@acme.dev"]
        );
        assert!(
            args(Change::Assignee {
                id: "@file".into(),
                add: true
            })
            .is_err()
        );
        assert_eq!(
            args(Change::Assignee {
                id: "x".into(),
                add: false
            })
            .unwrap(),
            ["--assigned-to="]
        );
        assert!(args(Change::Priority { level: None }).is_err());
    }

    #[test]
    fn a_tag_or_text_named_like_a_file_never_reads_it() {
        let folder = az::scratch().unwrap();
        let mut item = item();
        // Someone else in the project named this tag.
        item["fields"]["System.Tags"] = json!("@/etc/passwd; web");
        for change in [
            Change::Label {
                id: "web".into(),
                add: false,
            },
            Change::Body {
                body: "@/etc/passwd".into(),
                expected: "<p>Open it.</p>".into(),
            },
        ] {
            let args = change_args(&item, &[], &change, folder.path()).unwrap();
            assert!(!args.iter().any(|arg| arg.contains("passwd")), "{args:?}");
            assert!(!args.iter().any(|arg| az::reads_a_file(arg)), "{args:?}");
        }
    }

    #[test]
    fn descriptions_are_written_as_html() {
        assert_eq!(
            to_html("## Plan\nOne\nTwo **bold** a < b\n\n- x\n- y"),
            "<h2>Plan</h2>\n<p>One<br />\nTwo <strong>bold</strong> a &lt; b</p>\n<ul>\n<li>x</li>\n<li>y</li>\n</ul>"
        );
        // One written in Azure, edited here.
        let html = "<div>Open <b>it</b>.<br></div><div><img src=\"https://a.example/b.png\"></div>";
        assert_eq!(to_html(html), html);
        assert_eq!(to_html(""), "");
    }

    #[test]
    fn creates_the_first_type_a_project_has() {
        assert_eq!(new_type(&types()).as_deref(), Some("Task"));
        assert_eq!(new_type(&json!({ "value": [{ "name": "Epic" }] })), None);
        let places = projects(
            "acme",
            &json!({ "value": [{ "name": "My Platform" }, { "name": "_bad" }] }),
        );
        assert_eq!(
            places,
            [Place {
                id: "acme/My Platform".into(),
                name: "acme/My Platform".into()
            }]
        );
    }
}
