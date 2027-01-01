//! Live conversations with the agent CLIs (FR-AG-2, FR-CH-1).
pub(super) mod acp;
mod adapter;
pub(super) mod claude;
pub(super) mod codex;
mod diff;
pub(super) mod event;
pub(super) use event::CommandOption;
mod host;
mod journal;
mod pi;
pub(super) mod replay;
pub(crate) mod risk;
mod servers;
mod shell;
pub mod snapshot;
mod text;
mod undo;

use super::{
    ProviderId, keys,
    locate::locate,
    probe::{self, run},
    tools::{AgentTools, TOKEN_VARIABLE, ToolAccess, ToolSet},
};
use crate::app::{AppHandle, Channel, Response, State, Upload};
use crate::{
    cli::environment::{self, Environment},
    mcp::{ServerAccess, found},
    workspaces,
};
use base64::Engine;
use event::{Answer, Attachment, Mention, Settings, Turn};
use host::{Input, Launch};
use journal::{Batch, Journal};
use serde::Serialize;
use snapshot::Snapshots;
use std::{
    collections::HashMap,
    ffi::OsString,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError, atomic::AtomicBool, mpsc},
};

/// Past this, an image goes to the agent as a file instead of in the message.
const MAX_IMAGE_BYTES: u64 = 5 * 1024 * 1024;

/// A chat's agent, and what it said that the page hasn't saved.
struct Session {
    /// The page's name for it, to tell it from one that replaced it.
    id: String,
    input: mpsc::Sender<Input>,
    journal: Arc<Journal>,
    /// The last message its agent got.
    last_turn: Option<String>,
}

/// Settings OpenCode reads from its environment.
const OPENCODE_CONFIG: &str = "OPENCODE_CONFIG_CONTENT";

#[derive(Default)]
pub struct SessionState(Mutex<HashMap<String, Session>>);

/// A session as a page that starts finds it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenSession {
    chat_id: String,
    session: String,
}

/// Every session a page that starts finds.
#[derive(Serialize)]
pub struct OpenSessions {
    /// Tells this process from the one before it, which ended with its agents.
    run: &'static str,
    sessions: Vec<OpenSession>,
}

/// What a page that takes over a session has to know.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attached {
    /// The last message its agent got, which the page before may not have
    /// known when it left.
    last_turn: Option<String>,
}

impl SessionState {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Session>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn send(&self, chat: &str, input: Input) -> Result<(), String> {
        let mut sessions = self.lock();
        let session = sessions
            .get_mut(chat)
            .ok_or("This chat isn't connected to its agent.")?;
        let turn = match &input {
            Input::Turn(turn) => Some(turn.id.clone()),
            _ => None,
        };
        session
            .input
            .send(input)
            .map_err(|_| "This chat isn't connected to its agent.")?;
        if turn.is_some() {
            session.last_turn = turn;
        }
        Ok(())
    }

    pub fn stop(&self, chat: &str) {
        if let Some(session) = self.lock().remove(chat) {
            let _ = session.input.send(Input::Stop);
        }
    }

    /// Stops a session along with the commands its agent still runs.
    fn end(&self, chat: &str) {
        if let Some(session) = self.lock().remove(chat) {
            let _ = session.input.send(Input::End(host::Ending::default()));
        }
    }

    /// Stops every session along with what their agents still run.
    pub fn end_all(&self) {
        for (_, session) in self.lock().drain() {
            let _ = session.input.send(Input::End(host::Ending::default()));
        }
    }

    /// A session holds its own sender, so dropping ours wouldn't end it.
    fn insert(&self, chat: String, session: Session) {
        if let Some(replaced) = self.lock().insert(chat, session) {
            let _ = replaced.input.send(Input::Stop);
        }
    }

    fn list(&self) -> Vec<OpenSession> {
        self.lock()
            .iter()
            .map(|(chat_id, session)| OpenSession {
                chat_id: chat_id.clone(),
                session: session.id.clone(),
            })
            .collect()
    }

    /// Gives a session to another page, from the batch after the last one it
    /// has. `None` when it's another session by now, or some of it is gone.
    fn attach(&self, chat: &str, id: &str, after: u64, events: Channel<Batch>) -> Option<Attached> {
        let sessions = self.lock();
        let session = sessions.get(chat).filter(|session| session.id == id)?;
        session.journal.attach(after, events).then(|| Attached {
            last_turn: session.last_turn.clone(),
        })
    }

    fn saved(&self, chat: &str, id: &str, seq: u64) {
        if let Some(session) = self.lock().get(chat).filter(|session| session.id == id) {
            session.journal.saved(seq);
        }
    }
}

