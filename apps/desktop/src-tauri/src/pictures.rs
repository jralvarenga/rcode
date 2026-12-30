//! The pictures in what people write on issues and pull requests: reading
//! them to show, and sending new ones where their text goes.
//!
//! A picture's address comes from the page, so only its own host is asked,
//! with that host's CLI or key, and never with a credential anywhere else.
//! Pictures of other sites are only read on GitHub, through its own proxy,
//! so those sites never learn who is reading.
use crate::app::{AppHandle, Response, Upload};
use crate::pull_request_view::{Cli, Host, MAX_ANSWER_BYTES, encode, signed_in};
use crate::{accounts::HostId, agents::sessions::percent_decode, git_actions, issues};
use regex::Regex;
use reqwest::{Url, blocking::Client, header::HeaderMap, redirect::Policy};
use serde_json::Value;
use std::{
    io::{Read, Write},
    sync::LazyLock,
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(30);
/// Longest a picture takes to be sent, over a slow connection too.
const SEND_TIMEOUT: Duration = Duration::from_secs(120);
/// The largest picture shown. GIFs people record are the largest ones.
pub(crate) const MAX_SHOWN: u64 = 25 * 1024 * 1024;
/// What GitHub takes, and the least of all the hosts.
const MAX_SENT: usize = 10 * 1024 * 1024;

const GH: Cli = Cli {
    binary: "gh",
    host: Host::Github,
};
const GLAB: Cli = Cli {
    binary: "glab",
    host: Host::Gitlab,
};

/// Reads a picture shown on the page of an issue or a pull request.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn read_picture(app: AppHandle, page: String, src: String) -> Result<Response, String> {
    run_blocking(move || {
        let site = Site::parse(&page).ok_or(NOT_SHOWN)?;
        let src = Url::parse(&src).map_err(|_| NOT_SHOWN)?;
        let bytes = read(&app, &site, src)?;
        Kind::of(&bytes).ok_or(NOT_SHOWN)?;
        Ok(Response::new(bytes))
    })
    .await
}

/// Sends a picture to where its text goes, and answers the address to write
/// there. The body is the picture, and the headers say its name and where:
/// `page` is the link of an issue, a pull request or a repository, and
/// `folder` a checkout, for a pull request that isn't open yet.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn send_picture(app: AppHandle, file: Upload<'_>) -> Result<String, String> {
    let header = |name: &str| percent_decode(file.headers.get(name)?);
    let name = header("file-name").unwrap_or_default();
    let (page, folder) = (header("page"), header("folder"));
    let bytes = file
        .bytes
        .as_ref()
        .ok_or("The picture couldn't be read.")?
        .to_vec();
    run_blocking(move || {
        let picture = Picture::new(&name, bytes)?;
        let page = match (page, folder) {
            (Some(page), _) => page,
            (None, Some(folder)) => git_actions::repository_page(&folder)?,
            _ => return Err("That picture has nowhere to go.".into()),
        };
        match Site::parse(&page) {
            Some(Site::Github { repository }) => send_to_github(&repository, &picture),
            Some(Site::Gitlab { host, project }) => send_to_gitlab(&host, &project, &picture),
            Some(Site::Linear) => issues::send_linear_picture(&app, &picture),
            _ => Err("rcode can't send pictures there.".into()),
        }
    })
    .await
}

const NOT_SHOWN: &str = "That picture can't be shown here.";
const TOO_LARGE: &str = "The picture is too large to show here.";

async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The picture couldn't be read.".to_owned())?
}

/// Where a page is, among the hosts whose pictures rcode handles.
#[derive(Debug, PartialEq)]
enum Site {
    Github { repository: String },
    Gitlab { host: String, project: String },
    Linear,
    Clickup,
}

impl Site {
    fn parse(page: &str) -> Option<Self> {
        let page = Url::parse(page).ok().filter(is_plain)?;
        let host = page.host_str()?.to_owned();
        let parts: Vec<&str> = page
            .path_segments()?
            .filter(|part| !part.is_empty())
            .collect();
        match host.as_str() {
            "github.com" | "www.github.com" => {
                let repository = parts.get(..2)?.join("/");
                issues::is_path(&repository).then_some(Self::Github { repository })
            }
            "linear.app" => Some(Self::Linear),
            "app.clickup.com" => Some(Self::Clickup),
            _ => {
                let end = parts.iter().position(|part| *part == "-");
                let project = parts[..end.unwrap_or(parts.len())].join("/");
                let is_known = signed_in(HostId::Gitlab)
                    .iter()
                    .any(|(name, _)| *name == host);
                (is_known && issues::is_path(&project)).then_some(Self::Gitlab { host, project })
            }
        }
    }
}

