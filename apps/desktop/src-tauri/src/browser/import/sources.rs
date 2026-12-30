// Adapted from T3 Code (MIT), apps/desktop/src/preview/BrowserImport/Sources.ts.
//! The browsers cookies can be imported from, where each keeps its profiles,
//! and whether it's running.

use super::keys::KeySource;
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Engine {
    Chromium,
    Firefox,
    Safari,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Os {
    Mac,
    Linux,
    Other,
}

/// Where this person's files are, so tests can point to made-up ones.
pub struct Places {
    pub os: Os,
    pub home: PathBuf,
    /// `XDG_CONFIG_HOME`, or `~/.config`.
    pub config: PathBuf,
    /// `CHROME_CONFIG_HOME`, or the config folder.
    pub chrome_config: PathBuf,
}

impl Places {
    pub fn here() -> Self {
        let home = std::env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_default();
        let absolute = |name: &str| {
            std::env::var_os(name)
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
        };
        let config = absolute("XDG_CONFIG_HOME").unwrap_or_else(|| home.join(".config"));
        let chrome_config = absolute("CHROME_CONFIG_HOME").unwrap_or_else(|| config.clone());
        let os = if cfg!(target_os = "macos") {
            Os::Mac
        } else if cfg!(target_os = "linux") {
            Os::Linux
        } else {
            Os::Other
        };
        Self {
            os,
            home,
            config,
            chrome_config,
        }
    }

    fn mac(&self, segments: &[&str]) -> PathBuf {
        segments.iter().fold(
            self.home.join("Library/Application Support"),
            |path, segment| path.join(segment),
        )
    }
}

pub struct Source {
    pub id: &'static str,
    pub name: &'static str,
    pub engine: Engine,
    mac: Option<&'static [&'static str]>,
    linux: Option<&'static [&'static str]>,
    key: Option<KeySource>,
}

impl Source {
    pub fn key(&self) -> Option<&KeySource> {
        self.key.as_ref()
    }
}

const fn chromium(
    id: &'static str,
    name: &'static str,
    service: &'static str,
    account: &'static str,
    mac: &'static [&'static str],
    linux: Option<&'static [&'static str]>,
    linux_application: Option<&'static str>,
) -> Source {
    Source {
        id,
        name,
        engine: Engine::Chromium,
        mac: Some(mac),
        linux,
        key: Some(KeySource {
            keychain_service: service,
            keychain_account: account,
            linux_application,
        }),
    }
}

pub const SOURCES: &[Source] = &[
    chromium(
        "chrome",
        "Chrome",
        "Chrome Safe Storage",
        "Chrome",
        &["Google", "Chrome"],
        Some(&["google-chrome"]),
        Some("chrome"),
    ),
    chromium(
        "chromium",
        "Chromium",
        "Chromium Safe Storage",
        "Chromium",
        &["Chromium"],
        Some(&["chromium"]),
        Some("chromium"),
    ),
    chromium(
        "edge",
        "Microsoft Edge",
        "Microsoft Edge Safe Storage",
        "Microsoft Edge",
        &["Microsoft Edge"],
        Some(&["microsoft-edge"]),
        Some("msedge"),
    ),
    chromium(
        "brave",
        "Brave",
        "Brave Safe Storage",
        "Brave",
        &["BraveSoftware", "Brave-Browser"],
        Some(&["BraveSoftware", "Brave-Browser"]),
        Some("brave"),
    ),
    // Vivaldi keeps its Linux key under Chrome's name.
    chromium(
        "vivaldi",
        "Vivaldi",
        "Vivaldi Safe Storage",
        "Vivaldi",
        &["Vivaldi"],
        Some(&["vivaldi"]),
        Some("chrome"),
    ),
    chromium(
        "opera",
        "Opera",
        "Opera Safe Storage",
        "Opera",
        &["com.operasoftware.Opera"],
        Some(&["opera"]),
        Some("opera"),
    ),
    chromium(
        "arc",
        "Arc",
        "Arc Safe Storage",
        "Arc",
        &["Arc", "User Data"],
        None,
        None,
    ),
    // Helium keeps Chromium's name on Linux.
    chromium(
        "helium",
        "Helium",
        "Helium Storage Key",
        "Helium",
        &["net.imput.helium"],
        Some(&["net.imput.helium"]),
        Some("chromium"),
    ),
    Source {
        id: "safari",
        name: "Safari",
        engine: Engine::Safari,
        mac: Some(&[]),
        linux: None,
        key: None,
    },
    Source {
        id: "firefox",
        name: "Firefox",
        engine: Engine::Firefox,
        mac: Some(&["Firefox"]),
        linux: Some(&[]),
        key: None,
    },
    Source {
        id: "zen",
        name: "Zen",
        engine: Engine::Firefox,
        mac: Some(&["zen"]),
        linux: Some(&[]),
        key: None,
    },
];

