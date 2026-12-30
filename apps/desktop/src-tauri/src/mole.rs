//! Mole (`mo`), the open source cleanup CLI for macOS: whether it's installed,
//! and installing it. rcode never cleans with it. Agents do, once the person
//! says what can go.
use crate::cli::{
    environment::{self, Environment},
    process, stream,
};
use serde::Serialize;
use std::{
    path::PathBuf,
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

const INSTALL: [&str; 2] = ["install", "mole"];

/// One at a time, whichever page asked: a page can be reloaded or replaced
/// while Homebrew works.
static INSTALLING: AtomicBool = AtomicBool::new(false);

struct Install;

impl Install {
    fn start() -> Option<Self> {
        (!INSTALLING.swap(true, Ordering::SeqCst)).then_some(Self)
    }
}

impl Drop for Install {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MoleStatus {
    /// Whether this computer is a Mac. The page can be on another one.
    supported: bool,
    installed: bool,
    installing: bool,
    version: Option<String>,
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn mole_status() -> Result<MoleStatus, String> {
    blocking(|| {
        // Asked first, so an install that ends meanwhile is looked at again.
        let installing = INSTALLING.load(Ordering::SeqCst);
        Ok(MoleStatus {
            installing,
            ..read(&environment::get(false))
        })
    })
    .await
}

/// Installs it with Homebrew, and returns once `mo` really runs.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn install_mole() -> Result<MoleStatus, String> {
    blocking(|| {
        let _install = Install::start().ok_or("Mole is already being installed.")?;
        let command = install_command(&environment::get(false))?;
        let never = AtomicBool::new(false);
        let (capture, transcript) = stream::run(command, Duration::from_secs(900), &never, |_| {});
        let capture = capture.ok_or("Homebrew couldn't start. Try again.")?;
        if capture.status.is_none() {
            return Err("It took too long, so rcode stopped it. Try again.".into());
        }
        if !capture.success() {
            let tail = transcript.lines.len().saturating_sub(8);
            return Err(format!(
                "Homebrew couldn't install it.\n{}",
                transcript.lines[tail..].join("\n")
            ));
        }
        let status = read(&environment::get(true));
        if status.installed {
            Ok(status)
        } else {
            Err("Homebrew finished, but rcode can't find mo. Check it in a new terminal.".into())
        }
    })
    .await
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "Something went wrong. Try again.".to_owned())?
}

fn install_command(env: &Environment) -> Result<Command, String> {
    if !cfg!(target_os = "macos") {
        return Err("Mole only works on macOS.".into());
    }
    let brew = env.resolve("brew").ok_or(
        "Installing Mole needs Homebrew. Get it from brew.sh, or install Mole another way.",
    )?;
    let mut command = env.command(&brew);
    command.args(INSTALL).env("HOMEBREW_NO_ENV_HINTS", "1");
    Ok(command)
}

fn read(env: &Environment) -> MoleStatus {
    let version = env.resolve("mo").and_then(|path| version(env, path));
    MoleStatus {
        supported: cfg!(target_os = "macos"),
        installed: version.is_some(),
        installing: false,
        version: version.flatten(),
    }
}

/// `None` when that `mo` isn't Mole: other tools have a command of that name.
fn version(env: &Environment, path: PathBuf) -> Option<Option<String>> {
    let mut command = env.command(&path);
    command.arg("--version");
    let output = process::run(
        command,
        Duration::from_secs(10),
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    )?;
    // Line by line, since it takes line breaks out too.
    let lines: Vec<_> = output.combined().lines().map(stream::strip_ansi).collect();
    let text = lines.join("\n");
    if !text.to_lowercase().contains("mole") {
        return None;
    }
    Some(
        text.split_whitespace()
            .map(|word| word.trim_start_matches(['v', 'V']))
            .find(|word| word.contains('.') && word.starts_with(|c: char| c.is_ascii_digit()))
            .map(str::to_owned),
    )
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt};

    fn with_mo(output: &str) -> MoleStatus {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("mo");
        fs::write(&path, format!("#!/bin/sh\nprintf '{output}'\n")).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        read(&Environment::fixture(folder.path()))
    }

    #[test]
    fn finds_mole_and_its_version() {
        let status = with_mo("\\nMole version 1.78.0\\nmacOS: 27.0\\n");
        assert!(status.installed);
        assert_eq!(status.version.as_deref(), Some("1.78.0"));
    }

    #[test]
    fn another_mo_is_not_mole() {
        assert!(!with_mo("mo 3.0.6 mustache templates").installed);
    }

    #[test]
    fn installs_one_at_a_time() {
        let install = Install::start();
        assert!(install.is_some());
        assert!(Install::start().is_none());
        drop(install);
        assert!(Install::start().is_some());
    }

    #[test]
    fn missing_until_installed() {
        let folder = tempfile::tempdir().unwrap();
        let env = Environment::fixture(folder.path());
        assert!(!read(&env).installed);
        assert!(install_command(&env).is_err());
    }
}