/// Connects a chat to an agent, replacing the agent it had. The process starts
/// in the background, and any failure is reported with the first message.
/// `resume` is the conversation the agent already has about this chat, from
/// before rcode was closed, and `other_folders` the rest of the project's, which
/// the agent may work in too (FR-PR-2). `follow_changes` lists the files each turn
/// changed, which one that only reads doesn't need. `folder_of` is the chat
/// whose own folder a chat without a project works in, when that isn't its own:
/// a side chat works in the folder of the chat it's about. `suggest` offers what the
/// person may write next after each reply, which a session nobody types in
/// doesn't need. `tools` lets the agent start and follow other chats through
/// rcode's own tools (FR-OR-6), and `servers` gives it the MCP servers of
/// Settings (FR-AG-6). `session` names it, so that a page that starts later can
/// go on with it.
#[cfg_attr(feature = "desktop", tauri::command)]
#[expect(clippy::too_many_arguments, reason = "each is part of the command")]
pub async fn open_session(
    app: AppHandle,
    state: State<'_, SessionState>,
    agent_tools: State<'_, AgentTools>,
    chat_id: String,
    provider: ProviderId,
    folder: Option<String>,
    folder_of: Option<String>,
    other_folders: Vec<String>,
    settings: Settings,
    resume: Option<String>,
    follow_changes: bool,
    suggest: bool,
    tools: ToolSet,
    servers: bool,
    session: String,
    events: Channel<Batch>,
) -> Result<(), String> {
    let uploads = chat_dir(&app, "attachments", &chat_id)?;
    let owner = folder_of.as_deref().unwrap_or(&chat_id);
    let folders = work_folders(&app, folder, &other_folders, owner)?;
    let snapshots = follow_changes.then(|| Snapshots::new(&folders));
    // It becomes an argument of the CLI, so it can't look like an option.
    let resume = resume.filter(|id| is_session_id(id));
    // Without them the agent still works, it just works alone.
    let has_tools = tools != ToolSet::None;
    let access = (has_tools || servers)
        .then(|| agent_tools.admit(&app, &chat_id, tools).ok())
        .flatten();
    // Unlike the tools, it can't go on without these: the servers the person
    // left out would run.
    let servers = access
        .as_ref()
        .filter(|_| servers)
        .map(|access| ServerAccess::new(&app, access))
        .transpose()?;
    let tools = access.filter(|_| has_tools);
    let launch: Launch = Box::new(move |settings, resume| {
        prepare(
            provider,
            &folders,
            &uploads,
            settings,
            resume,
            suggest,
            tools.as_ref(),
            servers.as_ref(),
            &keys::environment(provider, false),
        )
    });
    let journal = Arc::new(Journal::new(events));
    let kept = Arc::clone(&journal);
    let note = super::import::own_sessions(&app, provider, resume.clone());
    let sink = Box::new(move |batch: Vec<event::Event>| {
        note(&batch);
        kept.push(batch);
    });
    state.stop(&chat_id);
    let input = host::start(launch, settings.restricted(), resume, snapshots, sink);
    state.insert(
        chat_id,
        Session {
            id: session,
            input,
            journal,
            last_turn: None,
        },
    );
    Ok(())
}

fn is_session_id(id: &str) -> bool {
    !id.starts_with('-')
        && !id.is_empty()
        && id
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.' | ':'))
}

#[cfg_attr(feature = "desktop", tauri::command)]
#[expect(clippy::too_many_arguments, reason = "each is part of the command")]
pub async fn send_turn(
    app: AppHandle,
    state: State<'_, SessionState>,
    chat_id: String,
    turn_id: String,
    text: String,
    attachments: Vec<String>,
    settings: Settings,
    suggest: bool,
    mentions: Vec<Mention>,
    goal: Option<String>,
    command: Option<String>,
) -> Result<(), String> {
    let uploads = chat_dir(&app, "attachments", &chat_id)?;
    let attachments = attachments
        .iter()
        .map(|name| attachment(&uploads, name))
        .collect::<Result<_, _>>()?;
    let turn = Turn {
        id: turn_id,
        text,
        attachments,
        settings: settings.restricted(),
        suggest,
        mentions,
        command: command.filter(|command| command.starts_with('/')),
        goal: goal.filter(|goal| !goal.trim().is_empty()),
    };
    state.send(&chat_id, Input::Turn(turn))
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn interrupt_turn(state: State<'_, SessionState>, chat_id: String) -> Result<(), String> {
    state.send(&chat_id, Input::Interrupt)
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn answer_request(
    state: State<'_, SessionState>,
    chat_id: String,
    request_id: String,
    answer: Answer,
) -> Result<(), String> {
    let input = Input::Respond {
        id: request_id,
        answer,
    };
    state.send(&chat_id, input)
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn close_session(
    state: State<'_, SessionState>,
    agent_tools: State<'_, AgentTools>,
    chat_id: String,
    ends_commands: bool,
) {
    agent_tools.dismiss(&chat_id);
    if ends_commands {
        state.end(&chat_id);
    } else {
        state.stop(&chat_id);
    }
}

/// Whether the commands of closed sessions are still being ended.
pub fn is_ending() -> bool {
    host::Ending::is_any()
}

/// The sessions that go on without the page that opened them. A page that
/// starts takes over the ones it knows and closes the rest.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn list_sessions(state: State<'_, SessionState>) -> OpenSessions {
    static RUN: LazyLock<String> = LazyLock::new(|| {
        let started = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        format!("{}-{}", std::process::id(), started.as_nanos())
    });
    OpenSessions {
        run: &RUN,
        sessions: state.list(),
    }
}

/// Goes on with a session another page opened, from the batch after `after`.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn attach_session(
    state: State<'_, SessionState>,
    chat_id: String,
    session: String,
    after: u64,
    events: Channel<Batch>,
) -> Option<Attached> {
    state.attach(&chat_id, &session, after, events)
}

/// Says that everything a session said up to a batch is saved with its chat.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn note_session_saved(
    state: State<'_, SessionState>,
    chat_id: String,
    session: String,
    seq: u64,
) {
    state.saved(&chat_id, &session, seq);
}

