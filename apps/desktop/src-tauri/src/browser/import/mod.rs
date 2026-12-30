// Adapted from T3 Code (MIT), apps/desktop/src/preview/BrowserImport/BrowserImport.ts.
//! Imports the person's own cookies from another browser on this computer
//! into the built-in one, so the sites they're signed in to work there.
//!
//! Only rcode's main window can ask, on the person's click: these commands
//! aren't in the server's list, so no browser, device, guest, other computer
//! or agent reaches them. Cookie values and keys never leave this process:
//! they go from a private copy straight into the browser, and the window only
//! hears site names, counts and the sites' icons.

mod chromium;
mod cookie;
mod firefox;
mod icons;
mod keys;
mod safari;
mod snapshot;
mod sources;

use super::{BrowserState, PATIENCE, connection::lock};
use crate::{
    app::{AppHandle, State},
    server::local::running_server,
};
use cookie::{Cookie, Site, bare_host, site_of};
use keys::{KeySource, Keys};
use serde::Serialize;
use serde_json::{Value, json};
use sources::{Engine, Places, Source};
use std::{
    collections::{BTreeMap, BTreeSet, HashSet},
    future::Future,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::WebviewWindow;

/// How many cookies go to the browser in one command.
const BATCH: usize = 100;
/// How many sites a result names, the rest being counted.
const NAMED_SITES: usize = 20;
const MAIN_WINDOW: &str = "main";

/// Why an import can't go on. The window says what to do about each.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Blocked {
    UnsupportedPlatform,
    NotInstalled,
    BrowserRunning,
    NeedsFullDiskAccess,
    NeedsKeychainApproval,
    KeychainItemMissing,
    KeychainUnavailable,
    DatabaseLocked,
    UnknownFormat,
    UnknownSource,
    UnknownProfile,
    ReadFailed,
    /// rcode's own browser isn't running to take them.
    BrowserOff,
}

/// What was read of a profile for the chosen sites.
#[derive(Default, Debug)]
pub struct Read {
    pub cookies: Vec<Cookie>,
    /// Cookies that couldn't be decrypted or have no place in rcode's browser.
    pub skipped: usize,
    pub skipped_hosts: Vec<String>,
}

impl Read {
    fn unreadable(&mut self, host: &str) {
        self.skipped += 1;
        let host = bare_host(host);
        if !self.skipped_hosts.iter().any(|known| known == host) {
            self.skipped_hosts.push(host.to_owned());
        }
    }
}

/// The columns of a table, to read the versions browsers have had.
fn columns(connection: &rusqlite::Connection, table: &str) -> Result<HashSet<String>, Blocked> {
    let mut statement = connection
        .prepare(&format!("pragma table_info({table})"))
        .map_err(|_| Blocked::UnknownFormat)?;
    let names = statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|_| Blocked::UnknownFormat)?
        .collect::<Result<HashSet<_>, _>>()
        .map_err(|_| Blocked::UnknownFormat)?;
    if names.is_empty() {
        return Err(Blocked::UnknownFormat);
    }
    Ok(names)
}