/// An https address without a password or a port.
fn is_plain(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
}

fn read(app: &AppHandle, site: &Site, mut src: Url) -> Result<Vec<u8>, String> {
    src.set_fragment(None);
    if !is_plain(&src) {
        return Err(NOT_SHOWN.into());
    }
    let host = src.host_str().unwrap_or_default();
    match site {
        Site::Github { repository } => match repository_file(&src) {
            Some(file) => read_github_file(&file),
            None => fetch(&resolve_on_github(repository, &src)?),
        },
        Site::Gitlab {
            host: gitlab,
            project,
        } if host == gitlab => {
            let path = gitlab_upload(src.path(), project).ok_or(NOT_SHOWN)?;
            read_through(
                GLAB,
                &["api", "--hostname", gitlab, &path].map(str::to_owned),
            )
        }
        Site::Linear if host == "uploads.linear.app" => {
            issues::read_linear_picture(app, src.path())
        }
        Site::Clickup if host.ends_with(".clickup-attachments.com") => fetch(&src),
        _ => Err(NOT_SHOWN.into()),
    }
}

/// A file of a repository, as `owner/name`, its path and its ref.
#[derive(Debug, PartialEq)]
struct RepositoryFile {
    repository: String,
    path: String,
    reference: String,
}

/// Reads the links people paste to a picture in a repository. These need the
/// account when it's private, and GitHub's proxy has none.
fn repository_file(src: &Url) -> Option<RepositoryFile> {
    let mut parts: Vec<String> = src
        .path_segments()?
        .map(percent_decode)
        .collect::<Option<_>>()?;
    match src.host_str()? {
        "github.com" if matches!(parts.get(2)?.as_str(), "blob" | "raw") => {
            parts.remove(2);
        }
        "raw.githubusercontent.com" => {}
        _ => return None,
    }
    let is_full = parts.get(2)? == "refs" && matches!(parts.get(3)?.as_str(), "heads" | "tags");
    let from = if is_full { 5 } else { 3 };
    let repository = parts.get(..2)?.join("/");
    let reference = parts.get(2..from)?.join("/");
    let path = parts.get(from..)?;
    let is_inside = !path.is_empty()
        && path
            .iter()
            .all(|part| !matches!(part.as_str(), "" | "." | "..") && !part.contains('/'));
    (is_inside && issues::is_path(&repository)).then(|| RepositoryFile {
        repository,
        path: path
            .iter()
            .map(|part| encode(part))
            .collect::<Vec<_>>()
            .join("/"),
        reference,
    })
}

fn read_github_file(file: &RepositoryFile) -> Result<Vec<u8>, String> {
    let RepositoryFile {
        repository,
        path,
        reference,
    } = file;
    read_through(
        GH,
        &[
            "api".into(),
            format!(
                "repos/{repository}/contents/{path}?ref={}",
                encode(reference)
            ),
            "-H".into(),
            "Accept: application/vnd.github.raw".into(),
        ],
    )
}

/// Reads a file through a host's CLI, whose answers are cut past a size.
fn read_through(cli: Cli, args: &[String]) -> Result<Vec<u8>, String> {
    let bytes = cli.read_bytes(args)?;
    if bytes.len() >= MAX_ANSWER_BYTES {
        return Err(TOO_LARGE.into());
    }
    Ok(bytes)
}

/// Has GitHub say where it serves a picture from: a signed address that lasts
/// minutes for one sent to it, and its proxy for one of another site.
fn resolve_on_github(repository: &str, src: &Url) -> Result<Url, String> {
    if is_github_media(src) {
        return Ok(src.clone());
    }
    let html = GH.read(&[
        "api".into(),
        "markdown".into(),
        "-f".into(),
        "mode=gfm".into(),
        "-f".into(),
        format!("context={repository}"),
        "-f".into(),
        format!("text=![](<{src}>)"),
    ])?;
    first_picture(&html).ok_or_else(|| NOT_SHOWN.into())
}