/// Saves a file sent with a message and returns the name to send it by. The
/// body is the file itself, and the headers say which chat and what name.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_attachment(app: AppHandle, file: Upload<'_>) -> Result<String, String> {
    let header = |name: &str| percent_decode(file.headers.get(name)?);
    let (Some(chat), Some(name)) = (header("chat-id"), header("file-name")) else {
        return Err("The file has no name.".into());
    };
    let Some(bytes) = &file.bytes else {
        return Err("The file couldn't be read.".into());
    };
    let folder = chat_dir(&app, "attachments", &chat)?;
    save_new(&folder, &name, bytes).map_err(|error| format!("The file couldn't be saved. {error}"))
}

/// Reads back a file that was saved for a chat, to show it again.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn read_attachment(
    app: AppHandle,
    chat_id: String,
    name: String,
) -> Result<Response, String> {
    let path = saved_file(&chat_dir(&app, "attachments", &chat_id)?, &name)?;
    fs::read(path)
        .map(Response::new)
        .map_err(|error| format!("{name} couldn't be read. {error}"))
}

/// Deletes rcode's copy of a file that was taken out of a chat.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_attachment(
    app: AppHandle,
    chat_id: String,
    name: String,
) -> Result<(), String> {
    let path = saved_file(&chat_path(&app, "attachments", &chat_id)?, &name)?;
    fs::remove_file(path).map_err(|error| format!("{name} couldn't be deleted. {error}"))
}

/// Saves bytes as a new attachment of a chat, as a guest's file the person
/// sends, and returns its name.
pub(crate) fn add_attachment(
    app: &AppHandle,
    chat: &str,
    name: &str,
    bytes: &[u8],
) -> Result<String, String> {
    let folder = chat_dir(app, "attachments", chat)?;
    save_new(&folder, name, bytes).map_err(|error| format!("{name} couldn't be saved. {error}"))
}

/// A saved attachment of a chat in the data folder `data`, which guests of
/// the chat may open.
pub(crate) fn attachment_in(data: &Path, chat: &str, name: &str) -> Result<PathBuf, String> {
    let valid = |ch: char| ch.is_ascii_alphanumeric() || ch == '-';
    if chat.is_empty() || !chat.chars().all(valid) {
        return Err("This chat can't be opened.".into());
    }
    saved_file(&data.join("attachments").join(chat), name)
}

/// Counts only the attachment copies rcode keeps for this chat.
pub(crate) fn attachment_bytes(app: &AppHandle, chat_id: &str) -> Result<u64, String> {
    let path = chat_path(app, "attachments", chat_id)?;
    let entries = match fs::read_dir(path) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error.to_string()),
    };
    let mut bytes = 0;
    for entry in entries {
        let metadata = match entry.and_then(|entry| entry.metadata()) {
            Ok(metadata) => metadata,
            // A draft can lose an attachment while the panel updates.
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.to_string()),
        };
        if metadata.is_file() {
            bytes += metadata.len();
        }
    }
    Ok(bytes)
}

pub(crate) fn percent_decode(value: &str) -> Option<String> {
    let mut bytes = Vec::new();
    let mut rest = value.bytes();
    while let Some(byte) = rest.next() {
        bytes.push(if byte == b'%' {
            let digits = [rest.next()?, rest.next()?];
            u8::from_str_radix(std::str::from_utf8(&digits).ok()?, 16).ok()?
        } else {
            byte
        });
    }
    String::from_utf8(bytes).ok()
}

/// Saves a file under a name no other file of the chat has, without any folder
/// in it. The files of a message are saved at the same time and pasted images
/// share one name, so the name is claimed by creating it.
fn save_new(folder: &Path, name: &str, bytes: &[u8]) -> io::Result<String> {
    let name: String = name
        .chars()
        .map(|ch| {
            // What no system's file names can have. Windows refuses the most.
            if matches!(ch, '/' | '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*') || ch.is_control()
            {
                '-'
            } else {
                ch
            }
        })
        .collect();
    let name = name.trim_start_matches('.');
    let name = if name.is_empty() { "file" } else { name };
    let mut index = 1;
    loop {
        let name = if index == 1 {
            name.to_owned()
        } else {
            format!("{index}-{name}")
        };
        match fs::File::create_new(folder.join(&name)) {
            Ok(mut file) => return file.write_all(bytes).map(|()| name),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => index += 1,
            Err(error) => return Err(error),
        }
    }
}

