//! Brings the conversations the CLIs had outside of rcode into it (FR-AG-8).
//! Like T3 Code, it reads the files of the CLIs that keep them open to read,
//! and asks the rest over ACP. Nothing of theirs is ever written.
mod acp;
mod claude;
mod codex;
mod gemini;
mod pi;

use super::{
    ProviderId, keys,
    sessions::{event::Event, replay::Transcript},
};
use crate::{app::AppHandle, cli::environment::Environment, history};
use serde::Serialize;
use serde_json::Value;
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    thread,
    time::UNIX_EPOCH,
};

/// Where a provider's earlier conversations are. Every provider has to say.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum History {
    /// Claude Code's `projects` folder.
    Claude,
    /// Codex's `sessions` folder.
    Codex,
    /// Gemini CLI's `tmp` folder. Its ACP mode loads them, but can't list them.
    Gemini,
    /// `session/list` and `session/load`, for any CLI that has both.
    Acp,
    /// Pi's `sessions` folder.
    Pi,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Ready,
    NotInstalled,
    SignedOut,
    /// This version of the CLI can't list its conversations.
    Unsupported,
}

/// One conversation of a CLI.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: String,
    pub title: Option<String>,
    /// The folder of its project.
    pub folder: String,
    /// The checkout it worked in, when that is another one.
    pub worktree: Option<String>,
    pub branch: Option<String>,
    pub updated_at: i64,
    /// The chat that already goes on with it.
    pub chat_id: Option<String>,
}

impl Session {
    fn new(id: String, cwd: &str, updated_at: i64) -> Self {
        let (folder, worktree) = project_of(cwd);
        Self {
            id,
            title: None,
            folder,
            worktree,
            branch: None,
            updated_at,
            chat_id: None,
        }
    }

    fn cwd(&self) -> &str {
        self.worktree.as_deref().unwrap_or(&self.folder)
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sessions {
    state: State,
    /// The latest first.
    sessions: Vec<Session>,
    /// How many were left out because their folder is gone, so their agent
    /// couldn't go on.
    missing: usize,
}

impl Sessions {
    fn empty(state: State) -> Self {
        Self {
            state,
            sessions: Vec::new(),
            missing: 0,
        }
    }

    fn found(sessions: Vec<Session>) -> Self {
        let all = sessions.len();
        let mut folders = HashMap::new();
        let mut sessions: Vec<_> = sessions
            .into_iter()
            .filter(|session| {
                let cwd = session.cwd().to_owned();
                *folders
                    .entry(cwd)
                    .or_insert_with_key(|cwd| Path::new(cwd).is_dir())
            })
            .collect();
        sessions.sort_by_key(|session| std::cmp::Reverse(session.updated_at));
        Self {
            state: State::Ready,
            missing: all - sessions.len(),
            sessions,
        }
    }
}

impl Sessions {
    /// Says which ones are chats already, and leaves out the rest of what
    /// rcode started, like its summaries.
    fn own(&mut self, chats: &HashMap<String, String>, started: &HashSet<String>) {
        for session in &mut self.sessions {
            session.chat_id = chats.get(&session.id).cloned();
        }
        self.sessions
            .retain(|session| session.chat_id.is_some() || !started.contains(&session.id));
    }
}

/// The ids of the conversations rcode started, one per line.
fn own_file(app: &AppHandle) -> Result<PathBuf, String> {
    let folder = app.path().app_data_dir();
    Ok(folder
        .map_err(|error| error.to_string())?
        .join("own-sessions"))
}

fn read_own(file: &Path) -> HashSet<String> {
    let text = fs::read_to_string(file).unwrap_or_default();
    text.lines().map(str::to_owned).collect()
}

fn note_own(file: &Path, session: &str) {
    let written = OpenOptions::new()
        .create(true)
        .append(true)
        .open(file)
        .and_then(|mut file| file.write_all(format!("{session}\n").as_bytes()));
    if let Err(error) = written {
        eprintln!("Couldn't note a conversation as rcode's own: {error}");
    }
}

/// Looks at what a session reports for the conversations it starts, to not
/// offer them later. Claude Code and Codex say in their files who started one.
pub fn own_sessions(
    app: &AppHandle,
    id: ProviderId,
    resumed: Option<String>,
) -> impl Fn(&[Event]) + Send + use<> {
    let says_itself = matches!(id.definition().history, History::Claude | History::Codex);
    let file = own_file(app).ok().filter(|_| !says_itself);
    let known = RefCell::new(resumed);
    move |events| {
        let Some(file) = &file else { return };
        for event in events {
            if let Event::Ready { native_id } = event
                && known.borrow().as_ref() != Some(native_id)
            {
                note_own(file, native_id);
                known.replace(Some(native_id.clone()));
            }
        }
    }
}

/// Lists the conversations a provider's CLI has on this computer.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn importable_sessions(app: AppHandle, id: ProviderId) -> Result<Sessions, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        let mut found = list(id, &keys::environment(id, false))?;
        let owners = history::native_sessions(&app, &app.state())?;
        found.own(&owners, &read_own(&own_file(&app)?));
        Ok(found)
    })
    .await
    .map_err(|_| "Could not read the conversations. Try again.".to_owned())?
}