fn now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |elapsed| elapsed.as_secs_f64())
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct ProfileView {
    id: String,
    name: String,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SourceView {
    id: &'static str,
    name: &'static str,
    profiles: Vec<ProfileView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unavailable: Option<Blocked>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SitesOutcome {
    Sites { sites: Vec<Site>, total: usize },
    Blocked { reason: Blocked },
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ImportOutcome {
    Imported {
        imported: usize,
        /// Those that end when the browser closes, among the imported.
        temporary: usize,
        skipped: usize,
        skipped_sites: Vec<String>,
    },
    Blocked {
        reason: Blocked,
    },
}

/// Why a browser can't be imported from now, if it can't.
fn unavailable(source: &Source, places: &Places) -> Option<Blocked> {
    if !sources::is_supported(source, places) {
        return Some(Blocked::UnsupportedPlatform);
    }
    let profiles = sources::profiles(source, places);
    if !profiles
        .iter()
        .any(|profile| sources::database(source, places, &profile.id).is_some())
    {
        return Some(Blocked::NotInstalled);
    }
    if sources::is_running(source, places) {
        return Some(Blocked::BrowserRunning);
    }
    // Without Full Disk Access, macOS still says Safari's file is there.
    if source.engine == Engine::Safari
        && let Some(jar) = sources::database(source, places, ".")
        && let Err(error) = std::fs::File::open(jar)
        && snapshot::denied(&error) == Blocked::NeedsFullDiskAccess
    {
        return Some(Blocked::NeedsFullDiskAccess);
    }
    None
}

pub fn list(places: &Places) -> Vec<SourceView> {
    sources::SOURCES
        .iter()
        .map(|source| {
            let unavailable = unavailable(source, places);
            let profiles = if unavailable.is_none() {
                sources::profiles(source, places)
                    .into_iter()
                    .map(|profile| ProfileView {
                        id: profile.id,
                        name: profile.name,
                    })
                    .collect()
            } else {
                Vec::new()
            };
            SourceView {
                id: source.id,
                name: source.name,
                profiles,
                unavailable,
            }
        })
        .collect()
}

/// The browser and database the window asked for. The profile must be one
/// of those listed, so the window can't point anywhere else.
fn resolve(
    places: &Places,
    source: &str,
    profile: &str,
) -> Result<(&'static Source, std::path::PathBuf), Blocked> {
    let source = sources::find(source).ok_or(Blocked::UnknownSource)?;
    if let Some(blocked) = unavailable(source, places) {
        return Err(blocked);
    }
    let listed = sources::profiles(source, places);
    if !listed.iter().any(|known| known.id == profile) {
        return Err(Blocked::UnknownProfile);
    }
    let database = sources::database(source, places, profile).ok_or(Blocked::UnknownProfile)?;
    Ok((source, database))
}

/// The sites of a profile's cookies, which needs no key.
pub fn sites(places: &Places, source: &str, profile: &str) -> Result<Vec<Site>, Blocked> {
    let (source, database) = resolve(places, source, profile)?;
    let now = now();
    match source.engine {
        Engine::Safari => {
            let cookies = safari::parse(&snapshot::read_file(&database)?)?;
            Ok(cookie::sites(safari::entries(&cookies), now))
        }
        Engine::Chromium => {
            let copy = snapshot::copy_database(&database)?;
            let rows = chromium::rows(&copy.open()?)?;
            Ok(cookie::sites(rows.entries(), now))
        }
        Engine::Firefox => {
            let copy = snapshot::copy_database(&database)?;
            let rows = firefox::rows(&copy.open()?)?;
            Ok(cookie::sites(rows.entries(), now))
        }
    }
}

/// Reads the cookies of the chosen sites, decrypted. `read_keys` asks the
/// system for a Chromium browser's key, only once the rest is known to work.
pub fn read(
    places: &Places,
    source: &str,
    profile: &str,
    chosen: &BTreeSet<String>,
    read_keys: impl FnOnce(&KeySource) -> Result<Keys, Blocked>,
    now: f64,
) -> Result<Read, Blocked> {
    let (source, database) = resolve(places, source, profile)?;
    let wanted = |host: &str| chosen.contains(&site_of(host));
    match source.engine {
        Engine::Safari => {
            let cookies = safari::parse(&snapshot::read_file(&database)?)?;
            Ok(safari::chosen(cookies, wanted, now))
        }
        Engine::Firefox => {
            let copy = snapshot::copy_database(&database)?;
            let rows = firefox::rows(&copy.open()?)?;
            Ok(firefox::cookies(rows, wanted, now))
        }
        Engine::Chromium => {
            let copy = snapshot::copy_database(&database)?;
            let rows = chromium::rows(&copy.open()?)?;
            let key = source.key().ok_or(Blocked::UnsupportedPlatform)?;
            let keys = read_keys(key)?;
            chromium::decrypt(rows, &keys, places.os == sources::Os::Mac, wanted, now)
        }
    }
}

/// Gives the cookies to the browser in batches. A batch it refuses goes again
/// one cookie at a time, so one bad cookie doesn't cost the rest.
pub async fn write<F, Fut>(read: Read, mut set: F) -> ImportOutcome
where
    F: FnMut(Vec<Value>) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let mut imported = 0;
    let mut temporary = 0;
    let mut skipped = read.skipped;
    let mut sites: BTreeSet<String> = read
        .skipped_hosts
        .iter()
        .map(|host| site_of(host))
        .collect();
    for batch in read.cookies.chunks(BATCH) {
        let params: Vec<Value> = batch.iter().map(Cookie::to_param).collect();
        if set(params.clone()).await.is_ok() {
            imported += batch.len();
            temporary += batch.iter().filter(|one| one.expires.is_none()).count();
            continue;
        }
        for (cookie, param) in batch.iter().zip(params) {
            if set(vec![param]).await.is_ok() {
                imported += 1;
                temporary += usize::from(cookie.expires.is_none());
            } else {
                skipped += 1;
                sites.insert(cookie.site());
            }
        }
    }
    ImportOutcome::Imported {
        imported,
        temporary,
        skipped,
        skipped_sites: sites.into_iter().take(NAMED_SITES).collect(),
    }
}

/// Refuses every window but the main one, like a chat's own or the small
/// one over other apps.
fn check_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == MAIN_WINDOW {
        Ok(())
    } else {
        Err("Only rcode’s main window can import sign-ins.".into())
    }
}

/// With a server, the browser runs there: this app has none to give cookies
/// to, and can't delete a profile the server's browser is using.
async fn check_owner(app: &AppHandle) -> Result<(), String> {
    let app = app.clone();
    if blocking(move || running_server(app.path())).await?.is_some() {
        return Err("rcode’s server runs the built-in browser, so its sign-ins can’t be changed from here. Turn the server off in Settings → Remote access first.".into());
    }
    Ok(())
}

/// One import at a time, so two clicks can't ask for the keychain twice.
static IMPORTING: AtomicBool = AtomicBool::new(false);

struct Turn;

impl Turn {
    fn take() -> Result<Self, String> {
        IMPORTING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Turn)
            .map_err(|_| "An import is already running.".into())
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        IMPORTING.store(false, Ordering::Release);
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The import stopped unexpectedly.".to_owned())
}

/// The browsers on this computer, with their profiles, or why each can't be
/// imported from.
#[tauri::command]
pub async fn browser_import_sources(window: WebviewWindow) -> Result<Vec<SourceView>, String> {
    check_window(&window)?;
    blocking(|| list(&Places::here())).await
}

/// The sites a profile has cookies for, with how many each.
#[tauri::command]
pub async fn browser_import_sites(
    window: WebviewWindow,
    source: String,
    profile: String,
) -> Result<SitesOutcome, String> {
    check_window(&window)?;
    let found = blocking(move || sites(&Places::here(), &source, &profile)).await?;
    Ok(match found {
        Ok(sites) => SitesOutcome::Sites {
            total: sites.iter().map(|site| site.cookies).sum(),
            sites,
        },
        Err(reason) => SitesOutcome::Blocked { reason },
    })
}

/// The icons the same browser keeps of those sites. One that can't be read
/// has none, since the list works without it.
#[tauri::command]
pub async fn browser_import_icons(
    window: WebviewWindow,
    source: String,
    profile: String,
    sites: HashSet<String>,
) -> Result<BTreeMap<String, String>, String> {
    check_window(&window)?;
    blocking(move || icons::read(&Places::here(), &source, &profile, &sites).unwrap_or_default())
        .await
}

/// Imports the chosen sites' cookies into the running browser.
#[tauri::command]
pub async fn import_browser_cookies(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, BrowserState>,
    source: String,
    profile: String,
    sites: Vec<String>,
) -> Result<ImportOutcome, String> {
    check_window(&window)?;
    check_owner(&app).await?;
    let _turn = Turn::take()?;
    let chosen: BTreeSet<String> = sites.into_iter().collect();
    if chosen.is_empty() {
        return Err("Choose at least one site.".into());
    }
    let Ok(browser) = state.get() else {
        return Ok(ImportOutcome::Blocked {
            reason: Blocked::BrowserOff,
        });
    };
    let read = blocking(move || {
        read(
            &Places::here(),
            &source,
            &profile,
            &chosen,
            keys::read,
            now(),
        )
    })
    .await?;
    let read = match read {
        Ok(read) => read,
        Err(reason) => return Ok(ImportOutcome::Blocked { reason }),
    };
    let outcome = write(read, |cookies| {
        let browser = std::sync::Arc::clone(&browser);
        async move {
            browser
                .call(
                    None,
                    "Storage.setCookies",
                    json!({ "cookies": cookies }),
                    PATIENCE,
                )
                .await
                .map(drop)
        }
    })
    .await;
    if browser.has_ended() {
        return Ok(ImportOutcome::Blocked {
            reason: Blocked::BrowserOff,
        });
    }
    Ok(outcome)
}

/// Signs the built-in browser out of everything: ends it and deletes its
/// profile, so cookies, site storage and caches go together. Pages open
/// again when they're looked at.
#[tauri::command]
pub async fn clear_browser_sign_ins(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    check_window(&window)?;
    check_owner(&app).await?;
    let _turn = Turn::take()?;
    blocking(move || {
        let state = app.state::<BrowserState>();
        // Held until it's gone, so nothing starts it in between.
        let _starting = lock(&state.starting);
        state.stop();
        let profile = app.path().data.join("browser").join("profile");
        remove_profile(&profile)
    })
    .await?
}

/// Deletes it all. A browser that is slow to end can still write in it for a
/// moment, which stops a delete halfway, so it's tried for a while.
fn remove_profile(profile: &Path) -> Result<(), String> {
    const TRIES: u32 = 20;
    for tries in 1.. {
        match std::fs::remove_dir_all(profile) {
            Ok(()) => return Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound && !profile.exists() => {
                return Ok(());
            }
            Err(_) if tries < TRIES => std::thread::sleep(std::time::Duration::from_millis(100)),
            Err(_) => break,
        }
    }
    Err("Some of the browser’s sign-ins couldn’t be deleted. Try again.".into())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::browser::import::{
        chromium::tests::{add, encrypt, jar},
        cookie::Secret,
        keys::mac_keys,
        sources::{Os, tests::places},
    };
    use std::sync::{Arc, Mutex};

    fn chrome_profile(home: &Path) -> std::path::PathBuf {
        let root = home.join("Library/Application Support/Google/Chrome");
        std::fs::create_dir_all(root.join("Default/Network")).unwrap();
        std::fs::write(
            root.join("Local State"),
            r#"{"profile":{"info_cache":{"Default":{"name":"Person"}}}}"#,
        )
        .unwrap();
        root.join("Default/Network/Cookies")
    }

    #[test]
    fn lists_what_can_be_imported_and_why_not() {
        let home = tempfile::tempdir().unwrap();
        let places = places(home.path(), Os::Mac);
        let database = chrome_profile(home.path());
        drop(jar(&database, 24));
        let listed = list(&places);
        let chrome = listed.iter().find(|source| source.id == "chrome").unwrap();
        assert_eq!(chrome.unavailable, None);
        assert_eq!(
            chrome.profiles,
            [ProfileView {
                id: "Default".into(),
                name: "Person".into()
            }]
        );
        let edge = listed.iter().find(|source| source.id == "edge").unwrap();
        assert_eq!(edge.unavailable, Some(Blocked::NotInstalled));
        assert!(edge.profiles.is_empty());

        let me = std::process::id();
        let lock = home
            .path()
            .join("Library/Application Support/Google/Chrome/SingletonLock");
        std::os::unix::fs::symlink(format!("{}-{me}", sources_hostname()), &lock).unwrap();
        let chrome = list(&places)
            .into_iter()
            .find(|source| source.id == "chrome")
            .unwrap();
        assert_eq!(chrome.unavailable, Some(Blocked::BrowserRunning));

        let linux = list(&sources::tests::places(home.path(), Os::Linux));
        let arc = linux.iter().find(|source| source.id == "arc").unwrap();
        assert_eq!(arc.unavailable, Some(Blocked::UnsupportedPlatform));
    }

    fn sources_hostname() -> String {
        let mut buffer = [0u8; 256];
        // SAFETY: the buffer is valid for its length.
        unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len()) };
        let end = buffer.iter().position(|byte| *byte == 0).unwrap();
        String::from_utf8_lossy(&buffer[..end]).into_owned()
    }

    #[test]
    fn lists_sites_without_a_key_and_reads_only_the_chosen_ones() {
        let home = tempfile::tempdir().unwrap();
        let places = places(home.path(), Os::Mac);
        let database = chrome_profile(home.path());
        let keys = mac_keys("made up");
        let key = keys.v10.as_ref().unwrap();
        let connection = jar(&database, 20);
        add(
            &connection,
            ".github.com",
            "user_session",
            &encrypt("v10", b"VALUE-1", key),
            0,
            "",
        );
        add(
            &connection,
            "github.com",
            "_gh_sess",
            &encrypt("v10", b"VALUE-2", key),
            0,
            "",
        );
        add(
            &connection,
            "mail.example.org",
            "m",
            &encrypt("v10", b"ex", key),
            0,
            "",
        );
        drop(connection);
        let before = std::fs::read(&database).unwrap();

        let listed = sites(&places, "chrome", "Default").unwrap();
        assert_eq!(
            listed[0],
            Site {
                site: "github.com".into(),
                cookies: 2
            }
        );
        assert_eq!(
            listed[1],
            Site {
                site: "example.org".into(),
                cookies: 1
            }
        );
        assert_eq!(
            serde_json::to_value(&listed)
                .unwrap()
                .to_string()
                .contains("VALUE"),
            false,
            "no value reaches the window"
        );

        let asked = Mutex::new(Vec::new());
        let chosen = BTreeSet::from(["github.com".to_owned()]);
        let read = read(
            &places,
            "chrome",
            "Default",
            &chosen,
            |source| {
                asked.lock().unwrap().push(source.keychain_service);
                Ok(mac_keys("made up"))
            },
            0.0,
        )
        .unwrap();
        assert_eq!(*asked.lock().unwrap(), ["Chrome Safe Storage"]);
        let values: Vec<_> = read
            .cookies
            .iter()
            .map(|cookie| cookie.value.clone())
            .collect();
        assert_eq!(values, [Secret("VALUE-1".into()), Secret("VALUE-2".into())]);
        assert_eq!(
            std::fs::read(&database).unwrap(),
            before,
            "the source is only read"
        );
    }

    #[test]
    fn refuses_what_wasnt_listed_and_says_why_it_stopped() {
        let home = tempfile::tempdir().unwrap();
        let places = places(home.path(), Os::Mac);
        let database = chrome_profile(home.path());
        drop(jar(&database, 24));
        let none = BTreeSet::new();
        let no_keys = |_: &KeySource| -> Result<Keys, Blocked> { unreachable!() };
        assert!(matches!(
            read(&places, "chrome", "../../.ssh", &none, no_keys, 0.0),
            Err(Blocked::UnknownProfile)
        ));
        assert!(matches!(
            read(&places, "netscape", "Default", &none, no_keys, 0.0),
            Err(Blocked::UnknownSource)
        ));
        for refusal in [Blocked::NeedsKeychainApproval, Blocked::KeychainItemMissing] {
            let result = read(&places, "chrome", "Default", &none, |_| Err(refusal), 0.0);
            assert_eq!(result.unwrap_err(), refusal);
        }
        std::fs::write(&database, b"not a database at all, just bytes that go on").unwrap();
        assert_eq!(
            sites(&places, "chrome", "Default").unwrap_err(),
            Blocked::UnknownFormat
        );
    }

    #[test]
    fn imports_firefox_and_safari_too() {
        let home = tempfile::tempdir().unwrap();
        let places = places(home.path(), Os::Mac);
        let profile = home
            .path()
            .join("Library/Application Support/Firefox/Profiles/x.default");
        std::fs::create_dir_all(&profile).unwrap();
        let connection = firefox::tests::jar(&profile.join("cookies.sqlite"), 16);
        firefox::tests::add(&connection, ".a.com", "f", 0, "");
        drop(connection);
        let listed = sites(&places, "firefox", "Profiles/x.default").unwrap();
        assert_eq!(
            listed,
            [Site {
                site: "a.com".into(),
                cookies: 1
            }]
        );

        let cookies = home
            .path()
            .join("Library/Containers/com.apple.Safari/Data/Library/Cookies");
        std::fs::create_dir_all(&cookies).unwrap();
        let file = safari::tests::binary(&[safari::tests::Made {
            host: ".b.com",
            name: "s",
            value: "v",
            flags: 1,
            expiry: 0.0,
        }]);
        std::fs::write(cookies.join("Cookies.binarycookies"), file).unwrap();
        let chosen = BTreeSet::from(["b.com".to_owned()]);
        let read = read(&places, "safari", ".", &chosen, |_| unreachable!(), 0.0).unwrap();
        assert_eq!(read.cookies.len(), 1);
    }

    #[tokio::test]
    async fn counts_what_the_browser_refuses() {
        let mut read = Read::default();
        read.unreadable("locked.dev");
        for index in 0..150 {
            read.cookies
                .push(cookie::cookie(".ok.com", &format!("c{index}")));
        }
        read.cookies[0].expires = Some(1_900_000_000.0);
        read.cookies.push(cookie::cookie("sub.refused.com", "bad"));
        let calls = Arc::new(Mutex::new(Vec::new()));
        let outcome = write(read, |batch: Vec<Value>| {
            let calls = Arc::clone(&calls);
            async move {
                calls.lock().unwrap().push(batch.len());
                if batch.iter().any(|cookie| cookie["name"] == "bad") {
                    Err("refused".into())
                } else {
                    Ok(())
                }
            }
        })
        .await;
        assert_eq!(
            outcome,
            ImportOutcome::Imported {
                imported: 150,
                temporary: 149,
                skipped: 2,
                skipped_sites: vec!["locked.dev".into(), "refused.com".into()],
            }
        );
        let calls = calls.lock().unwrap();
        assert_eq!(calls[..2], [100, 51], "batches first");
        assert_eq!(calls.len(), 2 + 51, "then one at a time");
    }

    #[test]
    fn deletes_a_profile_and_takes_a_missing_one() {
        let folder = tempfile::tempdir().unwrap();
        let profile = folder.path().join("profile");
        std::fs::create_dir_all(profile.join("Default")).unwrap();
        std::fs::write(profile.join("Default/Cookies"), b"x").unwrap();
        remove_profile(&profile).unwrap();
        assert!(!profile.exists());
        remove_profile(&profile).unwrap();
    }

    #[test]
    fn deletes_a_profile_something_still_writes_in() {
        let folder = tempfile::tempdir().unwrap();
        let profile = folder.path().join("profile");
        std::fs::create_dir_all(&profile).unwrap();
        let writes = profile.clone();
        let browser = std::thread::spawn(move || {
            for index in 0..300 {
                let _ = std::fs::write(writes.join(format!("{index}")), b"x");
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
        });
        remove_profile(&profile).unwrap();
        browser.join().unwrap();
        assert!(!profile.exists());
    }

    #[test]
    fn only_one_import_runs_at_once() {
        let first = Turn::take().unwrap();
        assert!(Turn::take().is_err());
        drop(first);
        assert!(Turn::take().is_ok());
    }

    #[test]
    fn the_window_only_hears_names_and_counts() {
        let outcome = ImportOutcome::Imported {
            imported: 3,
            temporary: 2,
            skipped: 1,
            skipped_sites: vec!["a.com".into()],
        };
        assert_eq!(
            serde_json::to_value(outcome).unwrap(),
            json!({
                "kind": "imported", "imported": 3, "temporary": 2, "skipped": 1,
                "skippedSites": ["a.com"],
            })
        );
        let blocked = SitesOutcome::Blocked {
            reason: Blocked::NeedsFullDiskAccess,
        };
        assert_eq!(
            serde_json::to_value(blocked).unwrap(),
            json!({ "kind": "blocked", "reason": "needsFullDiskAccess" })
        );
    }
}