/// Finds a file saved for a chat. It is never a path from the webview.
fn saved_file(uploads: &Path, name: &str) -> Result<PathBuf, String> {
    let mut parts = Path::new(name).components();
    let is_name = matches!(
        (parts.next(), parts.next()),
        (Some(std::path::Component::Normal(_)), None)
    );
    let path = uploads.join(name);
    if is_name && path.is_file() {
        Ok(path)
    } else {
        Err(format!("{name} is no longer available."))
    }
}

fn attachment(uploads: &Path, name: &str) -> Result<Attachment, String> {
    let path = saved_file(uploads, name)?;
    let extension = path
        .extension()
        .map(|ext| ext.to_string_lossy().to_lowercase());
    let mime = match extension.as_deref() {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("webp") => Some("image/webp"),
        _ => None,
    };
    let small = path
        .metadata()
        .is_ok_and(|data| data.len() <= MAX_IMAGE_BYTES);
    let image = mime.filter(|_| small).and_then(|mime| {
        let data = base64::engine::general_purpose::STANDARD.encode(fs::read(&path).ok()?);
        Some((mime.to_owned(), data))
    });
    Ok(Attachment {
        path: path.to_string_lossy().into_owned(),
        image,
    })
}

/// Takes back the edits of a reply, all or none. A file that has changed since
/// stays as it is, and the reason is returned.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn undo_changes(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    other_folders: Vec<String>,
    diffs: Vec<diff::FileDiff>,
) -> Result<(), String> {
    let folders = work_folders(&app, folder, &other_folders, &chat_id)?;
    crate::app::async_runtime::spawn_blocking(move || undo::undo(&folders, &diffs))
        .await
        .map_err(|_| "The changes couldn't be undone. Try again.".to_owned())?
}

/// Shows a file an agent mentions in the system's file manager. It isn't
/// opened, since opening a script would run it.
#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn show_file(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    other_folders: Vec<String>,
    path: String,
) -> Result<(), String> {
    let folders = work_folders(&app, folder, &other_folders, &chat_id)?;
    crate::app::async_runtime::spawn_blocking(move || {
        let path = find(&folders, &path).map_or_else(|| inside(&folders, &path), Ok)?;
        tauri_plugin_opener::reveal_item_in_dir(path)
            .map_err(|error| format!("The file couldn't be shown. {error}"))
    })
    .await
    .map_err(|_| "The file couldn't be shown. Try again.".to_owned())?
}

/// Finds the file an agent names, or `None` when the chat's folders don't have
/// it or several files could be the one.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn find_file(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    other_folders: Vec<String>,
    path: String,
) -> Result<Option<PathBuf>, String> {
    let folders = work_folders(&app, folder, &other_folders, &chat_id)?;
    crate::app::async_runtime::spawn_blocking(move || find(&folders, &path))
        .await
        .map_err(|_| "The file couldn't be looked up. Try again.".to_owned())
}

/// The kinds of video a reply can show, which the webview can play.
#[cfg(any(feature = "desktop", test))]
const VIDEO_EXTENSIONS: [&str; 5] = ["mp4", "m4v", "mov", "webm", "ogv"];

/// Finds a video a reply shows and lets the webview stream that one file
/// through the asset protocol, whose scope starts empty. It is read from this
/// computer, so showing it sends nothing anywhere.
#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn video_file(
    window: tauri::AppHandle,
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    other_folders: Vec<String>,
    path: String,
) -> Result<PathBuf, String> {
    let folders = work_folders(&app, folder, &other_folders, &chat_id)?;
    let found =
        crate::app::async_runtime::spawn_blocking(move || find_media(&folders, &path, &VIDEO))
            .await
            .map_err(|_| "The video couldn't be looked up. Try again.".to_owned())??;
    use tauri::Manager;
    window
        .asset_protocol_scope()
        .allow_file(&found)
        .map_err(|error| format!("The video couldn't be opened. {error}"))?;
    Ok(found)
}

/// A file of the chat's folders, as text.
#[derive(Debug, Serialize)]
pub struct TextFile {
    /// Relative to the folder its agent works in, when it's inside.
    path: String,
    text: String,
}

/// Reads a text file of the chat's folders, to show it beside the chat.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn text_file(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    other_folders: Vec<String>,
    path: String,
) -> Result<TextFile, String> {
    let folders = work_folders(&app, folder, &other_folders, &chat_id)?;
    crate::app::async_runtime::spawn_blocking(move || read_text_file(&folders, &path))
        .await
        .map_err(|_| "The file couldn't be read. Try again.".to_owned())?
}

