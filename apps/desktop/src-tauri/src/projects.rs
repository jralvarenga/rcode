//! What creating a project needs from the computer (FR-PR-1): an empty folder,
//! a clone of a repository, and the favicon its folders already have.
use crate::app::{AppHandle, Channel, State};
use crate::cli::{
    environment::{self, Environment},
    stream,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs, io,
    path::{Component, Path},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

const CLONE_TIMEOUT: Duration = Duration::from_secs(60 * 60);
/// It goes to the page as text, so a huge one isn't worth showing.
const MAX_ICON_BYTES: u64 = 512 * 1024;
/// How far a search for a favicon goes, so a huge folder can't hold it up.
const MAX_FAVICON_FOLDERS: usize = 20_000;
const MAX_FAVICON_TIME: Duration = Duration::from_secs(3);
/// The names an icon can have, the surest first. A name only counts when no
/// folder of the project has one of the groups before it.
const ICON_NAMES: [&[&str]; 4] = [
    &["favicon.ico"],
    &["favicon.svg", "favicon.png", "favicon-32x32.png"],
    &[
        "icon.svg",
        "icon.png",
        "icon.ico",
        "apple-touch-icon.png",
        "apple-icon.png",
    ],
    &["logo.svg", "logo.png", "logo.webp"],
];
/// Folders of installed or built files. Hidden ones are left out too.
const SKIPPED_FOLDERS: [&str; 12] = [
    "node_modules",
    "bower_components",
    "vendor",
    "Pods",
    "venv",
    "__pycache__",
    "target",
    "dist",
    "build",
    "out",
    "coverage",
    "DerivedData",
];

/// The clones that are running, by the id the window gave them.
#[derive(Default)]
pub struct CloneState(Mutex<HashMap<String, Arc<AtomicBool>>>);

/// Finds a favicon anywhere in a project's folders, as a data URL.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn project_favicon(folders: Vec<String>) -> Result<Option<String>, String> {
    blocking(move || Ok(find_favicon(&folders))).await
}

/// Where new projects go until another folder is chosen.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn projects_folder(app: AppHandle) -> String {
    app.path().home.join("rcode").to_string_lossy().into_owned()
}

/// Finds a folder someone typed, and returns its whole path.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn check_folder(app: AppHandle, path: String) -> Result<String, String> {
    let home = app.path().home.clone();
    blocking(move || typed_folder(&home, &path)).await
}

/// Creates an empty folder and returns its path.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_project_folder(parent: String, name: String) -> Result<String, String> {
    blocking(move || new_folder(&parent, &name)).await
}

