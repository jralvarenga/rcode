//! Cloudflare's `cloudflared`, which runs the tunnel: one that is installed
//! here and new enough, or the pinned release, downloaded when T3 Connect is
//! turned on and never run before its checksum is checked.
//!
//! Adapted from T3 Code's `packages/shared/src/relayClient.ts` (MIT).
use crate::{
    app::async_runtime::spawn_blocking,
    cli::{
        environment::{self, Environment, executable},
        process,
    },
};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::AtomicBool,
    time::Duration,
};

pub const PINNED: &str = "2026.12.2";
/// Older ones lack options rcode uses, or certificates the edge needs.
const OLDEST: Version = (2026, 10, 3);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(10 * 60);
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
/// An antivirus can hold the first run of a new program for a while.
const FIRST_RUN_TIMEOUT: Duration = Duration::from_secs(120);
/// Several times what a release weighs.
const LARGEST_DOWNLOAD: usize = 200 * 1024 * 1024;

type Version = (u32, u32, u32);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Release {
    pub url: String,
    pub sha256: String,
    /// Whether it's a `.tgz` with the program in it, or the program itself.
    pub is_archive: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum InstallError {
    Unsupported,
    Download,
    /// What arrived isn't the release rcode knows. It was thrown away.
    Checksum,
    Broken,
    Write(String),
}

impl InstallError {
    pub fn describe(&self) -> String {
        match self {
            Self::Unsupported => {
                "Cloudflare has no tunnel program for this computer. Install cloudflared yourself and try again.".into()
            }
            Self::Download => "Cloudflare's tunnel program couldn't be downloaded.".into(),
            Self::Checksum => {
                "The tunnel program that arrived isn't the one Cloudflare published, so rcode didn't use it.".into()
            }
            Self::Broken => "Cloudflare's tunnel program doesn't run on this computer.".into(),
            Self::Write(error) => format!("The tunnel program couldn't be saved: {error}"),
        }
    }

    /// Whether trying again later can help.
    pub fn is_passing(&self) -> bool {
        matches!(self, Self::Download)
    }
}

/// The pinned release for this computer. The checksums are T3 Code's.
pub fn release() -> Option<Release> {
    let (name, sha256) = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => (
            "darwin-arm64.tgz",
            "9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3",
        ),
        ("macos", "x86_64") => (
            "darwin-amd64.tgz",
            "f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97",
        ),
        ("linux", "aarch64") => (
            "linux-arm64",
            "4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947",
        ),
        ("linux", "x86_64") => (
            "linux-amd64",
            "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2",
        ),
        // Windows on ARM runs the other one.
        ("windows", _) => (
            "windows-amd64.exe",
            "6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264",
        ),
        _ => return None,
    };
    Some(Release {
        url: format!(
            "https://github.com/cloudflare/cloudflared/releases/download/{PINNED}/cloudflared-{name}"
        ),
        sha256: sha256.into(),
        is_archive: name.ends_with(".tgz"),
    })
}

fn program_name() -> &'static str {
    if cfg!(windows) {
        "cloudflared.exe"
    } else {
        "cloudflared"
    }
}

fn pinned_path(folder: &Path) -> PathBuf {
    folder.join(PINNED).join(program_name())
}

/// Finds one to run, or gets the pinned release into `folder`.
pub async fn get(folder: &Path) -> Result<PathBuf, InstallError> {
    let place = folder.to_owned();
    let found = spawn_blocking(move || find(&place, &environment::get(false)))
        .await
        .map_err(|_| InstallError::Broken)?;
    match found {
        Some(path) => Ok(path),
        None => install(folder, &release().ok_or(InstallError::Unsupported)?).await,
    }
}

fn find(folder: &Path, environment: &Environment) -> Option<PathBuf> {
    let pinned = pinned_path(folder);
    if executable(&pinned) && version(&pinned, PROBE_TIMEOUT) == read_version(PINNED) {
        return Some(pinned);
    }
    environment
        .resolve_all(program_name())
        .find(|path| version(path, PROBE_TIMEOUT).is_some_and(|version| version >= OLDEST))
}

/// Asks a program which version it is.
fn version(path: &Path, limit: Duration) -> Option<Version> {
    let mut command = Command::new(path);
    // cloudflared doesn't start when this names a setting its Go no longer has.
    command.arg("version").env("GODEBUG", "");
    let answer = process::run(command, limit, &AtomicBool::new(false), None, |_, _, _| {
        false
    })?;
    answer.success().then(|| read_version(&answer.text()))?
}

fn read_version(text: &str) -> Option<Version> {
    text.split(|letter: char| !letter.is_ascii_digit() && letter != '.')
        .find_map(|word| {
            let mut parts = word.trim_matches('.').split('.');
            let year = parts.next().filter(|year| year.len() == 4)?.parse().ok()?;
            let version = (
                year,
                parts.next()?.parse().ok()?,
                parts.next()?.parse().ok()?,
            );
            parts.next().is_none().then_some(version)
        })
}

async fn install(folder: &Path, release: &Release) -> Result<PathBuf, InstallError> {
    let bytes = tokio::time::timeout(DOWNLOAD_TIMEOUT, download(&release.url))
        .await
        .ok()
        .flatten()
        .ok_or(InstallError::Download)?;
    let (folder, release) = (folder.to_owned(), release.clone());
    spawn_blocking(move || {
        let path = unpack(&folder, &release, &bytes)?;
        if version(&path, FIRST_RUN_TIMEOUT).is_none() {
            let _ = fs::remove_file(&path);
            return Err(InstallError::Broken);
        }
        Ok(path)
    })
    .await
    .map_err(|_| InstallError::Broken)?
}