fn read_text_file(folders: &[PathBuf], path: &str) -> Result<TextFile, String> {
    use io::Read as _;

    let name = Path::new(path)
        .file_name()
        .map_or(path.into(), std::ffi::OsStr::to_string_lossy);
    // A pipe or a device would never end.
    let found = find(folders, path)
        .or_else(|| find_from_repository(folders, path))
        .ok_or_else(|| format!("{name} isn't in the chat's folders."))?;
    let failed = |error: io::Error| format!("{name} couldn't be read. {error}");
    let mut bytes = Vec::new();
    io::Read::take(fs::File::open(&found).map_err(failed)?, MAX_TEXT_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(failed)?;
    if bytes.len() as u64 > MAX_TEXT_FILE {
        return Err(format!("{name} is larger than 2 MB."));
    }
    let text = String::from_utf8(bytes)
        .ok()
        .filter(|text| !text.contains('\0'))
        .ok_or_else(|| format!("{name} isn't a text file."))?;
    let path = folders[0]
        .canonicalize()
        .ok()
        .and_then(|folder| Some(found.strip_prefix(folder).ok()?.to_path_buf()))
        .unwrap_or(found);
    Ok(TextFile {
        path: path.to_string_lossy().into_owned(),
        text,
    })
}

/// Largest file shown beside a chat.
const MAX_TEXT_FILE: u64 = 2 * 1024 * 1024;

/// A path from a folder above, as a diff of the repository names files when
/// the project is one folder of it. Only one inside the chat's folders counts.
fn find_from_repository(folders: &[PathBuf], path: &str) -> Option<PathBuf> {
    let relative = Path::new(path);
    let is_plain = relative.is_relative()
        && relative
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)));
    if !is_plain {
        return None;
    }
    folders
        .iter()
        .filter_map(|folder| folder.canonicalize().ok())
        .flat_map(|folder| {
            folder
                .ancestors()
                .skip(1)
                .map(|above| above.join(relative))
                .collect::<Vec<_>>()
        })
        .find_map(|full| {
            inside(folders, &full.to_string_lossy())
                .ok()
                .filter(|found| found.is_file())
        })
}

/// Reads an HTML page or image from the chat's workspace for an inline reply.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn page_file(
    app: AppHandle,
    chat_id: String,
    folder: Option<String>,
    other_folders: Vec<String>,
    path: String,
    is_image: bool,
) -> Result<Response, String> {
    let mut folders = work_folders(&app, folder, &other_folders, &chat_id)?;
    if is_image {
        // Where pictures of the built-in browser are saved.
        folders.push(chat_path(&app, "attachments", &chat_id)?);
    }
    crate::app::async_runtime::spawn_blocking(move || {
        read_page_file(&folders, &path, if is_image { &IMAGE } else { &PAGE })
    })
    .await
    .map_err(|_| "The file couldn't be read. Try again.".to_owned())?
    .map(Response::new)
}

/// An image a reply names, as `page_file` finds it: among the chat's folders
/// and the pictures of its browser, never outside them. With it come the
/// folders of the chat, none for a picture rcode saved itself.
pub(crate) fn reply_image(
    app: &AppHandle,
    chat_id: &str,
    folder: Option<String>,
    other_folders: &[String],
    path: &str,
) -> Result<(PathBuf, Vec<PathBuf>), String> {
    let mut folders = work_folders(app, folder, other_folders, chat_id)?;
    let saved = chat_path(app, "attachments", chat_id)?;
    folders.push(saved.clone());
    let found = find_media(&folders, path, &IMAGE)?;
    let real = inside(&folders, &found.to_string_lossy())?;
    folders.pop();
    if saved
        .canonicalize()
        .is_ok_and(|saved| real.starts_with(saved))
    {
        folders.clear();
    }
    Ok((real, folders))
}

/// The chat's copy of one of its files.
pub(crate) fn attachment_file(
    app: &AppHandle,
    chat_id: &str,
    saved: &str,
) -> Result<PathBuf, String> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    attachment_in(&data, chat_id, saved)
}

fn read_page_file(folders: &[PathBuf], path: &str, media: &Media) -> Result<Vec<u8>, String> {
    let found = find_media(folders, path, media)?;
    let found = inside(folders, &found.to_string_lossy())?;
    let size = found.metadata().map_err(|error| error.to_string())?.len();
    if size > MAX_PAGE_FILE {
        return Err(format!("{path} is larger than 10 MB."));
    }
    use io::Read as _;

    let mut bytes = Vec::new();
    io::Read::take(
        fs::File::open(found).map_err(|error| format!("{path} couldn't be opened. {error}"))?,
        MAX_PAGE_FILE + 1,
    )
    .read_to_end(&mut bytes)
    .map_err(|error| format!("{path} couldn't be read. {error}"))?;
    if bytes.len() as u64 > MAX_PAGE_FILE {
        return Err(format!("{path} is larger than 10 MB."));
    }
    Ok(bytes)
}