/// Clones a repository into a new folder and returns its path. Git's latest
/// line of progress goes to `progress`.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn clone_repository(
    state: State<'_, CloneState>,
    id: String,
    url: String,
    parent: String,
    name: String,
    progress: Channel<String>,
) -> Result<String, String> {
    let cancel = Arc::new(AtomicBool::new(false));
    let clones = || state.0.lock().unwrap_or_else(PoisonError::into_inner);
    clones().insert(id.clone(), cancel.clone());
    let result = blocking(move || {
        clone(&url, &parent, &name, &cancel, |line| {
            let _ = progress.send(line);
        })
    })
    .await;
    clones().remove(&id);
    result
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn cancel_clone(state: State<'_, CloneState>, id: String) {
    let clones = state.0.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(cancel) = clones.get(&id) {
        cancel.store(true, Ordering::SeqCst);
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "Something went wrong. Try again.".to_owned())?
}

fn typed_folder(home: &Path, path: &str) -> Result<String, String> {
    let path = path.trim();
    let folder = match path.strip_prefix('~') {
        Some("") => home.to_path_buf(),
        Some(rest) if rest.starts_with(['/', '\\']) => home.join(&rest[1..]),
        _ => Path::new(path).to_path_buf(),
    };
    if !folder.is_absolute() {
        return Err("Type the whole path, from / or ~.".into());
    }
    if folder
        .components()
        .any(|part| matches!(part, Component::ParentDir))
    {
        return Err("Type the path without “..”.".into());
    }
    if !folder.is_dir() {
        return Err(format!("There is no folder at {}.", folder.display()));
    }
    // Chats are told apart by folder, so each has one spelling.
    let folder: std::path::PathBuf = folder.components().collect();
    Ok(folder.to_string_lossy().into_owned())
}

fn new_folder(parent: &str, name: &str) -> Result<String, String> {
    let parent = Path::new(parent);
    let mut parts = Path::new(name).components();
    let is_name = matches!(parts.next(), Some(Component::Normal(_))) && parts.next().is_none();
    if !parent.is_absolute() || !is_name {
        return Err(format!("“{name}” can't be the name of a folder."));
    }
    fs::create_dir_all(parent)
        .map_err(|error| format!("{} couldn't be created. {error}", parent.display()))?;
    let folder = parent.join(name);
    // Fails when it's there already, so nothing of the user's is ever reused.
    fs::create_dir(&folder).map_err(|error| match error.kind() {
        io::ErrorKind::AlreadyExists => format!(
            "{} already exists. Choose it as a folder, or use another name.",
            folder.display()
        ),
        _ => format!("{} couldn't be created. {error}", folder.display()),
    })?;
    Ok(folder.to_string_lossy().into_owned())
}

/// Azure DevOps' clone links name the organization as a user
/// (`https://acme@dev.azure.com/acme/…`). That one is no secret, so it's left
/// out and the link is cloned as git's sign-in finds it. Any other user, or
/// one with a password, still goes to `check_url`, which refuses it.
fn without_azure_user(url: &str) -> String {
    let Some(rest) = url.strip_prefix("https://") else {
        return url.to_owned();
    };
    let (authority, path) = rest.split_once('/').unwrap_or((rest, ""));
    match authority.split_once('@') {
        Some((user, host))
            if crate::cli::azure::is_azure_hostname(&host.to_lowercase())
                && crate::cli::azure::is_organization(user)
                && path
                    .split('/')
                    .next()
                    .is_some_and(|first| first.eq_ignore_ascii_case(user)) =>
        {
            format!("https://{host}/{path}")
        }
        _ => url.to_owned(),
    }
}

/// Only takes addresses that reach a server, never ones that run a command or
/// carry a password, which git would save in the folder.
pub(crate) fn check_url(url: &str) -> Result<(), String> {
    let host = if let Some(rest) = url.strip_prefix("https://") {
        let host = rest.split('/').next().unwrap_or_default();
        if host.contains('@') {
            return Err(
                "Remove the user name or token from the link. rcode uses the sign-in of git or gh."
                    .into(),
            );
        }
        host
    } else if let Some(rest) = url.strip_prefix("ssh://") {
        let host = rest.split('/').next().unwrap_or_default();
        if host
            .rsplit_once('@')
            .is_some_and(|(user, _)| user.contains(':') || user.to_lowercase().contains("%3a"))
        {
            return Err("Remove the password from the link. rcode uses your SSH keys.".into());
        }
        host
    } else {
        match url.split_once(':') {
            Some((host, path)) if host.contains('@') && !path.starts_with(':') => host,
            _ => "",
        }
    };
    let is_plain = !url.chars().any(|ch| ch.is_whitespace() || ch.is_control());
    if host.is_empty() || host.starts_with('-') || !is_plain {
        return Err("That isn't a link to a Git repository.".into());
    }
    Ok(())
}

/// Lets private repositories work with gh's sign-in, for one command only.
pub(crate) fn gh_credentials(env: &Environment) -> Vec<String> {
    let Some(gh) = env.resolve("gh") else {
        return Vec::new();
    };
    let gh = gh.to_string_lossy().replace('\'', r"'\''");
    vec![
        "-c".into(),
        format!("credential.https://github.com.helper=!'{gh}' auth git-credential"),
    ]
}

fn clone(
    url: &str,
    parent: &str,
    name: &str,
    cancel: &AtomicBool,
    mut on_line: impl FnMut(String),
) -> Result<String, String> {
    let url = &without_azure_user(url);
    check_url(url)?;
    let env = environment::get(false);
    let git = env.resolve("git").ok_or("Git isn't installed.")?;
    let folder = new_folder(parent, name)?;
    let mut command = env.command(&git);
    command.args(gh_credentials(&env));
    command
        .args(["clone", "--progress", "--", url, &folder])
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ALLOW_PROTOCOL", "https:ssh");
    let (capture, transcript) = stream::run(command, CLONE_TIMEOUT, cancel, |transcript| {
        if let Some(line) = transcript.lines.last() {
            on_line(line.clone());
        }
    });
    if capture.is_some_and(|capture| capture.success()) {
        return Ok(folder);
    }
    // It was created empty above, so all that's in it came from this clone.
    if let Err(error) = fs::remove_dir_all(&folder)
        && error.kind() != io::ErrorKind::NotFound
    {
        return Err(format!(
            "The clone stopped, but what it left in {folder} couldn't be removed. {error}"
        ));
    }
    if cancel.load(Ordering::SeqCst) {
        return Err("The clone was canceled.".into());
    }
    let reason = transcript.lines.iter().find_map(|line| {
        line.strip_prefix("fatal: ")
            .or_else(|| line.strip_prefix("ERROR: "))
    });
    Err(match reason {
        Some(reason) if reason.contains("could not read Username") || reason.contains("not found") => {
            "The repository wasn't found, or your account can't open it. Check the link, and that you're signed in under Settings → Accounts.".into()
        }
        Some(reason) => format!("Git couldn't clone it: {reason}"),
        None => "Git couldn't clone it. Check your connection and try again.".into(),
    })
}

/// The image the first folder's `rcode.json` names, or else the `favicon.ico`
/// closest to the top of the first folder that has one, or the next surest
/// icon when none does.
fn find_favicon(folders: &[String]) -> Option<String> {
    if let Some(root) = folders
        .first()
        .and_then(|root| Path::new(root).canonicalize().ok())
        && let Some(path) = crate::project_file::icon_path(&root)
        && let Some(url) = read_icon(&root, &root.join(path))
    {
        return Some(url);
    }
    let home = std::env::var_os("HOME").and_then(|home| Path::new(&home).canonicalize().ok());
    let deadline = Instant::now() + MAX_FAVICON_TIME;
    let mut best: Option<(usize, String)> = None;
    for root in folders {
        let Ok(root) = Path::new(root).canonicalize() else {
            continue;
        };
        // The home folder isn't a project's, and macOS asks before an app
        // reads some of the folders in it.
        let is_deep = !home.as_ref().is_some_and(|home| home.starts_with(&root));
        let mut waiting = VecDeque::from([root.clone()]);
        let mut seen = 0;
        while let Some(folder) = waiting.pop_front() {
            let mut inner = Vec::new();
            let mut files = HashSet::new();
            for entry in fs::read_dir(&folder).into_iter().flatten().flatten() {
                let Ok(name) = entry.file_name().into_string() else {
                    continue;
                };
                // Doesn't follow links, which could go around in circles.
                if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                    files.insert(name);
                } else if !name.starts_with('.') && !SKIPPED_FOLDERS.contains(&name.as_str()) {
                    inner.push(entry.path());
                }
            }
            let sureness = best.as_ref().map_or(ICON_NAMES.len(), |(group, _)| *group);
            let found = ICON_NAMES[..sureness]
                .iter()
                .enumerate()
                .flat_map(|(group, names)| names.iter().map(move |name| (group, *name)))
                .filter(|(_, name)| files.contains(*name))
                .find_map(|(group, name)| Some((group, read_icon(&root, &folder.join(name))?)));
            match found {
                Some((0, url)) => return Some(url),
                Some(found) => best = Some(found),
                None => {}
            }
            seen += 1;
            if !is_deep || seen >= MAX_FAVICON_FOLDERS || Instant::now() > deadline {
                break;
            }
            inner.sort();
            waiting.extend(inner);
        }
    }
    best.map(|(_, url)| url)
}

