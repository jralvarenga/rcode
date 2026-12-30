//! Opens a pull request on the host the branch was pushed to, through that
//! host's own CLI: `gh`, `glab`, `bkt`, `origin` or `az`. Each request names
//! the repository itself, sends its text as a JSON body or a file, and never
//! prompts.
use super::status::{GitStatus, read_status};
use super::{read, run_command};
use crate::accounts;
use crate::cli::environment;
use crate::watches::remote::{Host, guess, parse_remote};
use serde_json::{Value, json};
use std::time::Duration;

const CLI_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug)]
pub struct Request {
    pub title: String,
    pub body: String,
    pub base: String,
    pub draft: bool,
    /// Whose repository it opens on, when the person agreed to open it on
    /// the one their fork came from.
    pub upstream: Option<String>,
}

/// One run of a host's CLI.
#[derive(Debug, PartialEq)]
pub struct Call {
    pub binary: &'static str,
    pub args: Vec<String>,
    pub input: Option<String>,
}

/// Where the branch was pushed: the host, its name and the repository's path.
#[derive(Debug, PartialEq)]
pub struct Place {
    pub host: Host,
    pub hostname: String,
    pub path: String,
}

/// Returns the pull request's link, and whether it was open already.
pub fn create(
    folder: &str,
    request: &Request,
    expected_branch: &str,
) -> Result<(String, bool), String> {
    let status = read_status(folder)?.ok_or("This folder isn't in a Git repository.")?;
    let branch = check(&status, request, expected_branch)?;
    let root = status.root.as_str();
    let remote = status.remote.as_deref().unwrap_or_default();
    let url = read(root, &["remote", "get-url", "--push", remote])?;
    if let Some((host, path)) = parse_remote(url.trim())
        && let Some(repo) = crate::pull_request_view::self_hosted::remote(&host, &path)
    {
        return crate::pull_request_view::self_hosted::create(&repo, &branch, request);
    }
    let place = locate(url.trim())?;
    let run = |call: &Call| run_call(root, call);
    match place.host {
        Host::Github => github::create(&place, &branch, request, run),
        Host::Gitlab => {
            // A remote can name any host, and glab would send it a token of
            // the environment.
            let accounts = accounts::signed_in(accounts::HostId::Gitlab);
            require_account(&place.hostname, &accounts)?;
            gitlab::create(&place, &branch, request, run)
        }
        Host::Bitbucket => bitbucket::create(&place, &branch, request, run),
        Host::Origin => origin::create(&place, &branch, request, run),
        Host::Forgejo | Host::BitbucketDataCenter => {
            Err("Connect this server in Settings → Accounts.".into())
        }
        Host::Azure => azure::create(&place, &branch, request),
    }
}

pub fn require_account(
    hostname: &str,
    accounts: &[(String, Option<String>)],
) -> Result<(), String> {
    accounts
        .iter()
        .any(|(known, _)| known.eq_ignore_ascii_case(hostname))
        .then_some(())
        .ok_or_else(|| format!("Sign in to {hostname} with GitLab's CLI first: glab auth login --hostname {hostname}"))
}

/// The repository a GitHub fork came from, where its pull requests open.
pub fn upstream(folder: &str) -> Result<Option<String>, String> {
    let status = read_status(folder)?.ok_or("This folder isn't in a Git repository.")?;
    let Some(remote) = status.remote.as_deref() else {
        return Ok(None);
    };
    let root = status.root.as_str();
    let url = read(root, &["remote", "get-url", "--push", remote])?;
    let place = locate(url.trim())?;
    if place.host != Host::Github {
        return Ok(None);
    }
    let repository = run_call(root, &github::repository(&place))?;
    let plan = github::plan(&place, "", &repository);
    Ok(plan.head_repo.is_some().then_some(plan.target))
}

