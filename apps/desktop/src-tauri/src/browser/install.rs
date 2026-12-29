//! Gets the browser the first time it's needed: the Chrome for Testing headless
//! shell T3 Code pins, downloaded from Google and checked before it's unpacked.
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};

// Update the version, sizes and hashes together, from T3 Code's
// `PreviewBrowser.ts` or from the zips listed at
// https://googlechromelabs.github.io/chrome-for-testing/known-good-versions-with-downloads.json
const VERSION: &str = "159.0.8154.112";
const PROGRAM: &str = "chrome-headless-shell";
/// How the folder of a download in progress starts.
const UNFINISHED: &str = ".install-";

struct Release {
    platform: &'static str,
    bytes: u64,
    sha256: &'static str,
}

/// The build for this computer, or `None` where the browser isn't supported.
fn release() -> Option<Release> {
    let (platform, bytes, sha256) = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => (
            "mac-arm64",
            105_866_992,
            "8f64b835cbc04ab0a6f6cf014fcf5b1acd97bc386045e96d5e3d8fddc9714a54",
        ),
        ("macos", "x86_64") => (
            "mac-x64",
            112_225_692,
            "07deeee4d25bd2e561f7c5c215dd777e0d691f2088956f73d473323a8d3075a8",
        ),
        ("linux", "x86_64") => (
            "linux64",
            131_970_436,
            "698e182d4e1144476a76e1453057a7cd8b4a5532270ff8813942df620b02a802",
        ),
        ("linux", "aarch64") => (
            "linux-arm64",
            130_065_932,
            "c9133d3f2ab193c266b6b5611e65d30813c8168896e15d00440df4030757bd00",
        ),
        _ => return None,
    };
    Some(Release {
        platform,
        bytes,
        sha256,
    })
}

/// Finds the browser under `root`, downloading it when it isn't there.
/// `progress` hears how much of it arrived.
pub fn ensure(root: &Path, progress: impl FnMut(u64, u64)) -> Result<PathBuf, String> {
    let release = release().ok_or("The built-in browser isn't available on this system yet.")?;
    let folder = root.join(VERSION);
    let program = folder.join(PROGRAM);
    if program.is_file() {
        return Ok(program);
    }
    fs::create_dir_all(root).map_err(save_error)?;
    remove_unfinished(root);
    // Next to where it goes, so putting it in place is one rename.
    let staging = tempfile::Builder::new()
        .prefix(UNFINISHED)
        .tempdir_in(root)
        .map_err(save_error)?;
    let archive = staging.path().join("browser.zip");
    download(&release, &archive, progress)?;
    let unpacked = staging.path().join("browser");
    unpack(&archive, release.platform, &unpacked)?;
    if !unpacked.join(PROGRAM).is_file() {
        return Err("The browser's download is missing its program.".into());
    }
    let _ = fs::remove_dir_all(&folder);
    fs::rename(&unpacked, &folder).map_err(save_error)?;
    remove_others(root);
    Ok(program)
}

fn save_error(error: io::Error) -> String {
    format!("The browser couldn't be saved. {error}")
}