/// Reads an image by what it holds, not by its name, and never one a link
/// leads to outside the project.
fn read_icon(root: &Path, path: &Path) -> Option<String> {
    let path = path.canonicalize().ok()?;
    let info = path.metadata().ok()?;
    if !path.starts_with(root) || !info.is_file() || info.len() > MAX_ICON_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    let kind = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0, 0, 1, 0]) {
        "image/x-icon"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        "image/webp"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if std::str::from_utf8(&bytes).is_ok_and(|text| text.contains("<svg")) {
        "image/svg+xml"
    } else {
        return None;
    };
    Some(format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn temp(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!("rcode-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn a_typed_folder_has_to_be_there() {
        let home = temp("typed");
        fs::create_dir_all(home.join("code/app")).unwrap();
        let app = home.join("code/app").to_string_lossy().into_owned();
        assert_eq!(typed_folder(&home, " ~/code/app/ ").unwrap(), app);
        assert_eq!(typed_folder(&home, &format!("{app}/")).unwrap(), app);
        assert_eq!(typed_folder(&home, "~").unwrap(), home.to_string_lossy());
        for wrong in ["", "code/app", "~/nothing", "~someone", "~/code/../code"] {
            assert!(typed_folder(&home, wrong).is_err(), "{wrong}");
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn finds_a_favicon_in_any_folder_of_the_project() {
        let first = temp("favicon-first");
        let second = temp("favicon-second");
        let folders = [&first, &second].map(|root| root.to_string_lossy().into_owned());
        let ico = |last| [0, 0, 1, 0, last];
        let url = |bytes: &[u8]| STANDARD.encode(bytes);
        for folder in ["a/b/c/d/e", "node_modules/x", ".hidden", "public"] {
            fs::create_dir_all(first.join(folder)).unwrap();
        }
        fs::create_dir_all(second.join("site/static")).unwrap();

        // Installed, hidden and linked ones aren't the project's, nor is a
        // file that only has the name of an image.
        fs::write(first.join("node_modules/x/favicon.ico"), ico(1)).unwrap();
        fs::write(first.join(".hidden/favicon.ico"), ico(1)).unwrap();
        fs::write(first.join("favicon.ico"), "not an image").unwrap();
        let outside = temp("favicon-outside");
        fs::write(outside.join("favicon.ico"), ico(1)).unwrap();
        std::os::unix::fs::symlink(&outside, first.join("linked")).unwrap();
        std::os::unix::fs::symlink(outside.join("favicon.ico"), first.join("a/favicon.ico"))
            .unwrap();
        assert_eq!(find_favicon(&folders), None);

        // Icons with other names only count without a favicon.
        fs::write(first.join("logo.svg"), "<svg>logo</svg>").unwrap();
        let svg = |text: &str| url(text.as_bytes());
        assert!(
            find_favicon(&folders)
                .unwrap()
                .ends_with(&svg("<svg>logo</svg>"))
        );
        fs::write(first.join("public/icon.svg"), "<svg>icon</svg>").unwrap();
        assert!(
            find_favicon(&folders)
                .unwrap()
                .ends_with(&svg("<svg>icon</svg>"))
        );

        fs::write(first.join("public/favicon.svg"), "<svg></svg>").unwrap();
        let found = find_favicon(&folders).unwrap();
        assert!(found.starts_with("data:image/svg+xml;base64,"));

        // An .ico wins, even in another folder, and the closest one first.
        fs::write(second.join("site/static/favicon.ico"), ico(2)).unwrap();
        assert!(find_favicon(&folders).unwrap().ends_with(&url(&ico(2))));
        fs::write(first.join("a/b/c/d/e/favicon.ico"), ico(3)).unwrap();
        assert!(find_favicon(&folders).unwrap().ends_with(&url(&ico(3))));
        fs::write(first.join("a/b/favicon.ico"), ico(4)).unwrap();
        assert!(find_favicon(&folders).unwrap().ends_with(&url(&ico(4))));
        // Many are another kind of image with the name of an icon.
        fs::write(first.join("favicon.ico"), b"RIFF\0\0\0\0WEBPVP8 ").unwrap();
        let found = find_favicon(&folders).unwrap();
        assert!(found.starts_with("data:image/webp;base64,"));
        for root in [first, second, outside] {
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn the_icon_rcode_json_names_goes_first() {
        let root = temp("named-icon");
        let folders = [root.to_string_lossy().into_owned()];
        let favicon = STANDARD.encode([0, 0, 1, 0, 1]);
        fs::create_dir_all(root.join("brand")).unwrap();
        fs::write(root.join("favicon.ico"), [0, 0, 1, 0, 1]).unwrap();
        fs::write(root.join("brand/mark.svg"), "<svg></svg>").unwrap();
        fs::write(root.join("rcode.json"), r#"{"icon":"brand/mark.svg"}"#).unwrap();
        let found = find_favicon(&folders).unwrap();
        assert!(found.starts_with("data:image/svg+xml;base64,"));

        // Never one outside the folder, even through a link.
        let outside = temp("named-icon-outside");
        fs::write(outside.join("logo.svg"), "<svg></svg>").unwrap();
        std::os::unix::fs::symlink(outside.join("logo.svg"), root.join("brand/link.svg")).unwrap();
        fs::write(root.join("rcode.json"), r#"{"icon":"brand/link.svg"}"#).unwrap();
        assert!(find_favicon(&folders).unwrap().ends_with(&favicon));
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn creates_only_new_folders_inside_the_parent() {
        let root = temp("folders");
        let parent = root.join("a/b");
        let parent = parent.to_str().unwrap();
        assert!(Path::new(&new_folder(parent, "app").unwrap()).is_dir());
        assert!(new_folder(parent, "app").unwrap_err().contains("exists"));
        for name in ["", "..", "a/b", "/tmp"] {
            assert!(new_folder(parent, name).is_err(), "{name}");
        }
        assert!(new_folder("relative", "app").is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_clones_from_servers() {
        for url in [
            "https://github.com/a/b.git",
            "git@github.com:a/b.git",
            "ssh://git@host:22/a/b",
        ] {
            assert!(check_url(url).is_ok(), "{url}");
        }
        for url in [
            "ext::sh -c id",
            "ext::sh@x",
            "file:///etc",
            "/etc",
            "--upload-pack=x",
            "-oProxyCommand=x@y:z",
            "https://",
            "https://token@github.com/a/b",
            "ssh://git:secret@host/a/b",
            "ssh://git%3Asecret@host/a/b",
            "https://github.com/a b",
        ] {
            assert!(check_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn clones_azure_links_without_their_organization_as_user() {
        assert_eq!(
            without_azure_user("https://acme@dev.azure.com/acme/My%20Platform/_git/web"),
            "https://dev.azure.com/acme/My%20Platform/_git/web"
        );
        // Anyone else's name, or a password, still reaches check_url.
        for url in [
            "https://rigo@dev.azure.com/acme/p/_git/web",
            "https://acme:pat@dev.azure.com/acme/p/_git/web",
            "https://acme@github.com/acme/web",
        ] {
            assert_eq!(without_azure_user(url), url);
            assert!(check_url(url).is_err(), "{url}");
        }
        assert!(check_url("git@ssh.dev.azure.com:v3/acme/My%20Platform/web").is_ok());
    }

    #[test]
    fn leaves_nothing_behind_when_a_clone_fails() {
        let root = temp("clone");
        let parent = root.to_str().unwrap();
        let result = clone(
            "https://localhost:1/a/b",
            parent,
            "b",
            &AtomicBool::new(false),
            |_| {},
        );
        assert!(result.is_err());
        assert!(!root.join("b").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "clones a small public repository"]
    fn live_clones_a_repository() {
        let root = temp("live-clone");
        let mut lines = 0;
        let folder = clone(
            "https://github.com/octocat/Hello-World.git",
            root.to_str().unwrap(),
            "hello",
            &AtomicBool::new(false),
            |_| lines += 1,
        )
        .unwrap();
        assert!(Path::new(&folder).join("README").is_file());
        println!("{lines} progress updates");
        fs::remove_dir_all(root).unwrap();
    }
}
