//! Reads a secret from 1Password with its own CLI, `op`, as T3 Code's driver
//! does. The value goes from `op` to where it's saved, and nothing of it, nor
//! of what `op` says, is ever logged or returned in an error.
use crate::cli::{environment::Environment, process};
use regex::Regex;
use std::{
    sync::{LazyLock, atomic::AtomicBool},
    time::Duration,
};

/// Long enough to reach for a fingerprint reader.
const TIMEOUT: Duration = Duration::from_secs(45);

/// A shorthand, a sign-in address or an ID. It's an argument, so it can't
/// start with `-`.
static ACCOUNT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z0-9][A-Za-z0-9._@-]{0,252}$").unwrap());

/// `op://vault/item/field`, with an optional section and attribute. Names
/// outside these characters are written as ids.
static REFERENCE: LazyLock<Regex> = LazyLock::new(|| {
    let name = r"[A-Za-z0-9._-](?:[A-Za-z0-9 ._-]*[A-Za-z0-9._-])?";
    Regex::new(&format!(
        r"^op://{name}(?:/{name}){{2,3}}(?:\?[a-z-]+=[A-Za-z0-9_-]+)?$"
    ))
    .unwrap()
});

const MAX_REFERENCE: usize = 1024;

/// Whether a reference is written the way 1Password's are.
pub fn is_reference(reference: &str) -> bool {
    reference.len() <= MAX_REFERENCE && REFERENCE.is_match(reference)
}

/// Whether an account can be passed to `op`.
pub fn is_account(account: &str) -> bool {
    ACCOUNT.is_match(account)
}

/// Reads one secret. `--cache=false` keeps `op` from starting its daemon,
/// which waits on prompts nobody sees.
pub fn read(env: &Environment, account: &str, reference: &str) -> Result<String, String> {
    if !is_account(account) {
        return Err("That 1Password account isn't valid. Check it in Settings → Accounts.".into());
    }
    if !is_reference(reference) {
        return Err("Use a 1Password reference like op://vault/item/field.".into());
    }
    let op = env
        .resolve("op")
        .ok_or("1Password's CLI, op, isn't installed. Install it, or enter the value.")?;
    let mut command = env.command(&op);
    command.args([
        "--cache=false",
        "read",
        &format!("--account={account}"),
        "--no-newline",
        reference,
    ]);
    let capture = process::run(
        command,
        TIMEOUT,
        &AtomicBool::new(false),
        None,
        |_, _, _| false,
    );
    let unreadable = || {
        format!("1Password couldn't read {reference}. Unlock it and try again, or enter the value.")
    };
    let capture = capture
        .filter(process::Capture::success)
        .ok_or_else(unreadable)?;
    // Spaces around it can be part of it, so it's passed on as it is.
    let value = String::from_utf8(capture.stdout).map_err(|_| unreadable())?;
    if value.trim().is_empty() {
        return Err(unreadable());
    }
    Ok(value)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, path::Path};

    /// An `op` that writes what it was given to `args` and answers `reply`.
    fn fake_op(home: &Path, reply: &str, code: i32) {
        let script = format!(
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}/args'\nprintf '%s' '{reply}'\nexit {code}\n",
            home.display()
        );
        let path = home.join("op");
        fs::write(&path, script).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn reads_a_reference_without_a_cache_or_a_newline() {
        let home = tempfile::tempdir().unwrap();
        fake_op(home.path(), " hunter2", 0);
        let env = Environment::fixture(home.path());
        let value = read(&env, "my.1password.com", "op://Private/GitHub/token").unwrap();
        assert_eq!(value, " hunter2");
        let args = fs::read_to_string(home.path().join("args")).unwrap();
        assert_eq!(
            args.lines().collect::<Vec<_>>(),
            [
                "--cache=false",
                "read",
                "--account=my.1password.com",
                "--no-newline",
                "op://Private/GitHub/token",
            ]
        );
    }

    #[test]
    fn a_failed_read_says_nothing_op_said() {
        let home = tempfile::tempdir().unwrap();
        fake_op(home.path(), "hunter2 is locked", 1);
        let env = Environment::fixture(home.path());
        let error = read(&env, "work", "op://Private/GitHub/token").unwrap_err();
        assert!(error.contains("couldn't read op://Private/GitHub/token"));
        assert!(!error.contains("hunter2"));
        fake_op(home.path(), "", 0);
        assert!(read(&env, "work", "op://Private/GitHub/token").is_err());
    }

    #[test]
    fn only_runs_with_a_valid_account_and_reference() {
        let home = tempfile::tempdir().unwrap();
        fake_op(home.path(), "hunter2", 0);
        let env = Environment::fixture(home.path());
        for account in ["", "--help", "a b", "a;b"] {
            assert!(read(&env, account, "op://a/b/c").is_err(), "{account}");
        }
        for reference in [
            "op://a/b",
            "https://a/b/c",
            "op://a/b/c\nop://d/e/f",
            "op://a/{{b}}/c",
            "op://a/b/c/d/e",
        ] {
            assert!(read(&env, "work", reference).is_err(), "{reference}");
        }
        assert!(!home.path().join("args").exists());
        assert!(is_reference(
            "op://Private Vault/GitHub/section/token?attribute=otp"
        ));
    }

    #[test]
    fn says_when_op_isnt_installed() {
        let home = tempfile::tempdir().unwrap();
        let env = Environment::fixture(home.path());
        if env.resolve("op").is_none() {
            let error = read(&env, "work", "op://a/b/c").unwrap_err();
            assert!(error.contains("isn't installed"));
        }
    }
}