pub fn find(id: &str) -> Option<&'static Source> {
    SOURCES.iter().find(|source| source.id == id)
}

/// A profile of a browser. `id` is its folder, relative to the browser's
/// own, or absolute for a Firefox profile kept elsewhere.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Profile {
    pub id: String,
    pub name: String,
}

pub fn is_supported(source: &Source, places: &Places) -> bool {
    match places.os {
        Os::Mac => source.mac.is_some(),
        Os::Linux => source.linux.is_some(),
        Os::Other => false,
    }
}

/// The browser's main folder, or each of its folders for Firefox on Linux.
fn roots(source: &Source, places: &Places) -> Vec<PathBuf> {
    match (places.os, source.engine) {
        (Os::Mac, Engine::Safari) => {
            vec![
                places
                    .home
                    .join("Library/Containers/com.apple.Safari/Data/Library/Cookies"),
            ]
        }
        (Os::Mac, _) => source
            .mac
            .map(|segments| places.mac(segments))
            .into_iter()
            .collect(),
        (Os::Linux, Engine::Chromium) => source
            .linux
            .map(|segments| {
                let base = if matches!(source.id, "chrome" | "chromium") {
                    &places.chrome_config
                } else {
                    &places.config
                };
                segments
                    .iter()
                    .fold(base.clone(), |path, segment| path.join(segment))
            })
            .into_iter()
            .collect(),
        (Os::Linux, Engine::Firefox) if source.id == "zen" => vec![
            places.config.join("zen"),
            places.home.join(".zen"),
            places.home.join(".var/app/app.zen_browser.zen/zen"),
        ],
        (Os::Linux, Engine::Firefox) => vec![
            places.home.join(".mozilla/firefox"),
            places.home.join("snap/firefox/common/.mozilla/firefox"),
        ],
        _ => Vec::new(),
    }
}

fn root(source: &Source, places: &Places) -> Option<PathBuf> {
    roots(source, places).into_iter().next()
}

fn profile_folder(source: &Source, places: &Places, id: &str) -> Option<PathBuf> {
    let path = Path::new(id);
    if path.is_absolute() {
        return Some(path.to_path_buf());
    }
    Some(root(source, places)?.join(path))
}

/// The profile's cookie database, if it has one.
pub fn database(source: &Source, places: &Places, id: &str) -> Option<PathBuf> {
    let folder = profile_folder(source, places, id)?;
    let candidates = match source.engine {
        Engine::Firefox => vec![folder.join("cookies.sqlite")],
        Engine::Safari => vec![folder.join("Cookies.binarycookies")],
        // Chromium 96 moved it to `Network`, and upgrades leave the old one.
        Engine::Chromium => vec![folder.join("Network/Cookies"), folder.join("Cookies")],
    };
    candidates.into_iter().find(|path| path.is_file())
}

/// A folder name from metadata anyone can write, which must stay inside.
fn is_safe_folder(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains(['/', '\\', '\0'])
}

pub fn profiles(source: &Source, places: &Places) -> Vec<Profile> {
    if !is_supported(source, places) {
        return Vec::new();
    }
    match source.engine {
        Engine::Chromium => chromium_profiles(source, places),
        Engine::Firefox => firefox_profiles(source, places),
        Engine::Safari => safari_profiles(source, places),
    }
}