/// Largest file a page is made from.
const MAX_PAGE_FILE: u64 = 10 * 1024 * 1024;

/// A kind of file that can be shown in a reply, by its extensions.
struct Media {
    name: &'static str,
    extensions: &'static [&'static str],
}

#[cfg(any(feature = "desktop", test))]
const VIDEO: Media = Media {
    name: "a video",
    extensions: &VIDEO_EXTENSIONS,
};
const PAGE: Media = Media {
    name: "an HTML file",
    extensions: &["html", "htm"],
};
const IMAGE: Media = Media {
    name: "an image",
    extensions: &["png", "jpg", "jpeg", "gif", "webp", "avif", "svg"],
};

impl Media {
    fn has(&self, path: &Path) -> bool {
        path.extension()
            .and_then(std::ffi::OsStr::to_str)
            .is_some_and(|extension| {
                self.extensions
                    .contains(&extension.to_ascii_lowercase().as_str())
            })
    }
}

/// A file of a kind by its absolute path, its `file://` address, or a path in the
/// chat's folders. A link that leads to something else isn't one.
fn find_media(folders: &[PathBuf], path: &str, media: &Media) -> Result<PathBuf, String> {
    // An address's query and fragment aren't part of the file. A path keeps
    // them when the file's own name has `?` or `#` in it.
    let without_suffix = |text: &str| text.split(['?', '#']).next().unwrap_or(text).to_owned();
    let path = match path.strip_prefix("file://") {
        Some(rest) => {
            let rest = without_suffix(rest.strip_prefix("localhost").unwrap_or(rest));
            let decoded = percent_decode(&rest)
                .ok_or_else(|| "The file's address can't be read.".to_owned())?;
            windows_drive(decoded)
        }
        None if media.has(Path::new(path)) => path.to_owned(),
        None => without_suffix(path),
    };
    let name = Path::new(&path)
        .file_name()
        .map_or_else(|| path.clone(), |name| name.to_string_lossy().into_owned());
    if !media.has(Path::new(&path)) {
        return Err(format!("{name} isn't {}.", media.name));
    }
    let found = if Path::new(&path).is_absolute() {
        Path::new(&path)
            .canonicalize()
            .ok()
            .filter(|found| found.is_file())
    } else {
        find(folders, &path)
    };
    found
        .filter(|found| media.has(found))
        .ok_or_else(|| format!("{name} isn't there anymore."))
}

/// `file:///C:/clip.mp4` names `C:/clip.mp4` on Windows, not `/C:/clip.mp4`.
fn windows_drive(path: String) -> String {
    let bytes = path.as_bytes();
    let is_drive = cfg!(windows)
        && bytes.len() > 2
        && bytes[0] == b'/'
        && bytes[1].is_ascii_alphabetic()
        && bytes[2] == b':';
    if is_drive { path[1..].to_owned() } else { path }
}

/// Agents often shorten a path to its end, such as only the file's name.
fn find(folders: &[PathBuf], path: &str) -> Option<PathBuf> {
    let canonical_file = |full: PathBuf| {
        inside(folders, &full.to_string_lossy())
            .ok()
            .filter(|found| found.is_file())
    };
    let exact = folders
        .iter()
        .map(|folder| folder.join(path))
        .find_map(canonical_file);
    if exact.is_some() {
        return exact;
    }
    let end = path.strip_prefix("./").unwrap_or(path);
    if end.is_empty() || Path::new(end).is_absolute() || end.split('/').any(|part| part == "..") {
        return None;
    }
    let mut found = folders
        .iter()
        .flat_map(|folder| {
            workspaces::files_ending_with(&folder.to_string_lossy(), end)
                .into_iter()
                .map(|name| folder.join(name))
        })
        .filter_map(canonical_file);
    let only = found.next()?;
    // A project's folders can overlap, and then list the same file twice.
    found.all(|other| other == only).then_some(only)
}

fn inside(folders: &[PathBuf], path: &str) -> Result<PathBuf, String> {
    let name = Path::new(path)
        .file_name()
        .map_or(path.into(), std::ffi::OsStr::to_string_lossy);
    let found = folders[0]
        .join(path)
        .canonicalize()
        .map_err(|_| format!("{name} isn't there anymore."))?;
    let is_inside = folders
        .iter()
        .filter_map(|folder| folder.canonicalize().ok())
        .any(|folder| found.starts_with(folder));
    if is_inside {
        Ok(found)
    } else {
        Err(format!("{name} is outside the chat's folders."))
    }
}

/// Where a chat's agent works, with the folder it starts in first. A chat
/// without a project still needs one (FR-CH-1).
fn work_folders(
    app: &AppHandle,
    folder: Option<String>,
    others: &[String],
    chat: &str,
) -> Result<Vec<PathBuf>, String> {
    let Some(folder) = folder else {
        return Ok(vec![chat_dir(app, "chats", chat)?]);
    };
    let mut folders = vec![existing_folder(&folder)?];
    // One that is gone, such as on a disk that isn't connected, can wait.
    folders.extend(
        others
            .iter()
            .filter_map(|other| existing_folder(other).ok()),
    );
    Ok(folders)
}

