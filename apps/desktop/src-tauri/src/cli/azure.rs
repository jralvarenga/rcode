//! Azure DevOps through the Azure CLI (`az`) and its azure-devops extension,
//! after T3 Code's `AzureCliLauncher` and `AzureDevOpsCli` (MIT). `az` keeps
//! its sign-in to itself (FR-AG-3): rcode only runs its commands.
//!
//! Every command names its organization with `--organization` and sets
//! `--detect false`, so `az` never reads a repository from wherever it runs.
//! Names from links and remotes are checked here before they reach a
//! command, and commands are never built through a shell. `az` reads a value
//! that starts with `@` from that file, also after a `=` (`System.Tags=@path`),
//! so free text only goes in files rcode writes itself, and `run` refuses any
//! other argument that names one.
use super::{environment, process};
use serde_json::Value;
use std::{
    collections::HashSet,
    path::Path,
    sync::{LazyLock, Mutex, atomic::AtomicBool},
    time::{Duration, Instant},
};

pub(crate) const BINARY: &str = "az";
pub(crate) const NAME: &str = "Azure DevOps";
/// The REST API version every `devops invoke` asks for.
pub(crate) const API_VERSION: &str = "7.1";
/// Endpoint security that scans the files `az` opens can make it slow to
/// start, so it gets longer than the other CLIs (T3 Code gives it two minutes).
const TIMEOUT: Duration = Duration::from_secs(90);
/// What an answer is read up to.
const MAX_ANSWER_BYTES: usize = 32 * 1024 * 1024;
/// Azure DevOps' own app id, which `az rest` asks a token for.
const DEVOPS_RESOURCE: &str = "499b84ac-1321-427f-aa17-267ca6975798";
/// The most organizations the inbox and the issues page read.
pub(crate) const MAX_ORGANIZATIONS: usize = 5;

/// A repository: its organization on dev.azure.com, its project and its name,
/// all as Azure writes them, not encoded.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct Repo {
    pub(crate) organization: String,
    pub(crate) project: String,
    pub(crate) name: String,
}

impl Repo {
    /// Reads a repository from a host and the segments of a path, as links
    /// and remotes write it, and gives back what follows its name. `None`
    /// when it isn't Azure's or a name isn't one Azure allows.
    pub(crate) fn read<'a>(
        hostname: &str,
        segments: &'a [&'a str],
    ) -> Option<(Self, &'a [&'a str])> {
        if hostname == "ssh.dev.azure.com" || hostname == "vs-ssh.visualstudio.com" {
            // `v3/{organization}/{project}/{repository}`.
            let ["v3", organization, project, name, rest @ ..] = segments else {
                return None;
            };
            let name = name.strip_suffix(".git").unwrap_or(name);
            return Some((Self::new(organization, project, name)?, rest));
        }
        let (organization, mut parts) = if hostname == "dev.azure.com" {
            let (organization, rest) = segments.split_first()?;
            (decode(organization)?, rest)
        } else {
            let organization = hostname.strip_suffix(".visualstudio.com")?;
            // `DefaultCollection` and a repeated organization only come before
            // `{project}/_git/…`.
            let parts = match segments {
                [first, _, "_git", ..]
                    if first.eq_ignore_ascii_case("DefaultCollection")
                        || first.eq_ignore_ascii_case(organization) =>
                {
                    &segments[1..]
                }
                [first, "_git", ..] if first.eq_ignore_ascii_case("DefaultCollection") => {
                    &segments[1..]
                }
                _ => segments,
            };
            (organization.to_owned(), parts)
        };
        // Shorthand links leave out a project named like its repository.
        let project = match parts {
            ["_git", name, ..] => {
                let name = *name;
                parts = &parts[1..];
                name
            }
            [project, "_git", ..] => {
                let project = *project;
                parts = &parts[2..];
                project
            }
            _ => return None,
        };
        let (name, rest) = parts.split_first()?;
        let name = name.strip_suffix(".git").unwrap_or(name);
        let repo = Self::new(&organization, project, name)?;
        Some((repo, rest))
    }

    /// From names that may still be percent-encoded.
    fn new(organization: &str, project: &str, name: &str) -> Option<Self> {
        let organization = decode(organization)?;
        let project = decode(project)?;
        let name = decode(name)?;
        (is_organization(&organization)
            && is_name(&project)
            && is_name(&name)
            && !project.starts_with('_')
            && !name.starts_with('_'))
        .then_some(Self {
            organization,
            project,
            name,
        })
    }

    /// The repository a remote's host and path name, such as `dev.azure.com`
    /// and `org/Project/_git/app`, or `ssh.dev.azure.com` and
    /// `v3/org/Project/app`.
    pub(crate) fn from_remote(hostname: &str, path: &str) -> Option<Self> {
        let segments: Vec<&str> = path.split('/').collect();
        match Self::read(hostname, &segments) {
            Some((repo, [])) => Some(repo),
            _ => None,
        }
    }

    /// Its page: `https://dev.azure.com/org/My%20Project/_git/app`.
    pub(crate) fn web_url(&self) -> String {
        format!(
            "https://dev.azure.com/{}/{}/_git/{}",
            self.organization,
            encode(&self.project),
            encode(&self.name)
        )
    }

    /// `org/Project/app`, as the person reads it.
    pub(crate) fn full_name(&self) -> String {
        format!("{}/{}/{}", self.organization, self.project, self.name)
    }

    /// Whether `other` is the same repository: Azure doesn't tell upper from
    /// lower case in names.
    pub(crate) fn is(&self, other: &Self) -> bool {
        self.organization.eq_ignore_ascii_case(&other.organization)
            && self.project.to_lowercase() == other.project.to_lowercase()
            && self.name.to_lowercase() == other.name.to_lowercase()
    }
}

