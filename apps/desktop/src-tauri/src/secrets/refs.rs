//! One-use references to a secret, which an agent passes to one of rcode's
//! tools instead of the value, as T3 Code's `secretRef`s. The value stays in
//! Rust: the page and the agent only ever see the reference.
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs, io,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

/// How long one can be used.
pub const LIFETIME: Duration = Duration::from_secs(24 * 60 * 60);
const PREFIX: &str = "sr_";

/// Only one taking at a time, so a reference can't be used twice.
static TAKING: Mutex<()> = Mutex::new(());

/// Who may use a reference: the chat that asked, or another of its project.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Owner {
    pub chat_id: String,
    pub project_id: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Kept {
    value: String,
    owner: Owner,
    /// Seconds since 1970.
    saved_at: u64,
}

fn seconds(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

/// Keeps a value and returns its reference.
pub fn save(folder: &Path, value: &str, owner: &Owner, now: SystemTime) -> io::Result<String> {
    fs::create_dir_all(folder)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(folder, fs::Permissions::from_mode(0o700))?;
    }
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).map_err(io::Error::other)?;
    let id: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    let kept = Kept {
        value: value.to_owned(),
        owner: owner.clone(),
        saved_at: seconds(now),
    };
    // Temporary files start out readable only by their owner.
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    file.write_all(&serde_json::to_vec(&kept).map_err(io::Error::other)?)?;
    file.persist_noclobber(folder.join(&id))?;
    Ok(format!("{PREFIX}{id}"))
}

/// Why a reference can't be used. The words are what the agent reads.
#[derive(Debug, PartialEq)]
pub enum Refused {
    Invalid,
    Unavailable,
    Expired,
    NotYours,
}

impl Refused {
    pub fn message(&self) -> &'static str {
        match self {
            Self::Invalid => "That secretRef isn't valid.",
            Self::Unavailable => {
                "That secretRef was already used or doesn't exist. Ask the person again with \
                 request_secret."
            }
            Self::Expired => "That secretRef expired. Ask the person again with request_secret.",
            Self::NotYours => {
                "That secretRef was given to another chat. Ask the person again with \
                 request_secret."
            }
        }
    }
}

/// The references being taken, while no one else can take them.
pub struct Taking<'a> {
    folder: &'a Path,
    _lock: MutexGuard<'static, ()>,
}

/// Starts taking references. Look at all of them before using any, so that a
/// request that fails doesn't use one up.
pub fn taking(folder: &Path) -> Taking<'_> {
    Taking {
        folder,
        _lock: TAKING.lock().unwrap_or_else(PoisonError::into_inner),
    }
}

impl Taking<'_> {
    fn path(&self, reference: &str) -> Result<PathBuf, Refused> {
        let id = reference.strip_prefix(PREFIX).ok_or(Refused::Invalid)?;
        let is_id = id.len() == 32
            && id
                .bytes()
                .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
        if is_id {
            Ok(self.folder.join(id))
        } else {
            Err(Refused::Invalid)
        }
    }

    /// The value of each reference, when the caller may use them all.
    pub fn look(
        &self,
        references: &[String],
        caller: &Owner,
        now: SystemTime,
    ) -> Result<BTreeMap<String, String>, Refused> {
        let mut values = BTreeMap::new();
        for reference in references {
            let bytes = fs::read(self.path(reference)?).map_err(|_| Refused::Unavailable)?;
            let kept: Kept = serde_json::from_slice(&bytes).map_err(|_| Refused::Unavailable)?;
            if seconds(now).saturating_sub(kept.saved_at) > LIFETIME.as_secs() {
                return Err(Refused::Expired);
            }
            let same_project =
                kept.owner.project_id.is_some() && kept.owner.project_id == caller.project_id;
            if kept.owner.chat_id != caller.chat_id && !same_project {
                return Err(Refused::NotYours);
            }
            values.insert(reference.clone(), kept.value);
        }
        Ok(values)
    }

    /// Uses them up.
    pub fn take(self, references: &[String]) {
        for reference in references {
            if let Ok(path) = self.path(reference) {
                let _ = fs::remove_file(path);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn owner(chat: &str, project: Option<&str>) -> Owner {
        Owner {
            chat_id: chat.into(),
            project_id: project.map(Into::into),
        }
    }

    #[test]
    fn a_reference_works_once() {
        let folder = tempfile::tempdir().unwrap();
        let me = owner("a", Some("p"));
        let now = SystemTime::now();
        let reference = save(folder.path(), "hunter2", &me, now).unwrap();
        assert!(!reference.contains("hunter2"));
        let taking = taking(folder.path());
        let refs = [reference.clone()];
        assert_eq!(taking.look(&refs, &me, now).unwrap()[&reference], "hunter2");
        taking.take(&refs);
        let again = super::taking(folder.path()).look(&refs, &me, now);
        assert_eq!(again.unwrap_err(), Refused::Unavailable);
    }

    #[test]
    fn a_reference_expires_after_a_day() {
        let folder = tempfile::tempdir().unwrap();
        let me = owner("a", None);
        let then = SystemTime::now();
        let refs = [save(folder.path(), "hunter2", &me, then).unwrap()];
        let later = then + LIFETIME + Duration::from_secs(1);
        let refused = taking(folder.path()).look(&refs, &me, later);
        assert_eq!(refused.unwrap_err(), Refused::Expired);
    }

    #[test]
    fn only_its_chat_or_project_can_use_it() {
        let folder = tempfile::tempdir().unwrap();
        let now = SystemTime::now();
        let refs = [save(folder.path(), "x", &owner("a", Some("p")), now).unwrap()];
        let look = |caller: Owner| taking(folder.path()).look(&refs, &caller, now).map(|_| ());
        assert_eq!(look(owner("b", Some("q"))), Err(Refused::NotYours));
        assert_eq!(look(owner("b", None)), Err(Refused::NotYours));
        assert_eq!(look(owner("b", Some("p"))), Ok(()));
        assert_eq!(look(owner("a", None)), Ok(()));
        // Without a project, only its chat can.
        let alone = [save(folder.path(), "x", &owner("c", None), now).unwrap()];
        let refused = taking(folder.path()).look(&alone, &owner("d", None), now);
        assert_eq!(refused.unwrap_err(), Refused::NotYours);
    }

    #[test]
    fn a_made_up_reference_reads_no_file() {
        let folder = tempfile::tempdir().unwrap();
        let me = owner("a", None);
        let now = SystemTime::now();
        for made_up in [
            "sr_../../mcp.json",
            "sr_",
            "abc",
            &format!("sr_{}", "A".repeat(32)),
        ] {
            let refused = taking(folder.path()).look(&[made_up.to_owned()], &me, now);
            assert_eq!(refused.unwrap_err(), Refused::Invalid, "{made_up}");
        }
    }
}