/// Deletes what a chat keeps in the app's data: its attachments, and the
/// folder its agent worked in when it had no project.
pub fn delete_chat_files(app: &AppHandle, chat: &str) -> Result<(), String> {
    for kind in ["attachments", "chats"] {
        match fs::remove_dir_all(chat_path(app, kind, chat)?) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => {
                return Err(format!("The chat's files couldn't be deleted. {error}"));
            }
            _ => {}
        }
    }
    Ok(())
}

/// Saves a file rcode made for a chat with its attachments, which its agent
/// can read, and returns where it is.
pub fn save_chat_file(
    app: &AppHandle,
    chat: &str,
    name: &str,
    bytes: &[u8],
) -> Result<PathBuf, String> {
    let folder = chat_dir(app, "attachments", chat)?;
    save_new(&folder, name, bytes)
        .map(|name| folder.join(name))
        .map_err(|error| format!("The file couldn't be saved. {error}"))
}

/// Where the chat's copy of a file is, by the name it was saved with.
pub fn attachment_path(app: &AppHandle, chat: &str, name: &str) -> Result<PathBuf, String> {
    saved_file(&chat_path(app, "attachments", chat)?, name)
}

/// Finds files in the folders a chat works in or among its own files, and
/// refuses any other.
pub fn chat_files(
    app: &AppHandle,
    chat: &str,
    folder: Option<String>,
    others: &[String],
    paths: &[String],
) -> Result<Vec<PathBuf>, String> {
    let mut folders = work_folders(app, folder, others, chat)?;
    folders.push(chat_path(app, "attachments", chat)?);
    paths.iter().map(|path| inside(&folders, path)).collect()
}

fn chat_dir(app: &AppHandle, kind: &str, chat: &str) -> Result<PathBuf, String> {
    let folder = chat_path(app, kind, chat)?;
    fs::create_dir_all(&folder)
        .map_err(|error| format!("The chat's folder couldn't be created. {error}"))?;
    Ok(folder)
}

/// A chat's id is checked here, so it can't lead to another folder.
fn chat_path(app: &AppHandle, kind: &str, chat: &str) -> Result<PathBuf, String> {
    let valid = |ch: char| ch.is_ascii_alphanumeric() || ch == '-';
    if chat.is_empty() || !chat.chars().all(valid) {
        return Err("This chat can't be opened.".into());
    }
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(kind)
        .join(chat))
}

fn existing_folder(folder: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(folder);
    if path.is_absolute() && path.is_dir() {
        Ok(path)
    } else {
        Err(format!("{folder} doesn't exist anymore."))
    }
}