/// GitHub answers with a redirect to where its files are. Nothing secret goes
/// along, and the checksum says whether the right file came.
async fn download(url: &str) -> Option<Vec<u8>> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .ok()?;
    let mut answer = client.get(url).send().await.ok()?;
    if !answer.status().is_success() {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = answer.chunk().await.ok()? {
        if bytes.len() + chunk.len() > LARGEST_DOWNLOAD {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some(bytes)
}

/// Checks what was downloaded and puts the program in its place at once, so a
/// half-written one is never found there.
fn unpack(folder: &Path, release: &Release, bytes: &[u8]) -> Result<PathBuf, InstallError> {
    let sum: String = Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if sum != release.sha256 {
        return Err(InstallError::Checksum);
    }
    let failed = |error: std::io::Error| InstallError::Write(error.to_string());
    let path = pinned_path(folder);
    let place = path.parent().unwrap_or(folder);
    fs::create_dir_all(place).map_err(failed)?;
    let work = tempfile::tempdir_in(place).map_err(failed)?;
    let program = work.path().join(program_name());
    if release.is_archive {
        let archive = work.path().join("release.tgz");
        fs::write(&archive, bytes).map_err(failed)?;
        let mut tar = Command::new("/usr/bin/tar");
        // Only the one file it should have.
        tar.arg("-xzf")
            .arg(&archive)
            .arg("-C")
            .arg(work.path())
            .arg(program_name());
        let result = process::run(
            tar,
            PROBE_TIMEOUT,
            &AtomicBool::new(false),
            None,
            |_, _, _| false,
        );
        if !result.is_some_and(|result| result.success()) {
            return Err(InstallError::Broken);
        }
    } else {
        let mut file = fs::File::create(&program).map_err(failed)?;
        file.write_all(bytes).map_err(failed)?;
        file.sync_all().map_err(failed)?;
    }
    if !program.symlink_metadata().is_ok_and(|file| file.is_file()) {
        return Err(InstallError::Broken);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).map_err(failed)?;
    }
    fs::rename(&program, &path).map_err(failed)?;
    Ok(path)
}

/// Removes the releases earlier versions of rcode used.
pub fn prune(folder: &Path) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let old = name.to_str().and_then(read_version);
        if old.is_some() && old < read_version(PINNED) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn program(path: &Path, version: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let script = format!("#!/bin/sh\necho 'cloudflared version {version} (built then)'\n");
        fs::write(path, script).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn fake_release(bytes: &[u8]) -> Release {
        Release {
            url: String::new(),
            sha256: Sha256::digest(bytes)
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect(),
            is_archive: false,
        }
    }

    #[test]
    fn reads_the_version_a_program_says() {
        let text = "cloudflared version 2026.12.2 (built 2026-12-10-1200 UTC)";
        assert_eq!(read_version(text), Some((2026, 12, 2)));
        assert_eq!(read_version("version 1.2.3"), None);
        assert_eq!(read_version(""), None);
        assert!(read_version("2026.9.9") < Some(OLDEST));
    }

    #[test]
    fn finds_one_that_is_new_enough() {
        let folder = tempfile::tempdir().unwrap();
        let home = tempfile::tempdir().unwrap();
        let tools = folder.path().join("tools");
        let environment = Environment::fixture(home.path());
        assert!(find(&tools, &environment).is_none());
        let own = home.path().join("cloudflared");
        program(&own, "2026.9.1");
        assert!(find(&tools, &environment).is_none());
        program(&own, "2026.10.3");
        assert_eq!(find(&tools, &environment), Some(own));
        // The pinned one goes first, unless it says it's another.
        let pinned = pinned_path(&tools);
        program(&pinned, PINNED);
        assert_eq!(find(&tools, &environment), Some(pinned.clone()));
        program(&pinned, "2026.11.0");
        assert_ne!(find(&tools, &environment), Some(pinned));
    }

    #[test]
    fn never_keeps_what_isnt_the_release() {
        let folder = tempfile::tempdir().unwrap();
        let release = fake_release(b"right");
        assert_eq!(
            unpack(folder.path(), &release, b"wrong"),
            Err(InstallError::Checksum)
        );
        assert!(fs::read_dir(folder.path()).unwrap().next().is_none());
        let path = unpack(folder.path(), &release, b"right").unwrap();
        assert!(executable(&path));
        assert_eq!(fs::read(path).unwrap(), b"right");
    }

    #[test]
    fn removes_only_older_releases() {
        let folder = tempfile::tempdir().unwrap();
        for name in ["2026.10.3", PINNED, "2027.1.0", "other"] {
            fs::create_dir(folder.path().join(name)).unwrap();
        }
        prune(folder.path());
        let mut left: Vec<_> = fs::read_dir(folder.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(left, [PINNED, "2027.1.0", "other"]);
    }

    /// Downloads the real release, checks it and asks its version. It never
    /// starts a tunnel.
    #[tokio::test]
    #[ignore = "downloads cloudflared"]
    async fn live_cloudflared_installs() {
        let folder = tempfile::tempdir().unwrap();
        let path = install(folder.path(), &release().unwrap()).await.unwrap();
        assert_eq!(version(&path, PROBE_TIMEOUT), read_version(PINNED));
    }
}