fn subfolders(path: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect();
    names.sort();
    names
}

fn chromium_profiles(source: &Source, places: &Places) -> Vec<Profile> {
    let Some(root) = root(source, places) else {
        return Vec::new();
    };
    let declared: Vec<Profile> = std::fs::read_to_string(root.join("Local State"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|state| state["profile"]["info_cache"].as_object().cloned())
        .map(|cache| {
            cache
                .into_iter()
                .filter(|(folder, _)| is_safe_folder(folder))
                .map(|(folder, info)| Profile {
                    name: info["name"]
                        .as_str()
                        .map(str::trim)
                        .filter(|name| !name.is_empty())
                        .unwrap_or(&folder)
                        .to_owned(),
                    id: folder,
                })
                .collect()
        })
        .unwrap_or_default();
    let found = |profiles: Vec<Profile>| -> Vec<Profile> {
        profiles
            .into_iter()
            .filter(|profile| database(source, places, &profile.id).is_some())
            .collect()
    };
    let declared = found(declared);
    if !declared.is_empty() {
        return declared;
    }
    found(
        subfolders(&root)
            .into_iter()
            .filter(|name| is_safe_folder(name))
            .map(|name| Profile {
                id: name.clone(),
                name,
            })
            .collect(),
    )
}

/// Only `[ProfileN]` blocks are profiles: `[Install…]` ones choose defaults.
pub fn parse_profiles_ini(ini: &str) -> Vec<Profile> {
    let mut profiles = Vec::new();
    let mut current: Option<(Option<String>, Option<String>, Option<String>)> = None;
    let mut flush = |current: &mut Option<(Option<String>, Option<String>, Option<String>)>| {
        let Some((name, Some(path), relative)) = current.take() else {
            return;
        };
        if path.contains('\0') {
            return;
        }
        let candidate = Path::new(&path);
        let folder = match relative.as_deref() {
            None | Some("1") if !candidate.is_absolute() => {
                let escapes = candidate
                    .components()
                    .any(|part| !matches!(part, Component::Normal(_) | Component::CurDir));
                (!escapes).then(|| path.clone())
            }
            // `IsRelative=0` lets a profile live anywhere.
            Some("0") if candidate.is_absolute() => Some(path.clone()),
            _ => None,
        };
        if let Some(folder) = folder {
            profiles.push(Profile {
                name: name
                    .map(|name| name.trim().to_owned())
                    .filter(|name| !name.is_empty())
                    .unwrap_or_else(|| folder.clone()),
                id: folder,
            });
        }
    };
    for line in ini.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            flush(&mut current);
            let is_profile = line
                .strip_prefix("[Profile")
                .and_then(|rest| rest.strip_suffix(']'))
                .is_some_and(|number| {
                    !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit())
                });
            current = is_profile.then_some((None, None, None));
            continue;
        }
        let (Some(entry), Some((key, value))) = (current.as_mut(), line.split_once('=')) else {
            continue;
        };
        let value = Some(value.trim().to_owned());
        match key.trim().to_ascii_lowercase().as_str() {
            "name" => entry.0 = value,
            "path" => entry.1 = value,
            "isrelative" => entry.2 = value,
            _ => {}
        }
    }
    flush(&mut current);
    profiles
}

