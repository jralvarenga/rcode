//! Where the agents of this computer look for skills.
use super::source::read_skill;
use crate::{agents::ProviderId, cli::environment::Environment};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
};

/// Far more than a skill needs, so a bigger one is a mistake.
const MAX_FILES: usize = 5000;
const MAX_BYTES: u64 = 100 * 1024 * 1024;
/// Finder writes these by itself.
const IGNORED: [&str; 2] = [".git", ".DS_Store"];
/// What a skill's own scripts leave in its folder, which nobody changed by hand.
const GENERATED: [&str; 2] = ["__pycache__", "node_modules"];

/// A skill rcode didn't add.
#[derive(Debug, Serialize)]
pub struct FoundSkill {
    name: String,
    description: String,
    /// The first folder it's in, from `~`.
    folder: String,
    pub agents: Vec<ProviderId>,
}

struct Place {
    folder: PathBuf,
    agents: &'static [ProviderId],
}

pub(super) struct Folders {
    home: PathBuf,
    /// The folder every agent but Claude reads.
    shared: PathBuf,
    claude: PathBuf,
    others: Vec<Place>,
    /// The agents installed here.
    pub agents: Vec<ProviderId>,
}

use ProviderId::{Antigravity, Claude, Copilot, Gemini, Grok, Muse, Openai, Opencode, Pi};

const SHARED_BY: &[ProviderId] = &[
    Openai,
    Grok,
    Opencode,
    Copilot,
    Pi,
    Muse,
    Antigravity,
    Gemini,
];

impl Folders {
    pub fn new(env: &Environment) -> Self {
        let home = env.home().to_owned();
        let at = |folder: &str, agents| Place {
            folder: home.join(folder),
            agents,
        };
        let others = vec![
            Place {
                folder: env.data_home("CODEX_HOME", ".codex").join("skills"),
                agents: &[Openai],
            },
            at(".cursor/skills", &[Grok]),
            Place {
                folder: env.data_home("GROK_HOME", ".grok").join("skills"),
                agents: &[Grok],
            },
            Place {
                folder: env
                    .data_home("XDG_CONFIG_HOME", ".config")
                    .join("opencode/skills"),
                agents: &[Opencode],
            },
            at(".copilot/skills", &[Copilot]),
            at(".pi/agent/skills", &[Pi]),
            at(".gemini/skills", &[Gemini, Antigravity]),
            at(".gemini/config/skills", &[Antigravity]),
            at(".gemini/antigravity-cli/skills", &[Antigravity]),
        ];
        // Kiro and fx only read it for sure inside of a project.
        let agents = [Openai, Claude]
            .iter()
            .chain(&SHARED_BY[1..])
            .copied()
            .filter(|id| id.binaries().iter().any(|name| env.resolve(name).is_some()))
            .collect();
        Self {
            shared: home.join(".agents/skills"),
            claude: env.data_home("CLAUDE_CONFIG_DIR", ".claude").join("skills"),
            others,
            agents,
            home,
        }
    }

    /// Where rcode's copy of a skill is.
    pub fn shared(&self, name: &str) -> PathBuf {
        self.shared.join(name)
    }

    /// The agents on this computer that have rcode's copy.
    pub fn agents_with(&self, name: &str) -> Vec<ProviderId> {
        let is_linked = self.is_claude_shared() || self.is_own_link(name);
        self.agents
            .iter()
            .copied()
            .filter(|id| *id != Claude || is_linked)
            .collect()
    }

    /// Whether Claude's folder is a link to the shared one, so it reads that.
    fn is_claude_shared(&self) -> bool {
        is_same_place(&self.claude, &self.shared)
    }

    /// Whether something is already where a skill with this name would go.
    pub fn is_taken(&self, name: &str) -> bool {
        [&self.shared, &self.claude]
            .iter()
            .any(|folder| folder.join(name).symlink_metadata().is_ok())
    }

    /// Copies a skill in, replacing rcode's earlier copy at once, and returns
    /// the hash of its files.
    pub fn install(&self, name: &str, from: &Path) -> Result<String, String> {
        let failed = |error: io::Error| format!("{name} couldn't be installed. {error}");
        fs::create_dir_all(&self.shared).map_err(failed)?;
        // Beside the skills and not in them, or agents would find it there.
        let staging = tempfile::Builder::new()
            .prefix(".rcode-")
            .tempdir_in(self.shared.parent().unwrap_or(&self.home))
            .map_err(failed)?;
        let new = staging.path().join("new");
        copy(from, &new).map_err(failed)?;
        let hash = hash(&new).map_err(failed)?;
        let target = self.shared(name);
        let old = staging.path().join("old");
        let has_old = target.symlink_metadata().is_ok();
        if has_old {
            fs::rename(&target, &old).map_err(failed)?;
        }
        if let Err(error) = fs::rename(&new, &target) {
            if has_old {
                let _ = fs::rename(&old, &target);
            }
            return Err(failed(error));
        }
        Ok(hash)
    }

    /// Gives a skill to Claude, when it's installed and has none of its own
    /// with that name.
    pub fn link(&self, name: &str) -> Result<(), String> {
        let link = self.claude.join(name);
        if !self.agents.contains(&Claude) || self.is_claude_shared() {
            return Ok(());
        }
        if link.symlink_metadata().is_ok() {
            // A copy, where there are no links, has to follow an update.
            if cfg!(unix) || !self.is_own_link(name) {
                return Ok(());
            }
            fs::remove_dir_all(&link).map_err(|error| error.to_string())?;
        }
        fs::create_dir_all(&self.claude)
            .and_then(|()| make_link(&self.shared(name), &link))
            .map_err(|error| format!("{name} couldn't be given to Claude. {error}"))
    }