fn first_picture(html: &str) -> Option<Url> {
    static SRC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"<img\s(?:[^>]*?\s)?src="([^"]+)""#).expect("valid picture pattern")
    });
    let src = SRC.captures(html)?[1].replace("&amp;", "&");
    Url::parse(&src).ok().filter(is_github_media)
}

/// What GitHub serves pictures from, which needs no account.
fn is_github_media(url: &Url) -> bool {
    is_plain(url)
        && url
            .host_str()
            .is_some_and(|host| host.ends_with(".githubusercontent.com"))
}

/// The API's path for a file sent to a GitLab project, whose address says the
/// project by its path or its number.
fn gitlab_upload(path: &str, project: &str) -> Option<String> {
    let parts: Vec<&str> = path.split('/').skip(1).collect();
    let (id, rest) = match parts.as_slice() {
        ["-", "project", id, rest @ ..] if id.bytes().all(|byte| byte.is_ascii_digit()) => {
            ((*id).to_owned(), rest)
        }
        _ => {
            let rest = parts.get(project.split('/').count()..)?;
            let is_same = path
                .get(1..=project.len())
                .is_some_and(|start| start.eq_ignore_ascii_case(project));
            (is_same.then(|| encode(project))?, rest)
        }
    };
    let ["uploads", secret, name] = rest else {
        return None;
    };
    let is_secret = secret.len() >= 16 && secret.bytes().all(|byte| byte.is_ascii_hexdigit());
    let name = percent_decode(name).filter(|name| !name.is_empty())?;
    (!id.is_empty() && is_secret)
        .then(|| format!("projects/{id}/uploads/{secret}/{}", encode(&name)))
}

/// A client that has no credential to send, and goes nowhere else.
fn client(timeout: Duration) -> Result<Client, String> {
    Client::builder()
        .user_agent("rcode")
        .timeout(timeout)
        .redirect(Policy::none())
        .https_only(true)
        .build()
        .map_err(|_| "The picture couldn't be read.".into())
}

/// Reads a picture anyone with its address can read.
fn fetch(url: &Url) -> Result<Vec<u8>, String> {
    // reqwest's errors hold the address, which can be a signed one.
    let failed = |_| "The picture couldn't be read.".to_owned();
    let response = client(TIMEOUT)?
        .get(url.clone())
        .header("Accept", "image/*")
        .send()
        .map_err(failed)?;
    if !response.status().is_success() {
        return Err("The picture isn't there anymore.".into());
    }
    read_whole(response)
}

/// Reads an answer up to the largest picture shown.
pub(crate) fn read_whole(response: impl Read) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    response
        .take(MAX_SHOWN + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "The picture couldn't be read.".to_owned())?;
    if bytes.len() as u64 > MAX_SHOWN {
        return Err(TOO_LARGE.into());
    }
    Ok(bytes)
}

/// Puts a picture where a tracker said, which already carries the permission.
pub(crate) fn put(url: &str, headers: HeaderMap, bytes: &[u8]) -> Result<(), String> {
    let failed = || "The picture couldn't be sent. Try again in a moment.".to_owned();
    let response = client(SEND_TIMEOUT)?
        .put(url)
        .headers(headers)
        .body(bytes.to_vec())
        .send()
        .map_err(|_| failed())?;
    response
        .status()
        .is_success()
        .then_some(())
        .ok_or_else(failed)
}

/// A kind of picture, by what its bytes say and never by its name.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    Png,
    Jpeg,
    Gif,
    Webp,
    Avif,
    Svg,
}