fn firefox_profiles(source: &Source, places: &Places) -> Vec<Profile> {
    let mut all: Vec<Profile> = Vec::new();
    for (index, root) in roots(source, places).into_iter().enumerate() {
        let declared = std::fs::read_to_string(root.join("profiles.ini"))
            .map(|ini| parse_profiles_ini(&ini))
            .unwrap_or_default();
        let has_database = |profile: &Profile| {
            let folder = if Path::new(&profile.id).is_absolute() {
                PathBuf::from(&profile.id)
            } else {
                root.join(&profile.id)
            };
            folder.join("cookies.sqlite").is_file()
        };
        let mut found: Vec<Profile> = declared.into_iter().filter(has_database).collect();
        // Declared profiles can be stale or never opened: look for the rest.
        if found.is_empty() {
            let (folder, prefix) = if places.os == Os::Linux {
                (root.clone(), "")
            } else {
                (root.join("Profiles"), "Profiles/")
            };
            found = subfolders(&folder)
                .into_iter()
                .map(|name| Profile {
                    id: format!("{prefix}{name}"),
                    name,
                })
                .filter(has_database)
                .collect();
        }
        for mut profile in found {
            // Profiles of the other folders are kept by their whole path.
            if index > 0 && !Path::new(&profile.id).is_absolute() {
                profile.id = root.join(&profile.id).to_string_lossy().into_owned();
            }
            if !all.iter().any(|known| known.id == profile.id) {
                all.push(profile);
            }
        }
    }
    all
}

fn is_uuid(text: &str) -> bool {
    let parts: Vec<&str> = text.split('-').collect();
    parts.iter().map(|part| part.len()).eq([8, 4, 4, 4, 12])
        && parts
            .iter()
            .all(|part| part.bytes().all(|b| b.is_ascii_hexdigit()))
}

fn safari_profiles(source: &Source, places: &Places) -> Vec<Profile> {
    let Some(root) = root(source, places) else {
        return Vec::new();
    };
    let library = root.parent().map(Path::to_path_buf).unwrap_or_default();
    let declared = safari_declared(&library.join("Safari/SafariTabs.db"));
    let default = declared.iter().find(|(_, id)| id == "DefaultProfile");
    let mut profiles = vec![Profile {
        id: ".".into(),
        name: match default {
            Some((title, _)) if !title.trim().is_empty() => title.trim().to_owned(),
            Some(_) => "Personal".into(),
            None => "Safari".into(),
        },
    }];
    let stores = library.join("WebKit/WebsiteDataStore");
    for (title, id) in declared.iter().filter(|(_, id)| is_uuid(id)) {
        profiles.push(Profile {
            id: stores
                .join(id.to_lowercase())
                .join("Cookies")
                .to_string_lossy()
                .into_owned(),
            name: if title.trim().is_empty() {
                id.clone()
            } else {
                title.trim().to_owned()
            },
        });
    }
    // Without its list, the profiles' own folders are what's left. With it,
    // deleted ones left on disk stay out.
    if declared.is_empty() {
        for name in subfolders(&stores).into_iter().filter(|name| is_uuid(name)) {
            let folder = stores.join(&name).join("Cookies");
            if folder.join("Cookies.binarycookies").is_file() {
                profiles.push(Profile {
                    id: folder.to_string_lossy().into_owned(),
                    name,
                });
            }
        }
    }
    profiles
}

/// Safari's own names for its profiles, read from a private copy.
fn safari_declared(path: &Path) -> Vec<(String, String)> {
    let Ok(copy) = super::snapshot::copy_database(path) else {
        return Vec::new();
    };
    let Ok(connection) = copy.open() else {
        return Vec::new();
    };
    let Ok(mut statement) = connection.prepare(
        "select coalesce(title, ''), external_uuid from bookmarks
        where parent = 0 and type = 1 and subtype = 2 and deleted = 0 order by order_index",
    ) else {
        return Vec::new();
    };
    statement
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
        .map(|rows| rows.flatten().collect())
        .unwrap_or_default()
}

/// Whether the browser has the profile's cookies open, so reading them now
/// would miss what it hasn't written yet. Safari writes its file whole.
pub fn is_running(source: &Source, places: &Places) -> bool {
    match source.engine {
        Engine::Safari => false,
        Engine::Chromium => root(source, places)
            .is_some_and(|root| chromium_lock_is_held(&root.join("SingletonLock"))),
        Engine::Firefox => profiles(source, places).iter().any(|profile| {
            profile_folder(source, places, &profile.id)
                .is_some_and(|folder| firefox_is_held(&folder))
        }),
    }
}

