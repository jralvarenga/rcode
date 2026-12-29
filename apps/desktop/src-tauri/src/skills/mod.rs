//! Skills every agent of this computer gets (FR-RS-1), for Settings → Skills.
//!
//! rcode keeps one copy of each in `~/.agents/skills`, which Codex, Grok Build,
//! Antigravity and Gemini read, and links it for the agents that don't.
//! `skills.json` lists what rcode added, so it only ever changes or removes its
//! own. Skills added on another computer wait there until the person allows
//! them here, since agents follow whatever a skill says.
mod folders;
mod source;
#[cfg(test)]
mod tests;

use crate::{
    agents::ProviderId,
    app::{AppHandle, async_runtime},
    cli::environment::{self, Environment},
    private_file,
    projects::check_url,
};
use folders::{Folders, FoundSkill};
use serde::{Deserialize, Serialize};
use source::{Checkout, Contents, Offered};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};

const FILE: &str = "skills.json";

/// Changing the skills one at a time.
static CHANGING: Mutex<()> = Mutex::new(());

/// Where a skill comes from. This is all that syncs.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Wanted {
    description: String,
    /// The repository.
    source: String,
    /// Which of its commits, so every computer has the same files.
    commit: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
struct Installed {
    commit: String,
    /// Of its files as they were written, to tell when someone changes them.
    hash: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Saved {
    #[serde(flatten)]
    wanted: Wanted,
    /// `None` until the person allows one that another computer added.
    installed: Option<Installed>,
}

type Manifest = BTreeMap<String, Saved>;

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Installed,
    /// Its files aren't the ones rcode wrote any more.
    Changed,
    /// Its folder is gone.
    Missing,
    /// Another computer added it.
    Waiting,
    /// Another computer has a newer or older version.
    UpdateWaiting,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Skill {
    name: String,
    #[serde(flatten)]
    wanted: Wanted,
    status: Status,
    /// The agents on this computer that have it.
    agents: Vec<ProviderId>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skills {
    skills: Vec<Skill>,
    /// The ones that got here some other way, which rcode leaves alone.
    found: Vec<FoundSkill>,
    /// The agents installed on this computer.
    agents: Vec<ProviderId>,
}

#[derive(Debug, Serialize)]
pub struct SkillSource {
    commit: String,
    skills: Vec<OfferedSkill>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct OfferedSkill {
    #[serde(flatten)]
    offered: Offered,
    #[serde(flatten)]
    contents: Contents,
    /// Whether rcode installed it from this repository.
    is_added: bool,
    /// The other repository that rcode's skill with this name is from.
    added_from: Option<String>,
    /// Whether there is one with this name that rcode didn't add.
    is_taken: bool,
}

/// Lists the skills, and links them for agents installed since.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn list_skills(app: AppHandle) -> Result<Skills, String> {
    blocking(app, |store| {
        let _turn = turn();
        store.link_all();
        store.list()
    })
    .await
}

/// Downloads a repository and says which skills it has. Nothing is installed.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn read_skill_source(app: AppHandle, source: String) -> Result<SkillSource, String> {
    blocking(app, move |store| store.look(&source)).await
}

/// Installs skills of a repository for every agent, at a commit or the latest.
/// It also updates the ones that came from there.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn install_skills(
    app: AppHandle,
    source: String,
    commit: Option<String>,
    names: Vec<String>,
) -> Result<Skills, String> {
    blocking(app, move |store| {
        store.install(&source, commit.as_deref(), &names)?;
        store.list()
    })
    .await
}

/// Removes a skill from every agent and from this computer.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn remove_skill(app: AppHandle, name: String) -> Result<Skills, String> {
    blocking(app, move |store| {
        let _turn = turn();
        store.remove(&name)?;
        store.list()
    })
    .await
}

/// Takes over what other computers changed. New ones only wait to be allowed,
/// and one whose files were changed here stays, as the person's own.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sync_skills(
    app: AppHandle,
    wanted: BTreeMap<String, Wanted>,
    removed: Vec<String>,
) -> Result<Skills, String> {
    blocking(app, move |store| {
        let _turn = turn();
        store.sync(wanted, &removed)?;
        store.list()
    })
    .await
}