impl Kind {
    fn of(bytes: &[u8]) -> Option<Self> {
        let at =
            |from: usize, mark: &[u8]| bytes.get(from..).is_some_and(|rest| rest.starts_with(mark));
        if at(0, b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if at(0, b"\xff\xd8\xff") {
            Some(Self::Jpeg)
        } else if at(0, b"GIF87a") || at(0, b"GIF89a") {
            Some(Self::Gif)
        } else if at(0, b"RIFF") && at(8, b"WEBP") {
            Some(Self::Webp)
        } else if at(4, b"ftypavif") || at(4, b"ftypavis") {
            Some(Self::Avif)
        } else {
            let start = String::from_utf8_lossy(&bytes[..bytes.len().min(4096)]);
            let start = start.trim_start_matches('\u{feff}').trim_start();
            let is_svg = start.starts_with("<svg")
                || (["<?xml", "<!--", "<!DOCTYPE svg"]
                    .iter()
                    .any(|mark| start.starts_with(mark))
                    && start.contains("<svg"));
            is_svg.then_some(Self::Svg)
        }
    }

    /// Its content type and the endings its name can have, for the ones every
    /// host takes.
    fn sent_as(self) -> Option<(&'static str, &'static [&'static str])> {
        Some(match self {
            Self::Png => ("image/png", &["png"]),
            Self::Jpeg => ("image/jpeg", &["jpg", "jpeg"]),
            Self::Gif => ("image/gif", &["gif"]),
            Self::Webp => ("image/webp", &["webp"]),
            Self::Svg => ("image/svg+xml", &["svg"]),
            Self::Avif => return None,
        })
    }
}

/// A picture to send, named so that no host refuses it.
#[derive(Debug)]
pub(crate) struct Picture {
    pub(crate) name: String,
    pub(crate) content_type: &'static str,
    pub(crate) bytes: Vec<u8>,
}

impl Picture {
    fn new(name: &str, bytes: Vec<u8>) -> Result<Self, String> {
        let (content_type, endings) = Kind::of(&bytes)
            .and_then(Kind::sent_as)
            .ok_or("Only PNG, JPEG, GIF, WebP and SVG pictures can be sent.")?;
        if bytes.len() > MAX_SENT {
            return Err("A picture can be up to 10 MB.".into());
        }
        let (stem, ending) = name.rsplit_once('.').unwrap_or((name, ""));
        let ending = ending.to_ascii_lowercase();
        // GitHub refuses a name whose ending isn't its content's.
        let ending = endings
            .iter()
            .find(|known| **known == ending)
            .unwrap_or(&endings[0]);
        let stem: String = stem
            .chars()
            .take(80)
            .map(|ch| match ch {
                'a'..='z' | 'A'..='Z' | '0'..='9' | '-' | '_' => ch,
                _ => '-',
            })
            .collect();
        let stem = stem.trim_matches('-');
        let stem = if stem.is_empty() { "image" } else { stem };
        Ok(Self {
            name: format!("{stem}.{ending}"),
            content_type,
            bytes,
        })
    }
}

/// The same upload GitHub's CLI does for `gh issue comment --attach`, which
/// `gh pr review` doesn't have.
fn send_to_github(repository: &str, picture: &Picture) -> Result<String, String> {
    let id = GH
        .read_json(&["api".into(), format!("repos/{repository}")])
        .map_err(|error| error.replace("that pull request", repository))?["id"]
        .as_u64()
        .ok_or("GitHub couldn't be read.")?;
    let file = private_file(&picture.bytes)?;
    let query = format!(
        "name={}&content_type={}&repository_id={id}",
        encode(&picture.name),
        encode(picture.content_type)
    );
    let answer = GH
        .write_slowly(
            &[
                "api".into(),
                "--method".into(),
                "POST".into(),
                format!("https://uploads.github.com/user-attachments/assets?{query}"),
                "--input".into(),
                file.path().to_string_lossy().into_owned(),
                "-H".into(),
                "Content-Type: application/octet-stream".into(),
            ],
            SEND_TIMEOUT,
        )
        .map_err(|error| {
            // It says "Not Found" to who can read a repository but not push.
            if error.to_lowercase().contains("not found") {
                format!("GitHub only takes pictures from people who can push to {repository}.")
            } else {
                error
            }
        })?;
    let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
    answer["url"]
        .as_str()
        .filter(|url| url.starts_with("https://github.com/user-attachments/"))
        .map(str::to_owned)
        .ok_or_else(|| "GitHub didn't say where the picture is.".into())
}

fn send_to_gitlab(host: &str, project: &str, picture: &Picture) -> Result<String, String> {
    let (boundary, body) = form(picture);
    let file = private_file(&body)?;
    let answer = GLAB.write_slowly(
        &[
            "api".into(),
            "--hostname".into(),
            host.into(),
            "--method".into(),
            "POST".into(),
            format!("projects/{}/uploads", encode(project)),
            "--input".into(),
            file.path().to_string_lossy().into_owned(),
            "-H".into(),
            format!("Content-Type: multipart/form-data; boundary={boundary}"),
        ],
        SEND_TIMEOUT,
    )?;
    let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
    answer["url"]
        .as_str()
        .filter(|url| url.starts_with("/uploads/"))
        .map(str::to_owned)
        .ok_or_else(|| "GitLab didn't say where the picture is.".into())
}

/// The picture as the one file of a form, and what separates its parts.
fn form(picture: &Picture) -> (String, Vec<u8>) {
    let boundary = format!("rcode-{:032x}", rand_bits());
    let mut body = format!(
        "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{}\"\r\n\
         Content-Type: {}\r\n\r\n",
        picture.name, picture.content_type
    )
    .into_bytes();
    body.extend_from_slice(&picture.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (boundary, body)
}

/// Bits no picture is made to hold, from the standard library's random keys.
fn rand_bits() -> u128 {
    use std::hash::{BuildHasher, RandomState};
    let next = || u128::from(RandomState::new().hash_one(0));
    next() << 64 | next()
}

/// A file only this user can read, deleted once it's sent.
fn private_file(bytes: &[u8]) -> Result<tempfile::NamedTempFile, String> {
    let failed = |_| "The picture couldn't be prepared.".to_owned();
    let mut file = tempfile::NamedTempFile::new().map_err(failed)?;
    file.write_all(bytes).map_err(failed)?;
    file.flush().map_err(failed)?;
    Ok(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n....";

    fn url(text: &str) -> Url {
        Url::parse(text).unwrap()
    }

    #[test]
    fn knows_the_sites_of_pages() {
        let github = Some(Site::Github {
            repository: "me/app".into(),
        });
        for page in [
            "https://github.com/me/app",
            "https://github.com/me/app/issues/12",
            "https://github.com/me/app/pull/3#issuecomment-1",
        ] {
            assert_eq!(Site::parse(page), github, "{page}");
        }
        assert_eq!(
            Site::parse("https://linear.app/acme/issue/ENG-1"),
            Some(Site::Linear)
        );
        for page in [
            "http://github.com/me/app",
            "https://me:pw@github.com/me/app",
            "https://github.com/me",
            "https://github.com.evil.com/me/app",
        ] {
            assert_eq!(Site::parse(page), None, "{page}");
        }
    }

    #[test]
    fn tells_pictures_by_their_bytes() {
        assert_eq!(Kind::of(PNG), Some(Kind::Png));
        assert_eq!(Kind::of(b"\xff\xd8\xff\xe0"), Some(Kind::Jpeg));
        assert_eq!(Kind::of(b"GIF89a"), Some(Kind::Gif));
        assert_eq!(Kind::of(b"RIFF\0\0\0\0WEBPVP8 "), Some(Kind::Webp));
        assert_eq!(Kind::of(b"\n<svg xmlns=''/>"), Some(Kind::Svg));
        assert_eq!(Kind::of(b"<?xml version='1.0'?>\n<svg/>"), Some(Kind::Svg));
        for other in [
            &b""[..],
            b"<!DOCTYPE html><svg/>",
            b"%PDF-1.7",
            b"\0\0\0\x18ftypmp42",
        ] {
            assert_eq!(Kind::of(other), None);
        }
    }

    #[test]
    fn names_a_picture_so_hosts_take_it() {
        let named = |name| Picture::new(name, PNG.to_vec()).unwrap().name;
        assert_eq!(
            named("Screenshot 2026-01-02 at 3.04.05.png"),
            "Screenshot-2026-01-02-at-3-04-05.png"
        );
        assert_eq!(named("photo.jpg"), "photo.png");
        assert_eq!(named("../..\"\r\n.PNG"), "image.png");
        assert_eq!(named(""), "image.png");
        let jpeg = Picture::new("a.jpeg", b"\xff\xd8\xff".to_vec()).unwrap();
        assert_eq!(jpeg.name, "a.jpeg");
    }

    #[test]
    fn refuses_what_hosts_would() {
        assert!(Picture::new("a.png", b"hello".to_vec()).is_err());
        let mut large = PNG.to_vec();
        large.resize(MAX_SENT + 1, 0);
        assert!(Picture::new("a.png", large).unwrap_err().contains("10 MB"));
    }

    #[test]
    fn only_takes_githubs_own_addresses_from_its_answer() {
        let html = r#"<p><a href="x"><img src="https://private-user-images.githubusercontent.com/1/2.png?jwt=a&amp;b=c" alt="" style="max-width: 100%;"></a></p>"#;
        assert_eq!(
            first_picture(html).unwrap().as_str(),
            "https://private-user-images.githubusercontent.com/1/2.png?jwt=a&b=c"
        );
        let camo = r#"<img data-canonical-src="https://evil.com/a.png" src="https://camo.githubusercontent.com/ab/cd">"#;
        assert_eq!(
            first_picture(camo).unwrap().as_str(),
            "https://camo.githubusercontent.com/ab/cd"
        );
        assert_eq!(first_picture(r#"<img src="https://evil.com/a.png">"#), None);
        assert_eq!(first_picture("<p>nothing</p>"), None);
    }

    #[test]
    fn finds_files_of_repositories() {
        let file = |path: &str, reference: &str| {
            Some(RepositoryFile {
                repository: "me/app".into(),
                path: path.into(),
                reference: reference.into(),
            })
        };
        let read = |text| repository_file(&url(text));
        assert_eq!(
            read("https://github.com/me/app/blob/main/docs/a%20b.png?raw=true"),
            file("docs/a%20b%2Epng", "main")
        );
        assert_eq!(
            read("https://github.com/me/app/raw/refs/heads/dev/a.png"),
            file("a%2Epng", "refs/heads/dev")
        );
        assert_eq!(
            read("https://raw.githubusercontent.com/me/app/main/a.png"),
            file("a%2Epng", "main")
        );
        for other in [
            "https://github.com/me/app/issues/1",
            "https://github.com/me/app/blob/main",
            "https://github.com/me/app/blob/main/..%2F..%2Fx.png",
            "https://github.com/user-attachments/assets/1-2",
            "https://example.com/me/app/blob/main/a.png",
        ] {
            assert_eq!(read(other), None, "{other}");
        }
    }

    #[test]
    fn finds_files_sent_to_gitlab() {
        let secret = "0123456789abcdef0123456789abcdef";
        let read = |path: String| gitlab_upload(&path, "group/sub/app");
        assert_eq!(
            read(format!("/group/sub/app/uploads/{secret}/a%20b.png")),
            Some(format!(
                "projects/group%2Fsub%2Fapp/uploads/{secret}/a%20b%2Epng"
            ))
        );
        assert_eq!(
            read(format!("/-/project/42/uploads/{secret}/a.png")),
            Some(format!("projects/42/uploads/{secret}/a%2Epng"))
        );
        for other in [
            format!("/other/sub/app/uploads/{secret}/a.png"),
            format!("/-/project/4x/uploads/{secret}/a.png"),
            "/group/sub/app/uploads/..%2f..%2f/a.png".to_owned(),
            "/api/v4/user".to_owned(),
        ] {
            assert_eq!(read(other.clone()), None, "{other}");
        }
    }

    #[test]
    fn makes_a_form_with_the_whole_picture() {
        let picture = Picture::new("a.png", PNG.to_vec()).unwrap();
        let (boundary, body) = form(&picture);
        let text = String::from_utf8_lossy(&body);
        assert!(text.starts_with(&format!("--{boundary}\r\n")));
        assert!(
            text.contains("name=\"file\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\n")
        );
        assert!(text.ends_with(&format!("\r\n--{boundary}--\r\n")));
        assert!(body.windows(PNG.len()).any(|part| part == PNG));
    }

    /// Reads one of each kind of address through the account signed in to gh.
    #[test]
    #[ignore = "asks GitHub"]
    fn live_reads_pictures_through_github() {
        for src in [
            "https://github.com/tauri-apps/tauri/blob/dev/.github/splash.png",
            "https://img.shields.io/badge/a-b-green.svg",
            "https://avatars.githubusercontent.com/u/9919",
        ] {
            let src = url(src);
            let bytes = match repository_file(&src) {
                Some(file) => read_github_file(&file),
                None => resolve_on_github("cli/cli", &src).and_then(|found| fetch(&found)),
            };
            let bytes = bytes.unwrap_or_else(|error| panic!("{src}: {error}"));
            assert!(Kind::of(&bytes).is_some(), "{src}");
        }
    }
}