/// Whether a hostname is one of Azure DevOps Services': dev.azure.com, its SSH
/// host, or an older `<organization>.visualstudio.com`.
pub(crate) fn is_azure_hostname(hostname: &str) -> bool {
    hostname == "dev.azure.com"
        || hostname == "ssh.dev.azure.com"
        || hostname.ends_with(".visualstudio.com")
}

pub(crate) fn organization_url(organization: &str) -> String {
    format!("https://dev.azure.com/{organization}")
}

/// An organization's name: letters, digits and dashes, as dev.azure.com
/// allows, and never one that reads as an option.
pub(crate) fn is_organization(text: &str) -> bool {
    (1..=50).contains(&text.len())
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        && !text.starts_with('-')
        && !text.ends_with('-')
}

/// A project's or repository's name, decoded: Azure's own rules (no control
/// characters, none of `\ / : * ? " < > | # { } + = [ ] ; , $`, no leading
/// `_` or `.`, no trailing `.`), and never one that starts with `@` (a file
/// to `az`), `-` (an option) or a space. Neither a project nor a repository starts with `_`, which `Repo` checks.
pub(crate) fn is_name(text: &str) -> bool {
    const REFUSED: &str = "\\/:*?\"<>|#{}+=[];,$";
    let count = text.chars().count();
    (1..=64).contains(&count)
        && !text.starts_with(['.', '-', ' ', '@'])
        && !text.ends_with(['.', ' '])
        && text
            .chars()
            .all(|c| !c.is_control() && !REFUSED.contains(c))
}