    fn is_own_link(&self, name: &str) -> bool {
        let link = self.claude.join(name);
        let target = self.shared(name);
        if cfg!(unix) {
            fs::read_link(&link).is_ok_and(|to| to == target || is_same_place(&link, &target))
        } else {
            matches!((hash(&link), hash(&target)), (Ok(a), Ok(b)) if a == b)
        }
    }

    /// Removes rcode's copy and what leads to it, and nothing else.
    pub fn remove(&self, name: &str) -> Result<(), String> {
        let failed = |error: io::Error| format!("{name} couldn't be removed. {error}");
        if !self.is_claude_shared() && self.is_own_link(name) {
            let link = self.claude.join(name);
            if cfg!(unix) {
                fs::remove_file(link).map_err(failed)?;
            } else {
                fs::remove_dir_all(link).map_err(failed)?;
            }
        }
        let folder = self.shared(name);
        // Someone may have put a link to their own copy there since.
        if folder.symlink_metadata().is_ok_and(|data| data.is_dir()) {
            fs::remove_dir_all(folder).map_err(failed)?;
        }
        Ok(())
    }

    /// The skills that aren't rcode's, each once with every agent that has it.
    pub fn find(&self, is_own: impl Fn(&str) -> bool) -> Vec<FoundSkill> {
        let shared = Place {
            folder: self.shared.clone(),
            agents: SHARED_BY,
        };
        let claude = Place {
            folder: self.claude.clone(),
            agents: &[Claude],
        };
        let mut found: BTreeMap<String, FoundSkill> = BTreeMap::new();
        for place in [&shared, &claude].into_iter().chain(&self.others) {
            for entry in fs::read_dir(&place.folder).into_iter().flatten().flatten() {
                let folder = entry.path();
                let file = entry.file_name().to_string_lossy().into_owned();
                // Any of these folders can be a link to the shared one.
                let is_rcodes = is_own(&file)
                    && (is_same_place(&folder, &self.shared(&file))
                        || (place.folder == self.claude && self.is_own_link(&file)));
                if file.starts_with('.') || is_rcodes {
                    continue;
                }
                let Some((name, description)) = read_skill(&folder) else {
                    continue;
                };
                let skill = found.entry(name.clone()).or_insert_with(|| FoundSkill {
                    name,
                    description,
                    folder: self.shorten(&folder),
                    agents: Vec::new(),
                });
                for id in place.agents {
                    if self.agents.contains(id) && !skill.agents.contains(id) {
                        skill.agents.push(*id);
                    }
                }
            }
        }
        let mut found: Vec<_> = found.into_values().collect();
        for skill in &mut found {
            skill
                .agents
                .sort_by_key(|id| self.agents.iter().position(|agent| agent == id));
        }
        found
    }

    fn shorten(&self, folder: &Path) -> String {
        match folder.strip_prefix(&self.home) {
            Ok(rest) => Path::new("~").join(rest).display().to_string(),
            Err(_) => folder.display().to_string(),
        }
    }
}

fn is_same_place(one: &Path, other: &Path) -> bool {
    matches!((one.canonicalize(), other.canonicalize()), (Ok(a), Ok(b)) if a == b)
}

#[cfg(unix)]
fn make_link(target: &Path, link: &Path) -> io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

/// Links need special rights on Windows, so it's a copy there.
#[cfg(not(unix))]
fn make_link(target: &Path, link: &Path) -> io::Result<()> {
    copy(target, link)
}

/// The files in a folder, by their path from it and in order. Links are left
/// out, since they could lead anywhere.
fn files(folder: &Path, ignored: &[&str]) -> io::Result<Vec<PathBuf>> {
    let mut all = Vec::new();
    let mut folders = vec![PathBuf::new()];
    let mut bytes = 0;
    while let Some(path) = folders.pop() {
        for entry in fs::read_dir(folder.join(&path))? {
            let entry = entry?;
            if ignored.iter().any(|name| entry.file_name() == *name) {
                continue;
            }
            let kind = entry.file_type()?;
            let path = path.join(entry.file_name());
            if kind.is_dir() {
                folders.push(path);
            } else if kind.is_file() {
                bytes += entry.metadata()?.len();
                all.push(path);
            }
            if all.len() > MAX_FILES || bytes > MAX_BYTES {
                return Err(io::Error::other("It's too big for a skill."));
            }
        }
    }
    all.sort();
    Ok(all)
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for path in files(from, &IGNORED)? {
        let target = to.join(&path);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(from.join(&path), target)?;
    }
    Ok(())
}

/// Tells whether two folders have the same files.
pub(super) fn hash(folder: &Path) -> io::Result<String> {
    let mut hasher = Sha256::new();
    for path in files(folder, &[&IGNORED[..], &GENERATED].concat())? {
        let content = fs::read(folder.join(&path))?;
        let name = path.to_string_lossy().replace('\\', "/");
        hasher.update((name.len() as u64).to_le_bytes());
        hasher.update(name.as_bytes());
        hasher.update((content.len() as u64).to_le_bytes());
        hasher.update(&content);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
}