fn turn() -> MutexGuard<'static, ()> {
    CHANGING.lock().unwrap_or_else(PoisonError::into_inner)
}

async fn blocking<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Store) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    async_runtime::spawn_blocking(move || {
        work(&Store::new(
            environment::get(false),
            app.path().data.join(FILE),
            "https:ssh",
        ))
    })
    .await
    .map_err(|_| "Something went wrong. Try again.".to_owned())?
}

struct Store {
    env: Environment,
    folders: Folders,
    file: PathBuf,
    /// The transports git may use, as `GIT_ALLOW_PROTOCOL` names them.
    protocols: &'static str,
}

impl Store {
    fn new(env: Environment, file: PathBuf, protocols: &'static str) -> Self {
        Self {
            folders: Folders::new(&env),
            env,
            file,
            protocols,
        }
    }

    fn read(&self) -> Result<Manifest, String> {
        Ok(private_file::read(&self.file)?.unwrap_or_default())
    }

    fn write(&self, manifest: &Manifest) -> Result<(), String> {
        private_file::write(&self.file, manifest)
    }

    fn list(&self) -> Result<Skills, String> {
        let manifest = self.read()?;
        let skills = manifest
            .iter()
            .map(|(name, saved)| {
                let status = self.status(name, saved);
                let is_here = !matches!(status, Status::Waiting | Status::Missing);
                Skill {
                    name: name.clone(),
                    wanted: saved.wanted.clone(),
                    status,
                    agents: if is_here {
                        self.folders.agents_with(name)
                    } else {
                        Vec::new()
                    },
                }
            })
            .collect();
        let is_own = |name: &str| {
            manifest
                .get(name)
                .is_some_and(|saved| saved.installed.is_some())
        };
        Ok(Skills {
            skills,
            found: self.folders.find(is_own),
            agents: self.folders.agents.clone(),
        })
    }

    fn status(&self, name: &str, saved: &Saved) -> Status {
        let Some(installed) = &saved.installed else {
            return Status::Waiting;
        };
        let folder = self.folders.shared(name);
        if !folder.is_dir() {
            Status::Missing
        } else if !is_as_written(&folder, installed) {
            Status::Changed
        } else if installed.commit != saved.wanted.commit {
            Status::UpdateWaiting
        } else {
            Status::Installed
        }
    }

    /// One that can't be linked is listed without Claude, and the rest go on.
    fn link_all(&self) {
        for (name, saved) in self.read().unwrap_or_default() {
            if saved.installed.is_some() && self.folders.shared(&name).is_dir() {
                let _ = self.folders.link(&name);
            }
        }
    }

    fn look(&self, source: &str) -> Result<SkillSource, String> {
        let checkout = self.download(source, None)?;
        let manifest = self.read()?;
        let skills = checkout
            .skills()
            .into_iter()
            .map(|offered| {
                let saved = manifest.get(&offered.name);
                let is_installed = saved.is_some_and(|saved| saved.installed.is_some());
                let added_from = saved
                    .map(|saved| &saved.wanted.source)
                    .filter(|from| *from != source)
                    .cloned();
                OfferedSkill {
                    contents: source::read_contents(&checkout.folder(&offered)),
                    is_added: is_installed && added_from.is_none(),
                    is_taken: !is_installed
                        && added_from.is_none()
                        && self.folders.is_taken(&offered.name),
                    added_from,
                    offered,
                }
            })
            .collect();
        Ok(SkillSource {
            commit: checkout.commit.clone(),
            skills,
        })
    }

    fn download(&self, source: &str, commit: Option<&str>) -> Result<Checkout, String> {
        // Tests read from a folder.
        if self.protocols != "file" {
            check_url(source)?;
        }
        Checkout::download(&self.env, source, commit, self.protocols)
    }