/// The branch, when it can have a pull request now.
pub fn check(status: &GitStatus, request: &Request, expected: &str) -> Result<String, String> {
    let branch = match status.branch.as_deref() {
        None => return Err("This checkout isn't on a branch.".into()),
        Some(branch) if branch != expected => {
            return Err(format!(
                "This checkout is on {branch} now, not {expected}. Look at it again first."
            ));
        }
        Some(branch) => branch.to_owned(),
    };
    if status.default_branch.as_deref() == Some(branch.as_str()) {
        return Err(format!(
            "{branch} is the default branch. Make a branch for this work first."
        ));
    }
    if request.title.is_empty() {
        return Err("Write a title first.".into());
    }
    if request.base.is_empty() || request.base.starts_with('-') {
        return Err("Choose the branch to merge into.".into());
    }
    if request.base == branch {
        return Err(format!(
            "{branch} can't be merged into itself. Choose another base."
        ));
    }
    if status.remote.is_none() {
        return Err("This repository has no remote to open a pull request on.".into());
    }
    if status.head.is_none() || !status.is_published || status.ahead > 0 {
        return Err(format!(
            "Push {branch} first, so the pull request has its latest commits."
        ));
    }
    Ok(branch)
}

/// Whether an owner or a repository can be called this.
pub fn is_name(part: &str) -> bool {
    !part.is_empty()
        && part != "."
        && part != ".."
        && part
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._".contains(&byte))
}

/// The host of a push URL, refusing what rcode can't open pull requests on.
pub fn locate(url: &str) -> Result<Place, String> {
    let (hostname, path) =
        parse_remote(url).ok_or("rcode can't tell which host this remote is on.")?;
    if let Some(repo) = crate::pull_request_view::self_hosted::remote(&hostname, &path) {
        return Ok(Place {
            host: repo.host().into(),
            hostname: repo.base.clone(),
            path: repo.name(),
        });
    }
    let host = guess(&hostname, &path);
    if host == Host::Azure {
        // Azure's names can have spaces, and its paths have a shape of their own.
        return crate::cli::azure::Repo::from_remote(&hostname, &path)
            .map(|_| Place {
                host,
                hostname: hostname.clone(),
                path: path.clone(),
            })
            .ok_or_else(|| format!("rcode can't tell the Azure DevOps repository at {hostname}."));
    }
    let is_known = match host {
        Host::Github => hostname == "github.com",
        Host::Bitbucket => hostname == "bitbucket.org",
        Host::Gitlab | Host::Origin | Host::Forgejo | Host::BitbucketDataCenter => true,
        Host::Azure => unreachable!("read above"),
    };
    let parts: Vec<&str> = path.split('/').collect();
    let has_shape = match host {
        Host::Gitlab => parts.len() >= 2,
        _ => parts.len() == 2,
    };
    if !is_known || !has_shape || !parts.iter().all(|part| is_name(part)) {
        return Err(format!(
            "rcode opens pull requests on GitHub, GitLab, Bitbucket Cloud, Origin and Azure DevOps, and can't tell the repository at {hostname}."
        ));
    }
    Ok(Place {
        host,
        hostname,
        path,
    })
}

