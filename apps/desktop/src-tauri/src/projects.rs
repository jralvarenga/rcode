//! What creating a project needs from the computer (FR-PR-1): an empty folder,
//! a clone of a repository, and the icons a folder already has.
use crate::app::{AppHandle, Channel, State};
use crate::cli::{
    environment::{self, Environment},
    stream,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs, io,
    path::{Component, Path, PathBuf},
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

const CLONE_TIMEOUT: Duration = Duration::from_secs(60 * 60);
/// Icons are kept with the project, so a huge one isn't worth offering.
const MAX_ICON_BYTES: u64 = 512 * 1024;
const MAX_ICONS: usize = 9;

/// Where web and app projects keep their icon, the likeliest first.
const ICON_FOLDERS: [&str; 13] = [
    "",
    "public",
    "app",
    "src/app",
    "static",
    "src",
    "assets",
    "src/assets",
    "public/icons",
    "public/images",
    "www",
    "docs",
    "src-tauri/icons",
];
const ICON_NAMES: [&str; 10] = [
    "favicon.svg",
    "favicon.ico",
    "favicon.png",
    "icon.svg",
    "icon.png",
    "favicon-32x32.png",
    "apple-touch-icon.png",
    "apple-icon.png",
    "logo.svg",
    "logo.png",
];

/// The clones that are running, by the id the window gave them.
#[derive(Default)]
pub struct CloneState(Mutex<HashMap<String, Arc<AtomicBool>>>);

#[derive(Debug, Serialize)]
pub struct FoundIcon {
    /// Where it is, from the project's folder.
    path: String,
    /// The image itself, as a data URL.
    url: String,
}

/// Finds the icons a folder has, such as its `favicon.ico`.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn project_icons(folder: String) -> Result<Vec<FoundIcon>, String> {
    blocking(move || Ok(find_icons(Path::new(&folder)))).await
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

fn find_icons(root: &Path) -> Vec<FoundIcon> {
    let Ok(root) = root.canonicalize() else {
        return Vec::new();
    };
    // A monorepo has them in its apps.
    let mut roots = vec![root.clone()];
    for group in ["apps", "packages", "web", "frontend", "client"] {
        let group = root.join(group);
        let mut inner: Vec<_> = fs::read_dir(&group)
            .into_iter()
            .flatten()
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| path.is_dir())
            .take(30)
            .collect();
        inner.sort();
        roots.push(group);
        roots.extend(inner);
    }
    let mut found: Vec<FoundIcon> = Vec::new();
    // The one the repository's rcode.json names goes first.
    if let Some(path) = crate::project_file::icon_path(&root)
        && let Some(url) = read_icon(&root, &root.join(&path))
    {
        found.push(FoundIcon { path, url });
    }
    for base in roots {
        for folder in ICON_FOLDERS {
            let folder: PathBuf = base.join(folder);
            if !folder.is_dir() {
                continue;
            }
            for name in ICON_NAMES {
                let path = folder.join(name);
                let Some(url) = read_icon(&root, &path) else {
                    continue;
                };
                if found.iter().any(|icon| icon.url == url) {
                    continue;
                }
                let path = path.strip_prefix(&root).unwrap_or(&path);
                found.push(FoundIcon {
                    path: path.to_string_lossy().into_owned(),
                    url,
                });
                if found.len() == MAX_ICONS {
                    return found;
                }
            }
        }
    }
    found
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
    fn finds_icons_in_the_project_and_its_apps() {
        let root = temp("icons");
        let png = b"\x89PNG\r\n\x1a\nrest";
        for folder in ["public", "apps/web/app"] {
            fs::create_dir_all(root.join(folder)).unwrap();
        }
        fs::write(root.join("public/favicon.ico"), [0, 0, 1, 0, 1]).unwrap();
        fs::write(root.join("public/favicon.png"), "not an image").unwrap();
        fs::write(root.join("apps/web/app/icon.png"), png).unwrap();
        // The same image twice is offered once.
        fs::write(root.join("public/icon.png"), png).unwrap();
        let outside = temp("icons-outside");
        fs::write(outside.join("logo.svg"), "<svg></svg>").unwrap();
        std::os::unix::fs::symlink(outside.join("logo.svg"), root.join("logo.svg")).unwrap();

        let icons = find_icons(&root);
        let paths: Vec<_> = icons.iter().map(|icon| icon.path.as_str()).collect();
        assert_eq!(paths, ["public/favicon.ico", "public/icon.png"]);
        assert!(icons[0].url.starts_with("data:image/x-icon;base64,"));
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn the_icon_rcode_json_names_goes_first() {
        let root = temp("named-icon");
        fs::create_dir_all(root.join("public")).unwrap();
        fs::create_dir_all(root.join("brand")).unwrap();
        fs::write(root.join("public/favicon.ico"), [0, 0, 1, 0, 1]).unwrap();
        fs::write(root.join("brand/mark.svg"), "<svg></svg>").unwrap();
        fs::write(root.join("rcode.json"), r#"{"icon":"brand/mark.svg"}"#).unwrap();
        let paths: Vec<_> = find_icons(&root)
            .into_iter()
            .map(|icon| icon.path)
            .collect();
        assert_eq!(paths, ["brand/mark.svg", "public/favicon.ico"]);

        // Never one outside the folder, even through a link.
        let outside = temp("named-icon-outside");
        fs::write(outside.join("logo.svg"), "<svg></svg>").unwrap();
        std::os::unix::fs::symlink(outside.join("logo.svg"), root.join("brand/link.svg")).unwrap();
        fs::write(root.join("rcode.json"), r#"{"icon":"brand/link.svg"}"#).unwrap();
        let paths: Vec<_> = find_icons(&root)
            .into_iter()
            .map(|icon| icon.path)
            .collect();
        assert_eq!(paths, ["public/favicon.ico"]);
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