/// `SingletonLock` points to `<host>-<pid>`. One that can't be read, or of
/// another computer sharing this home, counts as held.
fn chromium_lock_is_held(lock: &Path) -> bool {
    let target = match std::fs::read_link(lock) {
        Ok(target) => target.to_string_lossy().into_owned(),
        Err(error) => return error.kind() != std::io::ErrorKind::NotFound,
    };
    let Some((host, pid)) = target.rsplit_once('-') else {
        return true;
    };
    if host != hostname() {
        return true;
    }
    pid.parse().map_or(true, is_alive)
}

/// Firefox's `lock` points to `<address>:+<pid>`, and `.parentlock` holds
/// a lock while it runs. Either one is enough.
fn firefox_is_held(folder: &Path) -> bool {
    if let Ok(target) = std::fs::read_link(folder.join("lock")) {
        let target = target.to_string_lossy();
        let pid = target
            .rsplit_once(':')
            .map(|(_, pid)| pid.trim_start_matches('+'));
        if pid.and_then(|pid| pid.parse().ok()).is_none_or(is_alive) {
            return true;
        }
    }
    let parent = folder.join(".parentlock");
    parent.is_file() && super::snapshot::is_locked(&parent).unwrap_or(false)
}

#[cfg(unix)]
fn is_alive(pid: i32) -> bool {
    if pid <= 0 {
        return true;
    }
    // SAFETY: signal 0 only checks that the process exists.
    let result = unsafe { libc::kill(pid, 0) };
    // Only "no such process" says it's gone: a refusal means it's there.
    result == 0 || std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH)
}

#[cfg(not(unix))]
fn is_alive(_pid: i32) -> bool {
    true
}

#[cfg(unix)]
fn hostname() -> String {
    let mut buffer = [0u8; 256];
    // SAFETY: the buffer is valid for its length.
    let result = unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len()) };
    if result != 0 {
        return String::new();
    }
    let end = buffer
        .iter()
        .position(|byte| *byte == 0)
        .unwrap_or(buffer.len());
    String::from_utf8_lossy(&buffer[..end]).into_owned()
}