/// What a download left when rcode quit during it. Only one runs at a time.
fn remove_unfinished(root: &Path) {
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(UNFINISHED) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// Older versions are of no use once a new one works.
fn remove_others(root: &Path) {
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name != VERSION && !name.starts_with('.') {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

fn download(
    release: &Release,
    target: &Path,
    mut progress: impl FnMut(u64, u64),
) -> Result<(), String> {
    let platform = release.platform;
    let url = format!(
        "https://storage.googleapis.com/chrome-for-testing-public/{VERSION}/{platform}/{PROGRAM}-{platform}.zip"
    );
    let failed = |error: String| format!("The browser couldn't be downloaded. {error}");
    let mut response = reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(15 * 60))
        .build()
        .and_then(|client| client.get(url).send())
        .and_then(reqwest::blocking::Response::error_for_status)
        .map_err(|error| failed(error.to_string()))?;
    let mut file = File::create_new(target).map_err(save_error)?;
    let mut hash = Sha256::new();
    let mut received = 0;
    let mut told = 0;
    let mut buffer = vec![0; 256 * 1024];
    progress(0, release.bytes);
    loop {
        let size = response
            .read(&mut buffer)
            .map_err(|error| failed(error.to_string()))?;
        if size == 0 {
            break;
        }
        received += size as u64;
        if received > release.bytes {
            return Err(failed("It's larger than it should be.".into()));
        }
        hash.update(&buffer[..size]);
        file.write_all(&buffer[..size]).map_err(save_error)?;
        if received - told > 1_000_000 {
            told = received;
            progress(received, release.bytes);
        }
    }
    let found: String = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if received != release.bytes || found != release.sha256 {
        return Err(failed(
            "It isn't the file rcode expects, so it was thrown away.".into(),
        ));
    }
    progress(received, release.bytes);
    Ok(())
}

fn unpack(archive: &Path, platform: &str, target: &Path) -> Result<(), String> {
    let failed = |error: String| format!("The browser couldn't be unpacked. {error}");
    let file = File::open(archive).map_err(save_error)?;
    let mut zip = zip::ZipArchive::new(file).map_err(|error| failed(error.to_string()))?;
    let root = format!("{PROGRAM}-{platform}");
    for index in 0..zip.len() {
        let mut entry = zip
            .by_index(index)
            .map_err(|error| failed(error.to_string()))?;
        // `enclosed_name` refuses paths that lead out of the archive.
        let path = entry
            .enclosed_name()
            .filter(|_| !entry.is_symlink())
            .ok_or_else(|| failed("It holds an unsafe path.".into()))?;
        let Ok(path) = path.strip_prefix(&root) else {
            return Err(failed("It holds a file it shouldn't.".into()));
        };
        let path = target.join(path);
        if entry.is_dir() {
            fs::create_dir_all(&path).map_err(save_error)?;
            continue;
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(save_error)?;
        }
        let mut file = File::create_new(&path).map_err(save_error)?;
        io::copy(&mut entry, &mut file).map_err(save_error)?;
        #[cfg(unix)]
        if let Some(mode) = entry.unix_mode() {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(mode & 0o755))
                .map_err(save_error)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use zip::{ZipWriter, write::SimpleFileOptions};

    fn archive(names: &[&str]) -> (tempfile::TempDir, PathBuf) {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("a.zip");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        for name in names {
            zip.start_file(*name, SimpleFileOptions::default().unix_permissions(0o755))
                .unwrap();
            zip.write_all(b"content").unwrap();
        }
        zip.finish().unwrap();
        (folder, path)
    }

    #[test]
    fn unpacks_what_is_inside_the_archives_own_folder() {
        let (folder, path) = archive(&["chrome-headless-shell-x/chrome-headless-shell"]);
        let target = folder.path().join("out");
        unpack(&path, "x", &target).unwrap();
        assert_eq!(fs::read(target.join(PROGRAM)).unwrap(), b"content");
    }

    #[test]
    fn refuses_paths_outside_of_it() {
        for name in [
            "../escape",
            "other/file",
            "chrome-headless-shell-x/../../escape",
        ] {
            let (folder, path) = archive(&[name]);
            assert!(
                unpack(&path, "x", &folder.path().join("out")).is_err(),
                "{name}"
            );
            assert!(!folder.path().join("escape").exists());
        }
    }

    #[test]
    fn removes_only_what_an_unfinished_download_left() {
        let folder = tempfile::tempdir().unwrap();
        for name in [".install-a", VERSION] {
            fs::create_dir(folder.path().join(name)).unwrap();
            fs::write(folder.path().join(name).join("file"), "a").unwrap();
        }
        remove_unfinished(folder.path());
        assert!(!folder.path().join(".install-a").exists());
        assert!(folder.path().join(VERSION).join("file").exists());
    }

    #[test]
    #[ignore = "downloads the browser, about 100 MB"]
    fn live_browser_installs() {
        let folder = tempfile::tempdir().unwrap();
        let program = ensure(folder.path(), |_, _| {}).unwrap();
        assert!(program.is_file());
    }
}