/// One percent-decoded segment, when it's valid UTF-8.
pub(crate) fn decode(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' {
            let hex = segment.get(index + 1..index + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Percent-encodes a name for a link: everything but `A-Z a-z 0-9 - . _ ~`.
/// The page's `readPullRequestUrl` encodes the same way.
pub(crate) fn encode(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// An id Azure gives: a GUID, the only form rcode puts in a route.
pub(crate) fn is_guid(text: &str) -> bool {
    text.len() == 36
        && text.char_indices().all(|(index, c)| {
            if [8, 13, 18, 23].contains(&index) {
                c == '-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}

/// A branch as Azure names it, without `refs/heads/`.
pub(crate) fn branch(reference: &str) -> String {
    reference
        .strip_prefix("refs/heads/")
        .unwrap_or(reference)
        .to_owned()
}

/// One call to the REST API through `az devops invoke`, which signs it with
/// the extension's sign-in.
#[derive(Debug, PartialEq)]
pub(crate) struct Invoke {
    pub(crate) area: &'static str,
    pub(crate) resource: &'static str,
    /// Only GUIDs and numbers: `az devops invoke` puts them in the address as
    /// they are.
    pub(crate) route: Vec<(&'static str, String)>,
    /// Also as they are, so only values rcode makes itself.
    pub(crate) query: Vec<(&'static str, String)>,
    pub(crate) method: &'static str,
    pub(crate) body: Option<Value>,
    /// The API's version, `7.1` unless the resource is only in a preview.
    pub(crate) version: &'static str,
}

impl Invoke {
    pub(crate) fn git(resource: &'static str) -> Self {
        Self::new("git", resource)
    }

    pub(crate) fn new(area: &'static str, resource: &'static str) -> Self {
        Self {
            area,
            resource,
            route: Vec::new(),
            query: Vec::new(),
            method: "GET",
            body: None,
            version: API_VERSION,
        }
    }

    /// A resource Azure only has in a preview, like work items' comments.
    pub(crate) fn version(mut self, version: &'static str) -> Self {
        self.version = version;
        self
    }

    pub(crate) fn route(mut self, key: &'static str, value: impl Into<String>) -> Self {
        self.route.push((key, value.into()));
        self
    }

    pub(crate) fn query(mut self, key: &'static str, value: impl Into<String>) -> Self {
        self.query.push((key, value.into()));
        self
    }

    pub(crate) fn send(mut self, method: &'static str, body: Option<Value>) -> Self {
        self.method = method;
        self.body = body;
        self
    }

    /// Whether every value it puts in the address is one rcode made: a route
    /// part of GUIDs, numbers and the slashes between them, and a query of
    /// plain words.
    fn is_safe(&self) -> bool {
        let route = |value: &str| {
            !value.is_empty()
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-/".contains(&byte))
        };
        let query = |value: &str| {
            !value.is_empty()
                && !value.starts_with(['-', '@'])
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"-._%/".contains(&byte))
        };
        self.route.iter().all(|(_, value)| route(value))
            && self.query.iter().all(|(_, value)| query(value))
    }

    /// `az`'s arguments. `in_file` holds the body.
    pub(crate) fn args(&self, organization: &str, in_file: Option<&Path>) -> Vec<String> {
        let mut args: Vec<String> = [
            "devops",
            "invoke",
            "--detect",
            "false",
            "--area",
            self.area,
            "--resource",
            self.resource,
            "--api-version",
            self.version,
            "--http-method",
            self.method,
        ]
        .map(str::to_owned)
        .into();
        args.push(format!("--organization={}", organization_url(organization)));
        if !self.route.is_empty() {
            args.push("--route-parameters".into());
            args.extend(
                self.route
                    .iter()
                    .map(|(key, value)| format!("{key}={value}")),
            );
        }
        if !self.query.is_empty() {
            args.push("--query-parameters".into());
            args.extend(
                self.query
                    .iter()
                    .map(|(key, value)| format!("{key}={value}")),
            );
        }
        if let Some(path) = in_file {
            args.push(format!("--in-file={}", path.display()));
        }
        args
    }
}

/// How the folders `scratch` makes start.
const SCRATCH: &str = "rcode-azure-";

/// Whether `az` would read a file of the person's for this argument: it splits
/// one at its first `=` and opens what follows an `@`. Only rcode's own files
/// may be read.
pub(crate) fn reads_a_file(arg: &str) -> bool {
    let value = arg.split_once('=').map_or(arg, |(_, value)| value);
    let Some(path) = value.strip_prefix('@').filter(|path| !path.is_empty()) else {
        return false;
    };
    let own = std::env::temp_dir().join(SCRATCH);
    path.contains("..") || !path.starts_with(&*own.to_string_lossy())
}

/// Runs `az` from the home folder, never from a repository, and asks for JSON.
fn run(args: &[String]) -> Result<process::Capture, String> {
    if args.iter().any(|arg| reads_a_file(arg)) {
        return Err(format!("rcode won't send that to {NAME}."));
    }
    let env = environment::get(false);
    let path = env
        .resolve(BINARY)
        .ok_or("The Azure CLI (az) isn't installed. Install it in Settings → Accounts.")?;
    let mut command = env.command(&path);
    command
        .args(args)
        .args(["--only-show-errors", "--output", "json"])
        // Never installs an extension by itself, never asks, never colors.
        .env("AZURE_EXTENSION_USE_DYNAMIC_INSTALL", "no")
        .env("AZURE_CORE_NO_COLOR", "true")
        .env("AZURE_CORE_ONLY_SHOW_ERRORS", "true")
        .env("AZURE_CORE_SURVEY_MESSAGE", "false")
        .env("NO_COLOR", "1");
    if let Some(home) = std::env::var_os("HOME") {
        command.current_dir(home);
    }
    process::run_with_stdout_limit(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        MAX_ANSWER_BYTES,
        |_, _, stdin| {
            stdin.take();
            false
        },
    )
    .ok_or_else(|| "The Azure CLI couldn't start.".to_owned())
}

/// Reads something, and says why it couldn't.
pub(crate) fn read(args: &[String]) -> Result<Value, String> {
    let result = run(args)?;
    if !result.success() {
        return Err(failure(result.status.is_none(), &result.combined()));
    }
    let text = result.text();
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|_| format!("{NAME} couldn't be read."))
}

/// Makes one change, and says in Azure's words why it wasn't made.
pub(crate) fn write(args: &[String]) -> Result<Value, String> {
    let result = run(args)?;
    if !result.success() {
        return Err(write_failure(result.status.is_none(), &result.combined()));
    }
    Ok(serde_json::from_str(&result.text()).unwrap_or(Value::Null))
}

/// A REST call through `devops invoke`. A body goes in a file only the user
/// can read, removed once `az` answered.
pub(crate) fn invoke(organization: &str, request: &Invoke) -> Result<Value, String> {
    if !request.is_safe() || !is_organization(organization) {
        return Err(format!("rcode won't send that to {NAME}."));
    }
    let writes = request.method != "GET";
    let Some(body) = &request.body else {
        let args = request.args(organization, None);
        return if writes { write(&args) } else { read(&args) };
    };
    let folder = scratch()?;
    let file = folder.path().join("body.json");
    std::fs::write(&file, body.to_string())
        .map_err(|_| format!("rcode couldn't write to {NAME}."))?;
    let args = request.args(organization, Some(&file));
    if writes { write(&args) } else { read(&args) }
}

/// A folder of rcode's own for a call's files, readable only by the user.
pub(crate) fn scratch() -> Result<tempfile::TempDir, String> {
    tempfile::Builder::new()
        .prefix(SCRATCH)
        .tempdir()
        .map_err(|_| "rcode couldn't make a folder for the Azure CLI.".to_owned())
}

/// Runs a call that writes its answer to `out_file`, which must not exist.
pub(crate) fn invoke_to_file(
    organization: &str,
    request: &Invoke,
    accept: &str,
    out_file: &Path,
) -> Result<(), String> {
    if !request.is_safe() || !is_organization(organization) {
        return Err(format!("rcode won't send that to {NAME}."));
    }
    let folder = scratch()?;
    let in_file = request.body.as_ref().map(|body| {
        let file = folder.path().join("body.json");
        std::fs::write(&file, body.to_string()).map(|()| file)
    });
    let in_file = in_file
        .transpose()
        .map_err(|_| format!("rcode couldn't write to {NAME}."))?;
    let mut args = request.args(organization, in_file.as_deref());
    args.push(format!("--accept-media-type={accept}"));
    args.push(format!("--out-file={}", out_file.display()));
    read(&args).map(|_| ())
}

/// Says why a read failed, and only sends a missing sign-in to Settings.
pub(crate) fn failure(timed_out: bool, output: &str) -> String {
    if timed_out {
        return format!("{NAME} took too long to answer.");
    }
    let lower = output.to_lowercase();
    if is_signed_out(&lower) {
        format!("Sign in to {NAME} in Settings → Accounts.")
    } else if lacks_extension(&lower) {
        "Add the Azure CLI's azure-devops extension in Settings → Accounts.".to_owned()
    } else if [
        "tf401180",
        "tf401019",
        "tf200016",
        "tf401232",
        "does not exist",
        "not found",
        " 404",
    ]
    .iter()
    .any(|sign| lower.contains(sign))
    {
        format!("{NAME} doesn't know that, or this account can't see it.")
    } else if lower.contains("tf400733")
        || lower.contains(" 429")
        || lower.contains("too many requests")
    {
        format!("{NAME} asked rcode to slow down. Try again in a minute.")
    } else {
        format!("Couldn't read {NAME}. Try again in a moment.")
    }
}

/// Why a change wasn't made, in Azure's words when it gives them.
pub(crate) fn write_failure(timed_out: bool, output: &str) -> String {
    if timed_out {
        return format!("{NAME} took too long to answer. The change may have been made.");
    }
    let lower = output.to_lowercase();
    if is_signed_out(&lower) || lacks_extension(&lower) {
        return failure(false, output);
    }
    match reason(output) {
        Some(reason) => format!(
            "{NAME} didn't accept that: {}.",
            reason.trim_end_matches('.')
        ),
        None => format!("Couldn't change it on {NAME}. Try again in a moment."),
    }
}

fn is_signed_out(lower: &str) -> bool {
    [
        "az login",
        "az devops login",
        "please run 'az login'",
        "aadsts",
        "tf400813",
        "not authorized",
        "unauthorized",
        "requires user authentication",
    ]
    .iter()
    .any(|sign| lower.contains(sign))
}

fn lacks_extension(lower: &str) -> bool {
    lower.contains("'devops' is misspelled")
        || lower.contains("'repos' is misspelled")
        || lower.contains("'boards' is misspelled")
        || lower.contains("extension azure-devops")
        || lower.contains("requires the extension")
}

/// The message `az` prints after `ERROR:`, short, and only when it looks like
/// words rather than something secret. Azure's own codes (`TF401192: `) go.
fn reason(output: &str) -> Option<String> {
    let line = output
        .lines()
        .find_map(|line| line.trim().strip_prefix("ERROR:"))?
        .trim();
    let line = match line.split_once(": ") {
        Some((code, rest))
            if code.starts_with("TF") && code[2..].bytes().all(|b| b.is_ascii_digit()) =>
        {
            rest
        }
        _ => line,
    };
    let found = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if found.is_empty() || crate::pull_request_view::SENSITIVE_TEXT.is_match(&found) {
        return None;
    }
    Some(match found.char_indices().nth(200) {
        Some((end, _)) => format!("{}…", &found[..end]),
        None => found,
    })
}

/// The account `az` is signed in to, as `az account show` names it: an email
/// for a person. `None` when nobody is.
pub(crate) fn me() -> Option<String> {
    static KEPT: LazyLock<Mutex<Option<(Instant, String)>>> = LazyLock::new(Mutex::default);
    if let Some((at, name)) = KEPT.lock().ok().and_then(|kept| kept.clone())
        && at.elapsed() < Duration::from_secs(60)
    {
        return Some(name);
    }
    let name = read(&["account".into(), "show".into()])
        .ok()
        .and_then(|account| account_name(&account))?;
    if let Ok(mut kept) = KEPT.lock() {
        *kept = Some((Instant::now(), name.clone()));
    }
    Some(name)
}

/// The signed-in person's name in `az account show`'s answer.
pub(crate) fn account_name(account: &Value) -> Option<String> {
    account["user"]["name"]
        .as_str()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(str::to_owned)
}

/// The organizations the account belongs to, asked at most every five
/// minutes: Azure's own list of them, then the default organization of
/// `az devops configure`. `az` has no command that lists them, so the first
/// goes through `az rest` with Azure DevOps' app id.
pub(crate) fn organizations() -> Vec<String> {
    type Kept = Option<(Instant, Vec<String>)>;
    static KEPT: LazyLock<Mutex<Kept>> = LazyLock::new(Mutex::default);
    if let Some((at, found)) = KEPT.lock().ok().and_then(|kept| kept.clone())
        && at.elapsed() < Duration::from_secs(300)
    {
        return found;
    }
    let mut found = member_organizations().unwrap_or_default();
    if let Some(default) = default_organization() {
        found.insert(0, default);
    }
    let mut seen = HashSet::new();
    found.retain(|name| seen.insert(name.to_lowercase()));
    if !found.is_empty()
        && let Ok(mut kept) = KEPT.lock()
    {
        *kept = Some((Instant::now(), found.clone()));
    }
    found
}

fn member_organizations() -> Option<Vec<String>> {
    let rest = |url: String| {
        read(&[
            "rest".into(),
            "--method".into(),
            "get".into(),
            format!("--resource={DEVOPS_RESOURCE}"),
            format!("--url={url}"),
        ])
    };
    let profile = rest(format!(
        "https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version={API_VERSION}"
    ))
    .ok()?;
    let id = profile["id"].as_str().filter(|id| is_guid(id))?;
    let accounts = rest(format!(
        "https://app.vssps.visualstudio.com/_apis/accounts?memberId={id}&api-version={API_VERSION}"
    ))
    .ok()?;
    Some(parse_accounts(&accounts))
}

/// The organizations' names in Azure's list of accounts.
pub(crate) fn parse_accounts(accounts: &Value) -> Vec<String> {
    accounts["value"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|account| account["accountName"].as_str())
        .filter(|name| is_organization(name))
        .map(str::to_owned)
        .collect()
}

/// The organization `az devops configure --defaults organization=…` set.
fn default_organization() -> Option<String> {
    let result = run(&["devops".into(), "configure".into(), "--list".into()]).ok()?;
    result
        .success()
        .then(|| parse_defaults(&result.text()))
        .flatten()
}

/// Reads `organization = https://dev.azure.com/acme` out of
/// `az devops configure --list`.
pub(crate) fn parse_defaults(text: &str) -> Option<String> {
    let value = text.lines().find_map(|line| {
        let (key, value) = line.split_once('=')?;
        (key.trim() == "organization").then(|| value.trim())
    })?;
    let value = value.trim_end_matches('/');
    let name = match value.strip_prefix("https://dev.azure.com/") {
        Some(name) => decode(name)?,
        None => value
            .strip_prefix("https://")?
            .strip_suffix(".visualstudio.com")?
            .to_owned(),
    };
    is_organization(&name).then_some(name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn repo(organization: &str, project: &str, name: &str) -> Repo {
        Repo {
            organization: organization.into(),
            project: project.into(),
            name: name.into(),
        }
    }

    #[test]
    fn only_passes_files_of_its_own() {
        let folder = scratch().unwrap();
        let own = format!("@{}", folder.path().join("title.txt").display());
        assert!(!reads_a_file(&own));
        assert!(!reads_a_file(&format!("--title={own}")));
        for plain in [
            "--assigned-to=ana@acme.dev",
            "System.Tags=a; @b",
            "--id",
            "@",
        ] {
            assert!(!reads_a_file(plain), "{plain}");
        }
        for file in [
            "@/etc/passwd",
            "--title=@~/.ssh/id_rsa",
            "System.Tags=@/etc/passwd",
            "--description=@-",
            &format!("{own}/../../../etc/passwd"),
        ] {
            assert!(reads_a_file(file), "{file}");
        }
        assert!(run(&["System.Tags=@/etc/passwd".into()]).is_err());
    }

    #[test]
    fn reads_every_kind_of_remote() {
        let read = |hostname, path| Repo::from_remote(hostname, path);
        assert_eq!(
            read("dev.azure.com", "acme/Web%20Apps/_git/front%20end"),
            Some(repo("acme", "Web Apps", "front end"))
        );
        assert_eq!(
            read("ssh.dev.azure.com", "v3/acme/Web%20Apps/front%20end"),
            Some(repo("acme", "Web Apps", "front end"))
        );
        assert_eq!(
            read("vs-ssh.visualstudio.com", "v3/acme/Core/api.git"),
            Some(repo("acme", "Core", "api"))
        );
        assert_eq!(
            read("acme.visualstudio.com", "DefaultCollection/Core/_git/api"),
            Some(repo("acme", "Core", "api"))
        );
        assert_eq!(
            read("acme.visualstudio.com", "Core/_git/api"),
            Some(repo("acme", "Core", "api"))
        );
        // A path copied from dev.azure.com repeats the organization.
        assert_eq!(
            read("acme.visualstudio.com", "acme/Core/_git/api"),
            Some(repo("acme", "Core", "api"))
        );
        // A project named like its repository can be left out.
        assert_eq!(
            read("dev.azure.com", "acme/_git/api"),
            Some(repo("acme", "api", "api"))
        );
        for (hostname, path) in [
            ("dev.azure.com", "acme/Core/api"),
            ("dev.azure.com", "acme/Core/_git/api/extra"),
            ("dev.azure.com", "acme/Core/_git/@etc%2Fpasswd"),
            ("dev.azure.com", "acme/Core/_git/-rf"),
            ("dev.azure.com", "acme/Core/_git/a%2Fb"),
            ("dev.azure.com", "acme/Core/_git/%ZZ"),
            ("dev.azure.com", "acme/Core/_git/_full"),
            ("dev.azure.com", "ac_me/Core/_git/api"),
            ("dev.azure.com", "acme/../_git/api"),
            ("ssh.dev.azure.com", "v2/acme/Core/api"),
            ("github.com", "acme/Core/_git/api"),
            ("dev.azure.com", "acme/Co%0Are/_git/api"),
        ] {
            assert_eq!(read(hostname, path), None, "{hostname} {path}");
        }
    }

    #[test]
    fn encodes_names_for_links() {
        let repo = repo("acme", "Web Apps", "front(end)");
        assert_eq!(
            repo.web_url(),
            "https://dev.azure.com/acme/Web%20Apps/_git/front%28end%29"
        );
        assert_eq!(decode("Web%20Apps").as_deref(), Some("Web Apps"));
        assert_eq!(decode("%C3%A9t%C3%A9").as_deref(), Some("été"));
        assert_eq!(decode("%FF"), None);
        assert_eq!(repo.full_name(), "acme/Web Apps/front(end)");
        assert!(repo.is(&Repo {
            organization: "ACME".into(),
            project: "web apps".into(),
            name: "FRONT(END)".into(),
        }));
    }

    #[test]
    fn checks_names() {
        assert!(is_name("Web Apps"));
        assert!(is_name("été-2.0"));
        assert!(is_name("R&D 100%"));
        for bad in [
            "", ".", "..", "-x", "@x", " x", "x ", "a/b", "a\\b", "a\nb", "a#b", "a:b",
        ] {
            assert!(!is_name(bad), "{bad:?}");
        }
        assert!(is_organization("acme-corp"));
        for bad in ["", "-acme", "acme-", "ac.me", "ac me", &"a".repeat(51)] {
            assert!(!is_organization(bad), "{bad:?}");
        }
        assert!(is_guid("0f8fad5b-d9cb-469f-a165-70867728950e"));
        assert!(!is_guid("0f8fad5b-d9cb-469f-a165-70867728950"));
        assert!(!is_guid("0f8fad5b/d9cb-469f-a165-70867728950e"));
    }

    #[test]
    fn builds_invoke_arguments_without_a_shell() {
        let request = Invoke::git("pullRequestThreads")
            .route("project", "0f8fad5b-d9cb-469f-a165-70867728950e")
            .route("pullRequestId", "12")
            .query("$top", "100");
        assert!(request.is_safe());
        assert_eq!(
            request.args("acme", None),
            [
                "devops",
                "invoke",
                "--detect",
                "false",
                "--area",
                "git",
                "--resource",
                "pullRequestThreads",
                "--api-version",
                "7.1",
                "--http-method",
                "GET",
                "--organization=https://dev.azure.com/acme",
                "--route-parameters",
                "project=0f8fad5b-d9cb-469f-a165-70867728950e",
                "pullRequestId=12",
                "--query-parameters",
                "$top=100",
            ]
        );
        // A name from a link never goes in an address.
        assert!(!Invoke::git("x").route("project", "My Project").is_safe());
        assert!(!Invoke::git("x").route("project", "a&b=c").is_safe());
        assert!(!Invoke::git("x").query("path", "@/etc/passwd").is_safe());
        assert!(invoke("acme", &Invoke::git("x").route("project", "a b")).is_err());
        assert!(invoke("-acme", &Invoke::git("x")).is_err());
    }

    #[test]
    fn says_why_a_call_failed() {
        assert_eq!(
            failure(false, "ERROR: Please run 'az login' to setup account."),
            "Sign in to Azure DevOps in Settings → Accounts."
        );
        assert_eq!(
            failure(
                false,
                "ERROR: TF401180: The requested pull request was not found."
            ),
            "Azure DevOps doesn't know that, or this account can't see it."
        );
        assert!(
            failure(
                false,
                "ERROR: 'repos' is misspelled or not recognized by the system."
            )
            .contains("extension")
        );
        assert!(failure(false, "TF400733: rate limited").contains("slow down"));
        assert!(failure(true, "").contains("too long"));
        assert_eq!(
            write_failure(
                false,
                "ERROR: TF401192: The pull request cannot be completed because the source branch changed."
            ),
            "Azure DevOps didn't accept that: The pull request cannot be completed because the source branch changed."
        );
        // A token in the answer never reaches the person.
        assert_eq!(
            write_failure(false, "ERROR: bad token eyJhbGciOiJIUzI1NiJ9.abc"),
            "Couldn't change it on Azure DevOps. Try again in a moment."
        );
        assert!(write_failure(true, "").contains("may have been made"));
    }

    #[test]
    fn reads_organizations() {
        let accounts = json!({ "count": 3, "value": [
            { "accountId": "x", "accountName": "acme", "accountUri": "https://acme.vssps.visualstudio.com/" },
            { "accountName": "-evil" },
            { "accountName": "fabrikam" },
        ] });
        assert_eq!(parse_accounts(&accounts), ["acme", "fabrikam"]);
        assert_eq!(
            parse_defaults(
                "[defaults]\norganization = https://dev.azure.com/acme/\nproject = Web\n"
            )
            .as_deref(),
            Some("acme")
        );
        assert_eq!(
            parse_defaults("[defaults]\norganization = https://acme.visualstudio.com\n").as_deref(),
            Some("acme")
        );
        assert_eq!(parse_defaults("[defaults]\nproject = Web\n"), None);
        assert_eq!(
            parse_defaults("organization = https://evil.example.com/acme"),
            None
        );
        assert_eq!(
            account_name(&json!({ "user": { "name": "me@acme.com", "type": "user" } })).as_deref(),
            Some("me@acme.com")
        );
        assert_eq!(account_name(&json!({ "user": null })), None);
    }
}
