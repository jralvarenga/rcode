//! The secrets rcode reads from 1Password again and again, such as the keys of
//! MCP servers. Settings only keep where each one is, and what was read stays
//! in memory until rcode quits, so the person isn't asked to unlock 1Password
//! for every request.
use super::op;
use crate::cli::environment::Environment;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, Instant},
};

/// Those who ask right after a read that failed get the same answer, so one
/// locked 1Password doesn't ask several times in a row.
const FAILED_FOR: Duration = Duration::from_secs(30);

/// Where 1Password keeps a secret.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultRef {
    pub account: String,
    /// `op://vault/item/field`, with what goes before it, such as `Bearer `.
    pub reference: String,
}

impl VaultRef {
    /// Checks it as it's saved, since it's only read later.
    pub fn check(self) -> Result<Self, String> {
        let reference = self.reference.trim().to_owned();
        if !op::is_account(&self.account) {
            return Err("Choose a 1Password account again.".into());
        }
        if op::split(&reference).is_none() {
            return Err("Use a 1Password reference like op://vault/item/field.".into());
        }
        Ok(Self { reference, ..self })
    }
}

#[derive(Default)]
struct Known {
    /// The last value, which outlives a read that failed later.
    value: Option<(String, Instant)>,
    failed: Option<Instant>,
}

#[derive(Default)]
pub struct Vault {
    known: Mutex<HashMap<VaultRef, Known>>,
    /// Held while 1Password is asked, so it asks the person once.
    reading: Mutex<()>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Vault {
    /// The value of each, without those that can't be read. One read longer
    /// than `max_age` ago is read again, and used as it was when that fails.
    pub fn read(
        &self,
        env: &Environment,
        wanted: &[VaultRef],
        max_age: Option<Duration>,
    ) -> HashMap<VaultRef, String> {
        if wanted.is_empty() {
            return HashMap::new();
        }
        let _reading = lock(&self.reading);
        let mut by_account: BTreeMap<&str, Vec<&VaultRef>> = BTreeMap::new();
        {
            let known = lock(&self.known);
            for one in wanted {
                let is_known = known.get(one).is_some_and(|known| {
                    let is_fresh = known.value.as_ref().is_some_and(|(_, read)| {
                        max_age.is_none_or(|longest| read.elapsed() < longest)
                    });
                    is_fresh || known.failed.is_some_and(|at| at.elapsed() < FAILED_FOR)
                });
                let asked = by_account.entry(&one.account).or_default();
                if !is_known && !asked.contains(&one) {
                    asked.push(one);
                }
            }
        }
        for (account, asked) in by_account {
            let parts: Vec<_> = asked
                .iter()
                .map(|one| op::split(&one.reference).unwrap_or_default())
                .collect();
            let references: Vec<_> = parts.iter().map(|(_, reference)| *reference).collect();
            if references.is_empty() {
                continue;
            }
            let values = op::read_all(env, account, &references)
                .unwrap_or_else(|_| vec![None; references.len()]);
            let mut known = lock(&self.known);
            for ((one, (prefix, _)), value) in asked.into_iter().zip(&parts).zip(values) {
                let known = known.entry(one.clone()).or_default();
                match value {
                    Some(value) => {
                        known.value = Some((format!("{prefix}{value}"), Instant::now()));
                        known.failed = None;
                    }
                    None => known.failed = Some(Instant::now()),
                }
            }
        }
        let known = lock(&self.known);
        wanted
            .iter()
            .filter_map(|one| Some((one.clone(), known.get(one)?.value.as_ref()?.0.clone())))
            .collect()
    }

    /// Asks again for the ones that couldn't be read.
    pub fn retry(&self, wanted: &[VaultRef]) {
        let mut known = lock(&self.known);
        for one in wanted {
            if let Some(known) = known.get_mut(one) {
                known.failed = None;
            }
        }
    }

    /// Drops the ones read longer than `age` ago, as when a server refused
    /// them: they can have changed in 1Password.
    pub fn forget(&self, wanted: &[VaultRef], age: Duration) {
        lock(&self.known).retain(|one, known| {
            let is_old = known
                .value
                .as_ref()
                .is_none_or(|(_, read)| read.elapsed() >= age);
            !(is_old && wanted.contains(one))
        });
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, path::Path};

    fn answer(home: &Path, reply: &str, code: i32) {
        let script = format!(
            "#!/bin/sh\necho run >> '{}/runs'\nprintf '{reply}'\nexit {code}\n",
            home.display()
        );
        fs::write(home.join("op"), script).unwrap();
        fs::set_permissions(home.join("op"), fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn runs(home: &Path) -> usize {
        fs::read_to_string(home.join("runs")).map_or(0, |text| text.lines().count())
    }

    #[test]
    fn it_asks_1password_once_and_keeps_what_it_had_when_locked() {
        let folder = tempfile::tempdir().unwrap();
        let home = folder.path();
        let env = Environment::fixture(home);
        let vault = Vault::default();
        let key = VaultRef {
            account: "work".into(),
            reference: "Bearer op://v/i/a".into(),
        };
        let wanted = [key.clone()];

        answer(home, "", 1);
        assert!(vault.read(&env, &wanted, None).is_empty());
        // The next one in line doesn't make it ask again.
        assert!(vault.read(&env, &wanted, None).is_empty());
        assert_eq!(runs(home), 1);

        answer(home, "one", 0);
        vault.retry(&wanted);
        assert_eq!(vault.read(&env, &wanted, None)[&key], "Bearer one");
        assert_eq!(vault.read(&env, &wanted, None)[&key], "Bearer one");
        assert_eq!(runs(home), 2);

        answer(home, "", 1);
        let read = vault.read(&env, &wanted, Some(Duration::ZERO));
        assert_eq!(read[&key], "Bearer one");
        vault.forget(&wanted, Duration::from_secs(60));
        assert_eq!(vault.read(&env, &wanted, None)[&key], "Bearer one");
        vault.forget(&wanted, Duration::ZERO);
        assert!(vault.read(&env, &wanted, None).is_empty());
    }
}