#[cfg(not(unix))]
fn hostname() -> String {
    String::new()
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn places(home: &Path, os: Os) -> Places {
        Places {
            os,
            home: home.to_path_buf(),
            config: home.join(".config"),
            chrome_config: home.join(".config"),
        }
    }

    fn touch(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"").unwrap();
    }

    #[test]
    fn lists_chromium_profiles_from_local_state() {
        let home = tempfile::tempdir().unwrap();
        let places = places(home.path(), Os::Mac);
        let chrome = find("chrome").unwrap();
        let root = home
            .path()
            .join("Library/Application Support/Google/Chrome");
        touch(&root.join("Default/Network/Cookies"));
        touch(&root.join("Profile 1/Cookies"));
        touch(&root.join("Profile 2/Preferences"));
        std::fs::write(
            root.join("Local State"),
            r#"{"profile":{"info_cache":{"Default":{"name":"Work"},"Profile 1":{"name":" "},
                "Profile 2":{"name":"No cookies"},"../escape":{"name":"Out"}}}}"#,
        )
        .unwrap();
        let listed = profiles(chrome, &places);
        assert_eq!(
            listed,
            [
                Profile {
                    id: "Default".into(),
                    name: "Work".into()
                },
                Profile {
                    id: "Profile 1".into(),
                    name: "Profile 1".into()
                },
            ]
        );
        assert_eq!(
            database(chrome, &places, "Default"),
            Some(root.join("Default/Network/Cookies"))
        );
        assert_eq!(
            database(chrome, &places, "Profile 1"),
            Some(root.join("Profile 1/Cookies"))
        );
        assert!(profiles(find("arc").unwrap(), &places).is_empty());
    }

    #[test]
    fn finds_chromium_profiles_without_local_state() {
        let home = tempfile::tempdir().unwrap();
        let places = places(home.path(), Os::Linux);
        touch(
            &home
                .path()
                .join(".config/BraveSoftware/Brave-Browser/Default/Cookies"),
        );
        let listed = profiles(find("brave").unwrap(), &places);
        assert_eq!(listed.len(), 1);
        assert!(
            !is_supported(find("arc").unwrap(), &places),
            "Arc is only on macOS"
        );
        assert!(!is_supported(find("safari").unwrap(), &places));
    }

    #[test]
    fn reads_firefox_profiles_ini() {
        let ini = "[Install4F96D1932A9F858E]\nDefault=x.default\n\
            [Profile0]\nName=default-release\nIsRelative=1\nPath=abc.default-release\n\
            [Profile1]\nName=Elsewhere\nIsRelative=0\nPath=/data/ff\n\
            [Profile2]\nName=Escape\nIsRelative=1\nPath=../../etc\n\
            [Profile3]\nName=Bad\nIsRelative=0\nPath=relative\n\
            [General]\nPath=nope\n";
        assert_eq!(
            parse_profiles_ini(ini),
            [
                Profile {
                    id: "abc.default-release".into(),
                    name: "default-release".into()
                },
                Profile {
                    id: "/data/ff".into(),
                    name: "Elsewhere".into()
                },
            ]
        );
    }

    #[test]
    fn lists_firefox_profiles_of_every_folder() {
        let home = tempfile::tempdir().unwrap();
        let places = places(home.path(), Os::Linux);
        let main = home.path().join(".mozilla/firefox");
        std::fs::create_dir_all(&main).unwrap();
        std::fs::write(
            main.join("profiles.ini"),
            "[Profile0]\nName=Main\nPath=a.default\n",
        )
        .unwrap();
        touch(&main.join("a.default/cookies.sqlite"));
        let snap = home.path().join("snap/firefox/common/.mozilla/firefox");
        touch(&snap.join("b.default/cookies.sqlite"));
        let listed = profiles(find("firefox").unwrap(), &places);
        assert_eq!(listed[0].id, "a.default");
        assert_eq!(listed[1].id, snap.join("b.default").to_string_lossy());
        assert!(database(find("firefox").unwrap(), &places, &listed[1].id).is_some());
    }

    #[test]
    fn lists_safari_profiles_from_their_folders() {
        let home = tempfile::tempdir().unwrap();
        let places = places(home.path(), Os::Mac);
        let library = home
            .path()
            .join("Library/Containers/com.apple.Safari/Data/Library");
        touch(&library.join("Cookies/Cookies.binarycookies"));
        let uuid = "0a1b2c3d-0000-1111-2222-333344445555";
        touch(&library.join(format!(
            "WebKit/WebsiteDataStore/{uuid}/Cookies/Cookies.binarycookies"
        )));
        let safari = find("safari").unwrap();
        let listed = profiles(safari, &places);
        assert_eq!(listed[0].id, ".");
        assert_eq!(listed[1].name, uuid);
        assert!(database(safari, &places, ".").is_some());
        assert!(database(safari, &places, &listed[1].id).is_some());
    }

    #[test]
    fn tells_a_running_browser_from_a_stale_lock() {
        let folder = tempfile::tempdir().unwrap();
        let lock = folder.path().join("SingletonLock");
        assert!(!chromium_lock_is_held(&lock));
        let me = std::process::id();
        std::os::unix::fs::symlink(format!("{}-{me}", hostname()), &lock).unwrap();
        assert!(chromium_lock_is_held(&lock));
        std::fs::remove_file(&lock).unwrap();
        // No process has this pid: macOS and Linux stop well below it.
        std::os::unix::fs::symlink(format!("{}-{}", hostname(), i32::MAX - 1), &lock).unwrap();
        assert!(!chromium_lock_is_held(&lock));
        std::fs::remove_file(&lock).unwrap();
        std::os::unix::fs::symlink(format!("elsewhere-{me}"), &lock).unwrap();
        assert!(
            chromium_lock_is_held(&lock),
            "another computer's lock counts"
        );

        let profile = folder.path().join("profile");
        std::fs::create_dir(&profile).unwrap();
        assert!(!firefox_is_held(&profile));
        std::os::unix::fs::symlink(format!("127.0.0.1:+{me}"), profile.join("lock")).unwrap();
        assert!(firefox_is_held(&profile));
    }
}