#[expect(clippy::too_many_arguments, reason = "each decides how the CLI starts")]
fn prepare(
    provider: ProviderId,
    folders: &[PathBuf],
    uploads: &Path,
    settings: &Settings,
    resume: Option<String>,
    suggest: bool,
    tools: Option<&ToolAccess>,
    servers: Option<&ServerAccess>,
    env: &Environment,
) -> Result<(Command, Box<dyn adapter::Adapter>), String> {
    let cli = locate(provider, env, &AtomicBool::new(false))
        .ok_or("Its CLI isn't installed. Install it from Settings, then try again.")?;
    let (cwd, others) = folders.split_first().ok_or("This chat has no folder.")?;
    let names = || {
        let name = |folder: &PathBuf| folder.to_string_lossy().into_owned();
        folders.iter().map(name).collect()
    };
    let mut command = env.command(&cli.path);
    command.current_dir(cwd);
    let token = tools
        .map(|tools| &tools.token)
        .or(servers.map(|servers| &servers.token));
    if let Some(token) = token {
        // Not an argument, since every user of the computer can read those.
        command.env(TOKEN_VARIABLE, token);
    }
    let (launches, left_out) = servers
        // Without the keys saved for this agent, which aren't the servers' to use.
        .map(|servers| {
            let shell = environment::get(false);
            let mut launches = servers.servers(&shell);
            // Codex has no key in its environment to pass on.
            if provider != ProviderId::Openai {
                servers::without_keys(&mut launches, env, &shell);
            }
            (launches, servers.left_out())
        })
        .unwrap_or_default();
    let adapter: Box<dyn adapter::Adapter> = match provider {
        ProviderId::Openai => {
            command.args(probe::codex_flags(provider, env));
            command.args(cli.handshake(provider));
            let mut codex = codex::Codex::new(names(), resume);
            if let Some(key) = env.key(keys::CODEX_KEY) {
                codex = codex.with_key(key.to_owned());
            }
            if let Some(tools) = tools {
                codex = codex.with_tools(tools.clone());
            }
            if servers.is_some() {
                let known = found::codex_servers(env, cwd);
                codex = codex.with_servers(servers::codex_config(&launches, &left_out, &known));
            }
            Box::new(if suggest { codex.suggesting() } else { codex })
        }
        ProviderId::Claude => {
            command.args(claude::arguments(settings, resume.as_deref()));
            // Lets it open what was attached without asking.
            command.arg("--add-dir").arg(uploads).args(others);
            let mut claude = claude::Claude::new(names(), settings.clone(), resume);
            if let Some(tools) = tools {
                command.arg(claude::tools_flag(&tools.url));
                claude = claude.with_tools(tools.clone());
            }
            if !launches.is_empty() {
                let file = servers::claude_file(&launches)
                    .map_err(|error| format!("The MCP servers couldn't be passed on. {error}"))?;
                let mut flag = OsString::from("--mcp-config=");
                flag.push(file.path());
                command.arg(flag);
                claude = claude.with_servers(file);
            }
            if !left_out.is_empty() {
                command.arg(servers::claude_left_out(&left_out));
            }
            if suggest && knows_flag(env, &cli.path, claude::SUGGESTIONS_FLAG) {
                command.args([claude::SUGGESTIONS_FLAG, "true"]);
                Box::new(claude.suggesting())
            } else {
                Box::new(claude)
            }
        }
        ProviderId::Pi => {
            let file = pi::extension()
                .map_err(|error| format!("Pi couldn't be made to ask first. {error}"))?;
            command
                .args(cli.handshake(provider))
                .arg("-e")
                .arg(file.path());
            if let Some(session) = &resume {
                command.arg("--session").arg(session);
            }
            command.env(pi::SERVERS_VARIABLE, pi::servers(&launches, tools, token));
            let mut pi = pi::Pi::new(names(), uploads, settings.clone(), resume, file);
            if let Some(tools) = tools {
                pi = pi.with_tools(tools.clone());
            }
            Box::new(pi)
        }
        _ => {
            let flag = acp::folder_flag(provider);
            // An older version that doesn't know the flag wouldn't start.
            let flag = flag.filter(|flag| {
                !others.is_empty()
                    && run(env, &cli.path, flag.help, &AtomicBool::new(false))
                        .is_some_and(|output| output.combined().contains(flag.name))
            });
            let handshake = acp::arguments(cli.flavor, cli.handshake(provider), settings);
            let (first, last) = if flag.as_ref().is_none_or(|flag| flag.goes_first) {
                (&[][..], &handshake[..])
            } else {
                (&handshake[..], &[][..])
            };
            command.args(first);
            if let Some(flag) = flag {
                for folder in others {
                    command.arg(flag.name).arg(folder);
                }
            }
            if provider == ProviderId::Opencode {
                let own = env.var(OPENCODE_CONFIG);
                let agents = probe::opencode_agents(env, &cli, cwd);
                let config = acp::opencode_config(own.as_deref(), tools, &agents);
                let config = config.ok_or(
                    "rcode couldn't make OpenCode ask before it acts. Update it, then try again.",
                )?;
                command.env(OPENCODE_CONFIG, config);
            }
            command.args(last);
            let mut acp = acp::Acp::new(provider, cli.flavor, names(), settings.clone(), resume)
                .signing_in(probe::key_method(provider, env));
            if let Some(tools) = tools {
                acp = acp.with_tools(tools.clone());
            }
            if let Some(servers) = servers {
                acp = acp.with_servers(launches, servers.token.clone());
            }
            Box::new(if suggest { acp.suggesting() } else { acp })
        }
    };
    Ok((command, adapter))
}

#[derive(Default)]
struct FlagCache {
    generation: u64,
    flags: HashMap<(PathBuf, String), bool>,
}

static KNOWN_FLAGS: LazyLock<Mutex<FlagCache>> = LazyLock::new(Mutex::default);

/// Clears help results once an updater may have changed an executable.
pub(super) fn clear_known_flags() {
    let mut cache = KNOWN_FLAGS.lock().unwrap();
    cache.generation += 1;
    cache.flags.clear();
}

/// Whether a CLI's `--help` lists a flag. Only cache a successful probe
/// with help text, so a transient failure is retried by the next session.
fn knows_flag(env: &Environment, cli: &Path, flag: &str) -> bool {
    let key = (cli.to_path_buf(), flag.to_owned());
    let generation = {
        let cache = KNOWN_FLAGS.lock().unwrap();
        if let Some(known) = cache.flags.get(&key) {
            return *known;
        }
        cache.generation
    };
    let Some(output) =
        run(env, cli, &["--help"], &AtomicBool::new(false)).filter(|output| output.success())
    else {
        return false;
    };
    let help = output.combined();
    let known = help.contains(flag);
    let mut cache = KNOWN_FLAGS.lock().unwrap();
    // An update can finish while the probe is still reading the old CLI.
    if cache.generation == generation && !help.trim().is_empty() {
        cache.flags.insert(key, known);
    }
    known
}

#[cfg(test)]
mod new_agents_tests;
#[cfg(test)]
mod tests;