pub fn run_call(root: &str, call: &Call) -> Result<Value, String> {
    let (label, binary) = match call.binary {
        "gh" => ("GitHub", "gh"),
        "glab" => ("GitLab", "glab"),
        "bkt" => ("Bitbucket", "bkt"),
        _ => ("Origin", "origin"),
    };
    let env = environment::get(false);
    let path = env.resolve(binary).ok_or_else(|| {
        format!("{label}'s CLI ({binary}) isn't installed. Install it in Settings → Accounts.")
    })?;
    let mut command = env.command(&path);
    command
        .current_dir(root)
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_PROMPT", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .args(&call.args);
    if binary == "bkt" {
        // Never whatever context is active, which can be a company's server.
        command.arg(format!("--context={}", crate::cli::bitbucket::context()?));
    }
    let result = run_command(command, call.input.as_deref(), CLI_TIMEOUT)
        .ok_or_else(|| format!("{label}'s CLI couldn't start."))?;
    let answer: Option<Value> = serde_json::from_slice(&result.stdout).ok();
    if result.success() {
        return answer
            .ok_or_else(|| format!("{label} answered with something rcode didn't understand."));
    }
    if result.status.is_none() {
        return Err(format!("{label} took too long to answer."));
    }
    let reason = answer
        .as_ref()
        .and_then(reason_of)
        .or_else(|| {
            String::from_utf8_lossy(&result.stderr)
                .lines()
                .map(str::trim)
                .find(|line| !line.is_empty())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "it didn't say why".into());
    Err(format!("{label} refused: {reason}"))
}

/// The reason in a host's error answer: GitHub's `message` and `errors`,
/// GitLab's `message` (text, list or fields), Bitbucket's `error.message` and
/// Origin's `message`.
pub fn reason_of(answer: &Value) -> Option<String> {
    let details: Vec<String> = answer["errors"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|error| error["message"].as_str().map(str::to_owned))
        .collect();
    if !details.is_empty() {
        return Some(details.join(" "));
    }
    let message = &answer["message"];
    let error = &answer["error"]["message"];
    let text = |value: &Value| -> Option<String> {
        match value {
            Value::String(text) if !text.is_empty() => Some(text.clone()),
            Value::Array(items) => Some(
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .collect::<Vec<_>>()
                    .join(" "),
            ),
            Value::Object(fields) => Some(
                fields
                    .iter()
                    .map(|(field, value)| match value {
                        Value::Array(items) => format!(
                            "{field} {}",
                            items
                                .iter()
                                .filter_map(Value::as_str)
                                .collect::<Vec<_>>()
                                .join(", ")
                        ),
                        other => format!("{field} {other}"),
                    })
                    .collect::<Vec<_>>()
                    .join("; "),
            ),
            _ => None,
        }
    };
    text(message)
        .or_else(|| text(error))
        .filter(|reason| !reason.trim().is_empty())
}

/// Percent-encodes a whole path segment or query value, so no CLI can read a
/// placeholder (`{owner}`, `:id`) in it.
pub fn encode(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// A link the host gave, which must be https.
pub fn link(value: &Value) -> Option<String> {
    value
        .as_str()
        .filter(|url| url.starts_with("https://") && !url.contains(char::is_whitespace))
        .map(str::to_owned)
}

pub fn api(binary: &'static str, args: &[&str], input: Option<Value>) -> Call {
    Call {
        binary,
        args: args.iter().map(|arg| (*arg).to_owned()).collect(),
        input: input.map(|body| body.to_string()),
    }
}

pub mod github {
    use super::*;

    /// The repository to open it on and the head to name: a fork opens it on
    /// its parent, with the fork's owner before the branch.
    #[derive(Debug, PartialEq)]
    pub struct Plan {
        pub target: String,
        pub head: String,
        pub head_repo: Option<String>,
    }

    pub fn repository(place: &Place) -> Call {
        api("gh", &["api", &format!("repos/{}", place.path)], None)
    }

    pub fn plan(place: &Place, branch: &str, repository: &Value) -> Plan {
        let (owner, name) = place.path.split_once('/').unwrap_or_default();
        let parent = repository["parent"]["full_name"]
            .as_str()
            .filter(|_| repository["fork"].as_bool() == Some(true))
            .filter(|parent| parent.split('/').count() == 2);
        match parent {
            Some(parent) => Plan {
                target: parent.to_owned(),
                head: format!("{owner}:{branch}"),
                head_repo: Some(name.to_owned()),
            },
            None => Plan {
                target: place.path.clone(),
                head: branch.to_owned(),
                head_repo: None,
            },
        }
    }

    pub fn open(place: &Place, plan: &Plan, branch: &str) -> Call {
        let (owner, _) = place.path.split_once('/').unwrap_or_default();
        let head = encode(&format!("{owner}:{branch}"));
        let endpoint = format!("repos/{}/pulls?head={head}&state=open", plan.target);
        api("gh", &["api", "--method", "GET", &endpoint], None)
    }

    pub fn make(plan: &Plan, request: &Request) -> Call {
        let mut body = json!({
            "title": request.title,
            "head": plan.head,
            "base": request.base,
            "body": request.body,
            "draft": request.draft,
        });
        if let Some(repo) = &plan.head_repo {
            body["head_repo"] = json!(repo);
        }
        let endpoint = format!("repos/{}/pulls", plan.target);
        api(
            "gh",
            &["api", "--method", "POST", &endpoint, "--input", "-"],
            Some(body),
        )
    }

    pub fn create(
        place: &Place,
        branch: &str,
        request: &Request,
        run: impl Fn(&Call) -> Result<Value, String>,
    ) -> Result<(String, bool), String> {
        let plan = plan(place, branch, &run(&repository(place))?);
        let open = run(&open(place, &plan, branch))?;
        if let Some(url) = open
            .as_array()
            .and_then(|list| list.first())
            .and_then(|pr| link(&pr["html_url"]))
        {
            return Ok((url, true));
        }
        // It would show up in someone else's repository, so that's never a
        // surprise.
        if plan.head_repo.is_some() && request.upstream.as_deref() != Some(&plan.target) {
            return Err(format!(
                "This repository is a fork, so its pull request opens on {}. Open the dialog again to confirm that.",
                plan.target
            ));
        }
        let made = run(&make(&plan, request))?;
        link(&made["html_url"])
            .map(|url| (url, false))
            .ok_or_else(|| "GitHub didn't say where the pull request is.".into())
    }
}

pub mod gitlab {
    use super::*;

    fn project(place: &Place) -> String {
        format!("projects/{}", encode(&place.path))
    }

    fn call(place: &Place, args: &[&str], input: Option<Value>) -> Call {
        let mut all = vec!["api", "--hostname", &place.hostname];
        all.extend(args);
        api("glab", &all, input)
    }

    pub fn repository(place: &Place) -> Call {
        call(place, &[&project(place)], None)
    }

    /// GitLab opens a fork's merge request on the fork unless told which
    /// project to target, and rcode can't tell which one is meant.
    pub fn refuse_fork(repository: &Value) -> Result<(), String> {
        if repository["forked_from_project"].is_object() {
            return Err("This project is a fork. Open its merge request on GitLab, where you can choose the project it goes to.".into());
        }
        Ok(())
    }

    pub fn open(place: &Place, branch: &str) -> Call {
        let endpoint = format!(
            "{}/merge_requests?state=opened&source_branch={}",
            project(place),
            encode(branch)
        );
        call(place, &["--method", "GET", &endpoint], None)
    }

    /// GitLab's create endpoint has no draft field: a title starting with
    /// `Draft:` makes one.
    pub fn make(place: &Place, branch: &str, request: &Request) -> Call {
        let title = if request.draft && !is_draft(&request.title) {
            format!("Draft: {}", request.title)
        } else {
            request.title.clone()
        };
        let body = json!({
            "source_branch": branch,
            "target_branch": request.base,
            "title": title,
            "description": request.body,
        });
        let endpoint = format!("{}/merge_requests", project(place));
        call(
            place,
            &[
                "--method",
                "POST",
                &endpoint,
                "--input",
                "-",
                // GitLab only reads a body it's told is JSON.
                "--header",
                "Content-Type: application/json",
            ],
            Some(body),
        )
    }

    fn is_draft(title: &str) -> bool {
        let lower = title.to_lowercase();
        ["draft:", "[draft]", "(draft)"]
            .iter()
            .any(|mark| lower.starts_with(mark))
    }

    pub fn create(
        place: &Place,
        branch: &str,
        request: &Request,
        run: impl Fn(&Call) -> Result<Value, String>,
    ) -> Result<(String, bool), String> {
        refuse_fork(&run(&repository(place))?)?;
        let open = run(&open(place, branch))?;
        if let Some(url) = open
            .as_array()
            .and_then(|list| list.first())
            .and_then(|mr| link(&mr["web_url"]))
        {
            return Ok((url, true));
        }
        let made = run(&make(place, branch, request))?;
        link(&made["web_url"])
            .map(|url| (url, false))
            .ok_or_else(|| "GitLab didn't say where the merge request is.".into())
    }
}

/// Azure DevOps, through `az repos pr`, after T3 Code's `createPullRequest`
/// (MIT, see THIRD_PARTY_NOTICES).
pub mod azure {
    use super::*;
    use crate::cli::azure::{self as az, Repo};

    /// The arguments every call names the repository with. Names were checked
    /// when the remote was read, and go joined to their option, so none reads
    /// as a file or an option.
    fn scope(repo: &Repo) -> Vec<String> {
        vec![
            "--detect".into(),
            "false".into(),
            format!("--project={}", repo.project),
            format!("--repository={}", repo.name),
            format!(
                "--organization={}",
                az::organization_url(&repo.organization)
            ),
        ]
    }

    pub fn open(repo: &Repo, branch: &str) -> Vec<String> {
        let mut args: Vec<String> = ["repos", "pr", "list"].map(str::to_owned).into();
        args.extend(scope(repo));
        // A whole ref, so a branch named `@…` never reads as a file.
        args.extend([
            format!("--source-branch=refs/heads/{branch}"),
            "--status=active".into(),
            "--top=5".into(),
        ]);
        args
    }

    /// The title and description go in files: `az` reads `@path` as one, so
    /// text that starts with `@` would read a file of this computer.
    pub fn make(
        repo: &Repo,
        branch: &str,
        request: &Request,
        title: &std::path::Path,
        body: &std::path::Path,
    ) -> Vec<String> {
        let mut args: Vec<String> = ["repos", "pr", "create"].map(str::to_owned).into();
        args.extend(scope(repo));
        args.extend([
            format!("--source-branch=refs/heads/{branch}"),
            format!("--target-branch=refs/heads/{}", request.base),
            format!("--title=@{}", title.display()),
            format!("--description=@{}", body.display()),
        ]);
        if request.draft {
            args.push("--draft=true".into());
        }
        args
    }

    /// The link of a pull request `az` answered with, in its own repository.
    pub fn link(repo: &Repo, pr: &Value) -> Option<String> {
        let number = pr["pullRequestId"].as_u64().filter(|number| *number > 0)?;
        let same = Repo {
            organization: repo.organization.clone(),
            project: pr["repository"]["project"]["name"].as_str()?.to_owned(),
            name: pr["repository"]["name"].as_str()?.to_owned(),
        };
        same.is(repo)
            .then(|| format!("{}/pullrequest/{number}", repo.web_url()))
    }

    pub fn create(
        place: &Place,
        branch: &str,
        request: &Request,
    ) -> Result<(String, bool), String> {
        let repo = Repo::from_remote(&place.hostname, &place.path)
            .ok_or("rcode can't tell the Azure DevOps repository.")?;
        let open = az::read(&open(&repo, branch))?;
        if let Some(url) = open
            .as_array()
            .into_iter()
            .flatten()
            .find_map(|pr| link(&repo, pr))
        {
            return Ok((url, true));
        }
        let folder = az::scratch()?;
        let (title, body) = (
            folder.path().join("title.txt"),
            folder.path().join("description.md"),
        );
        std::fs::write(&title, &request.title)
            .and_then(|()| std::fs::write(&body, &request.body))
            .map_err(|_| "rcode couldn't write the pull request's text.".to_owned())?;
        let made = az::write(&make(&repo, branch, request, &title, &body))?;
        link(&repo, &made)
            .map(|url| (url, false))
            .ok_or_else(|| "Azure DevOps didn't say where the pull request is.".into())
    }
}

pub mod bitbucket {
    use super::*;

    fn repository_path(place: &Place) -> String {
        format!("/repositories/{}", place.path)
    }

    pub fn repository(place: &Place) -> Call {
        api("bkt", &["api", &repository_path(place)], None)
    }

    /// A fork's pull request goes to the fork unless told otherwise, and rcode
    /// can't tell which repository is meant.
    pub fn refuse_fork(repository: &Value) -> Result<(), String> {
        if repository["parent"].is_object() {
            return Err("This repository is a fork. Open its pull request on Bitbucket, where you can choose the repository it goes to.".into());
        }
        Ok(())
    }

    /// Bitbucket's query language quotes text with `"` and escapes with `\`.
    pub fn open(place: &Place, branch: &str) -> Call {
        let quoted = branch.replace('\\', "\\\\").replace('"', "\\\"");
        let query = format!("q=source.branch.name=\"{quoted}\"");
        let path = format!("{}/pullrequests", repository_path(place));
        api(
            "bkt",
            &["api", &path, "--param", "state=OPEN", "--param", &query],
            None,
        )
    }

    pub fn make(place: &Place, branch: &str, request: &Request) -> Call {
        let body = json!({
            "title": request.title,
            "description": request.body,
            "source": { "branch": { "name": branch } },
            "destination": { "branch": { "name": request.base } },
            "draft": request.draft,
        });
        let path = format!("{}/pullrequests", repository_path(place));
        Call {
            binary: "bkt",
            args: [
                "api",
                &path,
                "--method",
                "POST",
                "--input",
                &body.to_string(),
            ]
            .map(str::to_owned)
            .to_vec(),
            input: None,
        }
    }

    pub fn create(
        place: &Place,
        branch: &str,
        request: &Request,
        run: impl Fn(&Call) -> Result<Value, String>,
    ) -> Result<(String, bool), String> {
        refuse_fork(&run(&repository(place))?)?;
        let open = run(&open(place, branch))?;
        let same_repository = |pr: &&Value| {
            pr["source"]["repository"]["full_name"]
                .as_str()
                .is_none_or(|name| name.eq_ignore_ascii_case(&place.path))
        };
        let found = open["values"]
            .as_array()
            .and_then(|list| list.iter().find(same_repository))
            .and_then(|pr| link(&pr["links"]["html"]["href"]));
        if let Some(url) = found {
            return Ok((url, true));
        }
        let made = run(&make(place, branch, request))?;
        link(&made["links"]["html"]["href"])
            .map(|url| (url, false))
            .ok_or_else(|| "Bitbucket didn't say where the pull request is.".into())
    }
}

pub mod origin {
    use super::*;

    fn pulls(place: &Place) -> String {
        format!("/repos/{}/pulls", place.path)
    }

    pub fn open(place: &Place, branch: &str) -> Call {
        let endpoint = format!("{}?head={}&state=open", pulls(place), encode(branch));
        api("origin", &["api", "--method", "GET", &endpoint], None)
    }

    pub fn make(place: &Place, branch: &str, request: &Request) -> Call {
        let body = json!({
            "title": request.title,
            "body": request.body,
            "head": branch,
            "base": request.base,
            "draft": request.draft,
        });
        api(
            "origin",
            &["api", "--method", "POST", &pulls(place), "--input", "-"],
            Some(body),
        )
    }

    /// Its `webUrl`, or, when Origin couldn't form one, the documented form.
    pub fn url_of(place: &Place, pull_request: &Value) -> Option<String> {
        link(&pull_request["webUrl"]).or_else(|| {
            let number = pull_request["number"].as_str()?;
            number
                .bytes()
                .all(|byte| byte.is_ascii_digit())
                .then(|| format!("https://cursor.com/codebase/{}/pull/{number}", place.path))
        })
    }

    pub fn create(
        place: &Place,
        branch: &str,
        request: &Request,
        run: impl Fn(&Call) -> Result<Value, String>,
    ) -> Result<(String, bool), String> {
        let open = run(&open(place, branch))?;
        let found = open["pullRequests"]
            .as_array()
            .and_then(|list| list.first())
            .and_then(|pr| url_of(place, pr));
        if let Some(url) = found {
            return Ok((url, true));
        }
        let made = run(&make(place, branch, request))?;
        url_of(place, &made)
            .map(|url| (url, false))
            .ok_or_else(|| "Origin didn't say where the pull request is.".into())
    }
}
