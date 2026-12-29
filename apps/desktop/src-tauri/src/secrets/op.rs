//! Reads a secret from 1Password with its own CLI, `op`, as T3 Code's driver
//! does. The value goes from `op` to where it's saved, and nothing of it, nor
//! of what `op` says, is ever logged or returned in an error.
use crate::cli::{environment::Environment, process};
use regex::Regex;
use std::{
    io::Write,
    path::Path,
    sync::{LazyLock, atomic::AtomicBool},
    time::{Duration, Instant},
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

/// The word before a header's credential, such as `Bearer `.
static PREFIX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[A-Za-z][A-Za-z0-9_-]{0,31} $").unwrap());

const MAX_REFERENCE: usize = 1024;

/// Whether a reference is written the way 1Password's are.
pub fn is_reference(reference: &str) -> bool {
    reference.len() <= MAX_REFERENCE && REFERENCE.is_match(reference)
}

/// Whether an account can be passed to `op`.
pub fn is_account(account: &str) -> bool {
    ACCOUNT.is_match(account)
}

/// What goes before a reference and the reference, from a text such as
/// `Bearer op://vault/item/field`. Headers need that word.
pub fn split(text: &str) -> Option<(&str, &str)> {
    let (prefix, reference) = text.split_at(text.find("op://")?);
    let is_plain = prefix.is_empty() || PREFIX.is_match(prefix);
    (is_plain && is_reference(reference)).then_some((prefix, reference))
}

/// Reads one secret.
pub fn read(env: &Environment, account: &str, reference: &str) -> Result<String, String> {
    let value = read_all(env, account, &[reference])?.pop().flatten();
    value.ok_or_else(|| unreadable(reference))
}

/// Says which reference couldn't be read, and nothing `op` said.
pub fn unreadable(reference: &str) -> String {
    format!("1Password couldn't read {reference}. Unlock it and try again, or enter the value.")
}

/// Reads several secrets of one account in the order they're given, with
/// `None` for the ones that couldn't be. They're asked for together, so the
/// person unlocks 1Password once, and one by one when that fails, so a wrong
/// one doesn't take the others with it. One deadline covers it all.
pub fn read_all(
    env: &Environment,
    account: &str,
    references: &[&str],
) -> Result<Vec<Option<String>>, String> {
    if !is_account(account) {
        return Err("That 1Password account isn't valid. Check it in Settings → Accounts.".into());
    }
    if !references.iter().all(|reference| is_reference(reference)) {
        return Err("Use a 1Password reference like op://vault/item/field.".into());
    }
    let op = env.resolve("op").ok_or(
        "1Password's CLI, op, isn't installed. Install it in Settings → Accounts, or enter the value.",
    )?;
    let deadline = Instant::now() + TIMEOUT;
    if references.len() > 1
        && let Some(values) = inject(env, &op, account, references, deadline)
    {
        return Ok(values);
    }
    let read = |reference: &&str| {
        let account = format!("--account={account}");
        let args = ["read", &account, "--no-newline", reference];
        run(env, &op, &args, deadline).and_then(filled)
    };
    Ok(references.iter().map(read).collect())
}

/// Fills in a template that names every reference. A random separator after
/// each keeps one value from passing for another.
fn inject(
    env: &Environment,
    op: &Path,
    account: &str,
    references: &[&str],
    deadline: Instant,
) -> Option<Vec<Option<String>>> {
    let mut random = [0_u8; 16];
    getrandom::fill(&mut random).ok()?;
    let random: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let separator = format!("__rcode-{random}__");
    // It only has the references. `op` reads no template from a pipe.
    let mut template = tempfile::NamedTempFile::new().ok()?;
    for reference in references {
        write!(template, "{{{{ {reference} }}}}{separator}").ok()?;
    }
    template.flush().ok()?;
    let account = format!("--account={account}");
    let args = ["inject", &account, "-i", template.path().to_str()?];
    let text = run(env, op, &args, deadline)?;
    let mut values: Vec<_> = text.split(&separator).map(str::to_owned).collect();
    let rest = values.pop()?;
    (values.len() == references.len() && rest.trim().is_empty())
        .then(|| values.into_iter().map(filled).collect())
}

/// Spaces around a value can be part of it, so it's passed on as it is.
fn filled(value: String) -> Option<String> {
    (!value.trim().is_empty()).then_some(value)
}

/// `--cache=false` keeps `op` from starting its daemon, which waits on prompts
/// nobody sees.
fn run(env: &Environment, op: &Path, args: &[&str], deadline: Instant) -> Option<String> {
    let left = deadline.checked_duration_since(Instant::now())?;
    let mut command = env.command(op);
    command.arg("--cache=false").args(args);
    let is_canceled = AtomicBool::new(false);
    let capture = process::run(command, left, &is_canceled, None, |_, _, _| false)?;
    let is_read = capture.success();
    String::from_utf8(capture.stdout).ok().filter(|_| is_read)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt};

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

    /// An `op` that knows `a` and `b`, one by one or, when it `can_inject`,
    /// together, and counts how often it ran.
    fn fake_vault(home: &Path, can_inject: bool) {
        let script = format!(
            r#"#!/bin/sh
echo run >> '{0}/runs'
if [ "$2" = inject ]; then
  [ {1} = true ] || exit 1
  for last; do :; done
  sed -e 's/{{{{ op:..v.i.a }}}}/one/' -e 's/{{{{ op:..v.i.b }}}}/two/' "$last"
  exit 0
fi
case "$5" in
  op://v/i/a) printf one ;;
  op://v/i/b) printf two ;;
  *) exit 1 ;;
esac
"#,
            home.display(),
            can_inject
        );
        let path = home.join("op");
        fs::write(&path, script).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn several_are_read_with_one_prompt() {
        let home = tempfile::tempdir().unwrap();
        fake_vault(home.path(), true);
        let env = Environment::fixture(home.path());
        let values = read_all(&env, "work", &["op://v/i/a", "op://v/i/b"]).unwrap();
        assert_eq!(values, [Some("one".into()), Some("two".into())]);
        let runs = fs::read_to_string(home.path().join("runs")).unwrap();
        assert_eq!(runs.lines().count(), 1);
    }

    #[test]
    fn a_wrong_one_doesnt_take_the_others_with_it() {
        let home = tempfile::tempdir().unwrap();
        fake_vault(home.path(), false);
        let env = Environment::fixture(home.path());
        let values = read_all(&env, "work", &["op://v/i/a", "op://v/i/gone"]).unwrap();
        assert_eq!(values, [Some("one".into()), None]);
    }

    #[test]
    fn a_header_can_have_a_word_before_its_reference() {
        assert_eq!(split("op://a/b/c"), Some(("", "op://a/b/c")));
        assert_eq!(split("Bearer op://a/b/c"), Some(("Bearer ", "op://a/b/c")));
        for text in [
            "",
            "Bearer ",
            "a b op://a/b/c",
            "Bearerop://a/b/c",
            "op://a",
        ] {
            assert_eq!(split(text), None, "{text}");
        }
    }
}