    fn install(&self, source: &str, commit: Option<&str>, names: &[String]) -> Result<(), String> {
        // Before taking the turn, since the network can be slow.
        let checkout = self.download(source, commit)?;
        let offered = checkout.skills();
        let picked = names
            .iter()
            .map(|name| {
                offered
                    .iter()
                    .find(|skill| skill.name == *name)
                    .ok_or_else(|| format!("The repository has no skill named {name} any more."))
            })
            .collect::<Result<Vec<_>, _>>()?;

        let _turn = turn();
        let mut manifest = self.read()?;
        // All of them first, so none is installed when one can't be.
        for name in names {
            self.check_free(name, source, &manifest)?;
        }
        let mut linked = Ok(());
        for skill in picked {
            let folder = checkout.folder(skill);
            let hash = self.folders.install(&skill.name, &folder)?;
            manifest.insert(
                skill.name.clone(),
                Saved {
                    wanted: Wanted {
                        description: skill.description.clone(),
                        source: source.to_owned(),
                        commit: checkout.commit.clone(),
                    },
                    installed: Some(Installed {
                        commit: checkout.commit.clone(),
                        hash,
                    }),
                },
            );
            // After each one, so a failure never leaves files nobody owns.
            self.write(&manifest)?;
            // The other agents have it by now, so the rest are installed too.
            linked = linked.and(self.folders.link(&skill.name));
        }
        linked
    }

    /// Fails when installing would go over something that isn't rcode's.
    fn check_free(&self, name: &str, source: &str, manifest: &Manifest) -> Result<(), String> {
        let saved = manifest.get(name);
        if let Some(saved) = saved
            && saved.wanted.source != source
        {
            return Err(format!(
                "You already added {name} from {}. Remove that one first.",
                saved.wanted.source
            ));
        }
        match saved.and_then(|saved| saved.installed.as_ref()) {
            Some(installed) => {
                let folder = self.folders.shared(name);
                if folder.exists() && !is_as_written(&folder, installed) {
                    return Err(format!(
                        "You changed the files of {name} on this computer. Remove it and add it again to replace them."
                    ));
                }
                Ok(())
            }
            None if self.folders.is_taken(name) => Err(format!(
                "This computer already has a skill named {name} that rcode didn’t add. Remove that one first."
            )),
            None => Ok(()),
        }
    }

    fn remove(&self, name: &str) -> Result<(), String> {
        let mut manifest = self.read()?;
        let Some(saved) = manifest.get(name) else {
            return Ok(());
        };
        if saved.installed.is_some() {
            self.folders.remove(name)?;
        }
        manifest.remove(name);
        self.write(&manifest)
    }

    fn sync(&self, wanted: BTreeMap<String, Wanted>, removed: &[String]) -> Result<(), String> {
        for name in removed {
            let mut manifest = self.read()?;
            let is_changed = manifest
                .get(name)
                .is_some_and(|saved| self.status(name, saved) == Status::Changed);
            if is_changed {
                manifest.remove(name);
                self.write(&manifest)?;
            } else {
                self.remove(name)?;
            }
        }
        let mut manifest = self.read()?;
        for (name, wanted) in wanted {
            let is_hash = wanted.commit.len() >= 40
                && wanted.commit.bytes().all(|byte| byte.is_ascii_hexdigit());
            if !is_name(&name) || !is_hash || check_url(&wanted.source).is_err() {
                continue;
            }
            let installed = manifest.remove(&name).and_then(|saved| saved.installed);
            manifest.insert(name, Saved { wanted, installed });
        }
        self.write(&manifest)
    }
}

fn is_as_written(folder: &Path, installed: &Installed) -> bool {
    folders::hash(folder).is_ok_and(|hash| hash == installed.hash)
}

/// Whether a skill can have this name, which becomes a folder's.
fn is_name(name: &str) -> bool {
    name.len() <= 64
        && name.starts_with(|ch: char| ch.is_ascii_alphanumeric())
        && !name.ends_with('.')
        && name
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || "._-".contains(ch))
}