/// Reads one of them whole. The page only names it, and this finds its file.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn read_importable_session(
    id: ProviderId,
    session: String,
    folder: String,
) -> Result<Transcript, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        read(id, &keys::environment(id, false), &session, &folder)
    })
    .await
    .map_err(|_| "Could not read this conversation. Try again.".to_owned())?
}

fn list(id: ProviderId, env: &Environment) -> Result<Sessions, String> {
    match id.definition().history {
        History::Claude => Ok(Sessions::found(claude::list(env))),
        History::Codex => Ok(Sessions::found(codex::list(env))),
        History::Gemini => Ok(Sessions::found(gemini::list(env))),
        History::Acp => acp::list(id, env),
        History::Pi => Ok(Sessions::found(pi::list(env))),
    }
}

fn read(
    id: ProviderId,
    env: &Environment,
    session: &str,
    folder: &str,
) -> Result<Transcript, String> {
    // It becomes part of a path, and later an argument of the CLI.
    let is_id = session.starts_with(|ch: char| ch.is_ascii_alphanumeric())
        && session.len() <= 200
        && session
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | ':'));
    if !is_id {
        return Err("This conversation can't be imported.".into());
    }
    let transcript = match id.definition().history {
        History::Claude => claude::read(env, session),
        History::Codex => codex::read(env, session),
        History::Gemini => gemini::read(env, session),
        History::Acp => return acp::read(id, env, session, folder),
        History::Pi => pi::read(env, session),
    };
    transcript.ok_or_else(|| "This conversation's file is gone or can't be read.".into())
}

/// The project a folder belongs to and, when the folder is in a linked git
/// worktree, that folder. It reads what git left there instead of running it,
/// since there can be hundreds.
fn project_of(cwd: &str) -> (String, Option<String>) {
    let main = Path::new(cwd).ancestors().find_map(|folder| {
        let link = folder.join(".git");
        if link.is_dir() {
            return Some(None);
        }
        let link = fs::read_to_string(link).ok()?;
        let git = Path::new(link.strip_prefix("gitdir:")?.trim());
        let worktrees = git.parent()?;
        let repository = worktrees.parent()?;
        if worktrees.file_name()? != "worktrees" || repository.file_name()? != ".git" {
            return Some(None);
        }
        // A project can be a folder inside of its repository.
        let inside = Path::new(cwd).strip_prefix(folder).ok()?;
        let main = repository.parent()?.join(inside);
        // Joining nothing leaves a slash at the end.
        let main: PathBuf = main.components().collect();
        Some(main.is_dir().then_some(main))
    });
    match main.flatten() {
        Some(main) => (main.to_string_lossy().into_owned(), Some(cwd.to_owned())),
        None => (cwd.to_owned(), None),
    }
}

/// The first line of a message, short enough for a title.
fn title_of(text: &str) -> Option<String> {
    let line = text.lines().map(str::trim).find(|line| !line.is_empty())?;
    let mut title: String = line.chars().take(100).collect();
    if title.len() < line.len() {
        title.push('…');
    }
    Some(title)
}

fn modified(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|file| file.modified())
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |time| time.as_millis() as i64)
}

fn entries(folder: &Path) -> Vec<PathBuf> {
    fs::read_dir(folder)
        .map(|entries| entries.flatten().map(|entry| entry.path()).collect())
        .unwrap_or_default()
}

/// The records of a file with one JSON value per line, compressed or not. A
/// line that can't be read is left out: the last one can be half written.
fn records(path: &Path, limit: u64) -> Option<impl Iterator<Item = Value> + use<>> {
    let file = File::open(path).ok()?;
    let is_compressed = path.extension().is_some_and(|extension| extension == "zst");
    let reader: Box<dyn Read> = if is_compressed {
        Box::new(ruzstd::decoding::StreamingDecoder::new(BufReader::new(file)).ok()?)
    } else {
        Box::new(file)
    };
    let mut reader = BufReader::with_capacity(64 * 1024, reader.take(limit));
    let mut line = Vec::new();
    Some(std::iter::from_fn(move || {
        loop {
            line.clear();
            if reader.read_until(b'\n', &mut line).ok()? == 0 {
                return None;
            }
            if let Ok(value) = serde_json::from_slice(&line) {
                return Some(value);
            }
        }
    }))
}

/// Runs something over many files at once, since most of it is waiting for the
/// disk.
fn each<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> Option<R> + Sync) -> Vec<R> {
    let next = AtomicUsize::new(0);
    let results = Mutex::new(Vec::new());
    thread::scope(|scope| {
        for _ in 0..items.len().min(6) {
            scope.spawn(|| {
                while let Some(item) = items.get(next.fetch_add(1, Ordering::Relaxed)) {
                    if let Some(result) = work(item) {
                        results.lock().unwrap().push(result);
                    }
                }
            });
        }
    });
    results.into_inner().unwrap()
}

#[cfg(test)]
mod tests;
