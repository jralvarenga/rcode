//! Keeps every project, chat and draft in a database on this computer (FR-CH-1).
//!
//! The webview owns what a chat looks like, so messages are stored as the JSON
//! it sends. Only what lists and finds chats has columns of its own.
use crate::agents::sessions::{SessionState, attachment_bytes, delete_chat_files};
use crate::app::{AppHandle, State};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params};
use serde::{Deserialize, Deserializer, Serialize};
use std::{collections::HashMap, fs, path::Path, sync::Mutex, time::Duration};

pub mod guides;
pub mod reclaim;
pub mod search;
pub mod steps;

/// Goes up with every change to the tables, along with a step in `migrate`.
const VERSION: i64 = 18;

/// Opened by the first command, so a failure reaches the window.
#[derive(Default)]
pub struct HistoryState {
    db: Mutex<Option<Connection>>,
    /// Read only, for searches and previews, so a slow one never holds up a
    /// save. The journal lets it read while the other writes.
    reader: Mutex<Option<Connection>>,
}

impl HistoryState {
    /// One that is open already, for tests.
    #[cfg(test)]
    pub(crate) fn with_open(db: Connection) -> Self {
        Self {
            db: Mutex::new(Some(db)),
            reader: Mutex::default(),
        }
    }
}

const UNANSWERED: &str = "Chat history didn't answer. Try again.";

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSummary {
    id: String,
    /// `None` for a chat without a project.
    folder: Option<String>,
    title: String,
    updated_at: i64,
    is_pinned: bool,
    /// `None` while it's listed.
    archived_at: Option<i64>,
    /// How its last reply ended, or `running`.
    status: Option<String>,
    /// Whether it has a reply nobody has seen.
    is_unread: bool,
    /// The git branch its agent was last on.
    branch: Option<String>,
    /// JSON of the pull requests linked to it. It has to be sent, even when it
    /// is `None`, so a window that doesn't know of them can't erase them.
    #[serde(deserialize_with = "required")]
    pull_requests: Option<String>,
    /// Whether something waits to wake its agent, so it resumes after a restart.
    #[serde(default)]
    is_watching: bool,
    /// Where its agent works, when that is a git worktree of the folder.
    #[serde(default)]
    worktree: Option<String>,
    /// When it was put away as done, or `None` while it goes on.
    #[serde(default)]
    settled_at: Option<i64>,
    /// When it was last brought back, so it isn't put away again at once.
    #[serde(default)]
    unsettled_at: Option<i64>,
    /// When the person last wrote in it. Its agent can go on for longer.
    #[serde(default)]
    asked_at: Option<i64>,
    /// JSON of who started it, for a chat an agent handed a task to.
    #[serde(default)]
    delegation: Option<String>,
    /// JSON of the plan limit that stopped its agent, until it goes on.
    #[serde(default)]
    limit: Option<String>,
    /// When it comes back from being snoozed, or `None` while it isn't.
    #[serde(default)]
    snoozed_until: Option<i64>,
    /// JSON of the chat it's a side chat of, for one opened from another.
    #[serde(default)]
    side_of: Option<String>,
    /// JSON of the links of the issues it's about.
    #[serde(default)]
    issues: Option<String>,
    /// The sidebar group it's in, while it's in one.
    #[serde(default)]
    group_id: Option<String>,
}

fn required<'de, D: Deserializer<'de>>(value: D) -> Result<Option<String>, D::Error> {
    Option::deserialize(value)
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    chat_id: String,
    data: String,
}

/// A project as the window describes it: its name, icon and folders.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct SavedProject {
    id: String,
    data: String,
}

/// A named group of chats in the sidebar, as the window describes it.
#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct SavedGroup {
    id: String,
    data: String,
}

#[derive(Debug, Serialize)]
pub struct History {
    projects: Vec<SavedProject>,
    chats: Vec<ChatSummary>,
    drafts: Vec<Draft>,
    groups: Vec<SavedGroup>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedChat {
    #[serde(flatten)]
    summary: ChatSummary,
    /// Everything about the chat besides its messages.
    data: String,
    turns: Vec<String>,
}

/// What changed in a chat since it was last saved.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatChange {
    #[serde(flatten)]
    summary: ChatSummary,
    data: String,
    turns: Vec<ChangedTurn>,
    /// How many messages it has now. The ones after that were dropped.
    turn_count: i64,
}

#[derive(Debug, Deserialize)]
pub struct ChangedTurn {
    position: i64,
    data: String,
}

/// Lists every project, every chat without its messages, and what was written but not sent.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn load_history(app: AppHandle) -> Result<History, String> {
    blocking(app, move |db| list(db)).await
}

/// What a list needs to know about a chat's messages without reading them.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatHead {
    chat_id: String,
    /// When its first message was sent.
    created_at: Option<i64>,
    /// Its last message.
    turn_id: Option<String>,
    started_at: Option<i64>,
    ended_at: Option<i64>,
    /// JSON of the model that answered it.
    model: Option<String>,
    effort: Option<String>,
    access: Option<String>,
}

/// Reads the first and last message of every chat, for devices that list them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_heads(app: AppHandle) -> Result<Vec<ChatHead>, String> {
    blocking(app, move |db| read_heads(db)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn load_chat(app: AppHandle, chat_id: String) -> Result<Option<SavedChat>, String> {
    blocking(app, move |db| read_chat(db, &chat_id)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatStorage {
    history_bytes: i64,
    draft_bytes: i64,
    attachment_bytes: u64,
}

/// Measures the saved payloads, excluding SQLite overhead shared by all chats.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_storage(app: AppHandle, chat_id: String) -> Result<ChatStorage, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        let attachment_bytes = attachment_bytes(&app, &chat_id)?;
        let state = app.state::<HistoryState>();
        let (history_bytes, draft_bytes) = with(&app, &state, |db| storage_bytes(db, &chat_id))?;
        Ok(ChatStorage {
            history_bytes,
            draft_bytes,
            attachment_bytes,
        })
    })
    .await
    .map_err(|_| "Chat storage couldn't be read.".to_owned())?
}

fn storage_bytes(db: &Connection, chat_id: &str) -> rusqlite::Result<(i64, i64)> {
    db.query_row(
        "SELECT
            COALESCE((SELECT octet_length(data) FROM chats WHERE id = ?1), 0) +
            COALESCE((SELECT SUM(octet_length(data)) FROM turns WHERE chat_id = ?1), 0),
            COALESCE((SELECT octet_length(data) FROM drafts WHERE chat_id = ?1), 0)",
        [chat_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_chat(app: AppHandle, chat: ChatChange) -> Result<(), String> {
    blocking(app, move |db| write_chat(db, &chat)).await
}

/// Renames, pins, archives, restores or marks a chat as read without reading its messages.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn update_chat(app: AppHandle, chat: ChatSummary) -> Result<(), String> {
    blocking(app, move |db| update_summary(db, &chat)).await
}

/// Deletes a chat for good, with its files. Without a project, that includes
/// what its agent made in the chat's own folder. A project is never touched.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_chat(
    app: AppHandle,
    sessions: State<'_, SessionState>,
    chat_id: String,
) -> Result<(), String> {
    sessions.stop(&chat_id);
    crate::app::async_runtime::spawn_blocking(move || {
        // While the chat is there, deleting it can be tried again.
        delete_chat_files(&app, &chat_id)?;
        with(&app, &app.state::<HistoryState>(), |db| {
            erase_chat(db, &chat_id)
        })
    })
    .await
    .map_err(|_| UNANSWERED.to_owned())?
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_draft(app: AppHandle, draft: Draft) -> Result<(), String> {
    blocking(app, move |db| write_draft(db, &draft)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_draft(app: AppHandle, chat_id: String) -> Result<(), String> {
    blocking(app, move |db| {
        db.execute("DELETE FROM drafts WHERE chat_id = ?1", [&chat_id])
            .map(drop)
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_project(app: AppHandle, project: SavedProject) -> Result<(), String> {
    blocking(app, move |db| write_project(db, &project)).await
}

/// Loads the command for a saved script in one of its project's folders.
pub(crate) fn workspace_script(
    app: &AppHandle,
    project_id: &str,
    folder: &str,
    script_id: &str,
) -> Result<String, String> {
    let state = app.state::<HistoryState>();
    with(app, &state, |db| {
        read_workspace_script(db, project_id, folder, script_id)
    })?
}

fn read_workspace_script(
    db: &Connection,
    project_id: &str,
    folder: &str,
    script_id: &str,
) -> rusqlite::Result<Result<String, String>> {
    #[derive(Deserialize)]
    struct ProjectScripts {
        folders: Vec<String>,
        #[serde(default)]
        scripts: Vec<Script>,
    }

    #[derive(Deserialize)]
    struct Script {
        id: String,
        command: String,
        /// It came with the synced settings, and nobody allowed it here yet.
        #[serde(default, rename = "isPending")]
        is_pending: bool,
        /// The ids it had before it was synced, which workflows can still use.
        #[serde(default, rename = "formerIds")]
        former_ids: Vec<String>,
    }

    let data = db
        .query_row(
            "SELECT data FROM projects WHERE id = ?1",
            [project_id],
            |row| row.get::<_, String>(0),
        )
        .optional()?;
    Ok((|| {
        let data = data.ok_or("This project was removed.")?;
        let project: ProjectScripts =
            serde_json::from_str(&data).map_err(|_| "The saved project couldn't be read.")?;
        if !project.folders.iter().any(|saved| saved == folder) {
            return Err("This folder doesn't belong to the project.".into());
        }
        let script = project
            .scripts
            .iter()
            .find(|script| script.id == script_id)
            .or_else(|| {
                let had = |script: &&Script| script.former_ids.iter().any(|id| id == script_id);
                project.scripts.iter().find(had)
            })
            .ok_or("This script isn't saved in the project.")?;
        if script.is_pending {
            return Err(
                "This script came from another computer. Allow it on the project's page first."
                    .into(),
            );
        }
        Ok(script.command.clone())
    })())
}

/// Lists what agents scheduled, the oldest first (FR-OR-7).
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn load_schedules(app: AppHandle) -> Result<Vec<String>, String> {
    blocking(app, move |db| list_schedules(db)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_schedule(app: AppHandle, id: String, data: String) -> Result<(), String> {
    blocking(app, move |db| write_schedule(db, &id, &data)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_schedule(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |db| {
        db.execute("DELETE FROM schedules WHERE id = ?1", [&id])
            .map(drop)
    })
    .await
}

/// Every workflow and every run of one that is kept, the oldest first.
#[derive(Debug, PartialEq, Serialize)]
pub struct SavedWorkflows {
    workflows: Vec<String>,
    runs: Vec<String>,
}

/// Lists the workflows and how far each run got (FR-OR-8).
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn load_workflows(app: AppHandle) -> Result<SavedWorkflows, String> {
    blocking(app, move |db| list_workflows(db)).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_workflow(app: AppHandle, id: String, data: String) -> Result<(), String> {
    blocking(app, move |db| write_workflow(db, &id, &data)).await
}

/// Deletes a workflow along with its runs.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_workflow(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |db| {
        db.execute("DELETE FROM workflows WHERE id = ?1", [&id])
            .map(drop)
    })
    .await
}

/// Saves how far a run got. It's on disk once this returns.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_workflow_run(
    app: AppHandle,
    id: String,
    workflow_id: String,
    key: String,
    data: String,
) -> Result<(), String> {
    blocking(app, move |db| {
        write_workflow_run(db, &id, &workflow_id, &key, &data)
    })
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_workflow_run(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |db| {
        db.execute("DELETE FROM workflow_runs WHERE id = ?1", [&id])
            .map(drop)
    })
    .await
}

/// Forgets a project. Its folders and chats stay as they are.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_project(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |db| {
        db.execute("DELETE FROM projects WHERE id = ?1", [&id])
            .map(drop)
    })
    .await
}

/// Adds a sidebar group of chats or changes one.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_chat_group(app: AppHandle, group: SavedGroup) -> Result<(), String> {
    blocking(app, move |db| write_group(db, &group)).await
}

/// Deletes a sidebar group. Its chats stay, out of any group.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_chat_group(app: AppHandle, id: String) -> Result<(), String> {
    blocking(app, move |db| erase_group(db, &id)).await
}

/// Space deleted chats left in the database, which only compacting frees.
pub fn reclaimable_bytes(app: &AppHandle) -> Result<u64, String> {
    with(app, &app.state::<HistoryState>(), |db| {
        let pages: i64 = db.query_row("PRAGMA freelist_count", [], |row| row.get(0))?;
        let size: i64 = db.query_row("PRAGMA page_size", [], |row| row.get(0))?;
        Ok(u64::try_from(pages.saturating_mul(size)).unwrap_or(0))
    })
}

/// Rewrites the database without its free pages, then empties the journal.
pub fn compact(app: &AppHandle) -> Result<(), String> {
    with(app, &app.state::<HistoryState>(), compact_db)
        .map_err(|error| format!("Chat history couldn't be compacted. {error}"))
}

/// Only a VACUUM turns incremental auto_vacuum on for a history made before
/// it, so from this one on its free pages go back to the disk by themselves.
fn compact_db(db: &mut Connection) -> rusqlite::Result<()> {
    db.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
    db.execute_batch("VACUUM")?;
    db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
}

/// Runs work on the database on a thread of its own, never on one of the
/// async runtime's, which a long write would hold up. The page saves each
/// chat one change at a time, waiting for the last, so none is reordered.
async fn blocking<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        with(&app, &app.state::<HistoryState>(), work)
    })
    .await
    .map_err(|_| UNANSWERED.to_owned())?
}

/// Reads on the read-only connection, on a thread of its own.
async fn reading<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&Connection) -> rusqlite::Result<T> + Send + 'static,
) -> Result<T, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        let state = app.state::<HistoryState>();
        // The other one makes the file and brings its tables up to date.
        with(&app, &state, |_| Ok(()))?;
        read_with(&state, || history_path(&app), work)
    })
    .await
    .map_err(|_| UNANSWERED.to_owned())?
}

fn history_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let folder = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    Ok(folder.join("rcode.db"))
}

/// Runs work on the read-only connection, opening it the first time.
fn read_with<T>(
    state: &HistoryState,
    path: impl FnOnce() -> Result<std::path::PathBuf, String>,
    work: impl FnOnce(&Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let mut slot = state
        .reader
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let db = match &mut *slot {
        Some(db) => db,
        empty => empty.insert(open_reader(&path()?)?),
    };
    work(db).map_err(|error| error.to_string())
}

/// A connection that can only read, opened once the file is there, so it
/// keeps the permissions the other one gave it.
fn open_reader(path: &Path) -> Result<Connection, String> {
    let db = Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|error| error.to_string())?;
    db.busy_timeout(Duration::from_secs(5))
        .map_err(|error| error.to_string())?;
    Ok(db)
}

fn with<T>(
    app: &AppHandle,
    state: &HistoryState,
    work: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
) -> Result<T, String> {
    let mut slot = state
        .db
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let db = match &mut *slot {
        Some(db) => db,
        empty => empty.insert(open(&history_path(app)?)?),
    };
    work(db).map_err(|error| error.to_string())
}

/// The chat that goes on with each conversation of a CLI, by the CLI's own id.
pub(crate) fn native_sessions(
    app: &AppHandle,
    state: &HistoryState,
) -> Result<HashMap<String, String>, String> {
    with(app, state, |db| read_native_sessions(db))
}

fn read_native_sessions(db: &Connection) -> rusqlite::Result<HashMap<String, String>> {
    let mut query = db.prepare(
        "SELECT json_extract(data, '$.importedFrom.id'), id FROM chats
        UNION ALL
        SELECT json_extract(data, '$.thread.id'), id FROM chats",
    )?;
    let rows = query.query_map([], |row| {
        Ok((row.get::<_, Option<String>>(0)?, row.get::<_, String>(1)?))
    })?;
    let mut sessions = HashMap::new();
    for row in rows {
        if let (Some(session), chat) = row? {
            sessions.insert(session, chat);
        }
    }
    Ok(sessions)
}

fn read_heads(db: &Connection) -> rusqlite::Result<Vec<ChatHead>> {
    let mut query = db.prepare(
        "WITH ends AS (
            SELECT chat_id, MIN(position) AS first, MAX(position) AS last
            FROM turns GROUP BY chat_id
        )
        SELECT ends.chat_id, json_extract(a.data, '$.startedAt'),
            json_extract(b.data, '$.id'), json_extract(b.data, '$.startedAt'),
            json_extract(b.data, '$.endedAt'), json_extract(b.data, '$.model'),
            json_extract(b.data, '$.prompt.effort'), json_extract(b.data, '$.prompt.access')
        FROM ends
        JOIN turns a ON a.chat_id = ends.chat_id AND a.position = ends.first
        JOIN turns b ON b.chat_id = ends.chat_id AND b.position = ends.last
        WHERE json_valid(a.data) AND json_valid(b.data)",
    )?;
    query
        .query_map([], |row| {
            Ok(ChatHead {
                chat_id: row.get(0)?,
                created_at: row.get(1)?,
                turn_id: row.get(2)?,
                started_at: row.get(3)?,
                ended_at: row.get(4)?,
                model: row.get(5)?,
                effort: row.get(6)?,
                access: row.get(7)?,
            })
        })?
        .collect()
}

fn open(path: &Path) -> Result<Connection, String> {
    let mut db = Connection::open(path).map_err(|error| error.to_string())?;
    // Chats hold whatever agents read, so only this user may open them. The
    // files SQLite adds next to it get the same permissions.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))
            .map_err(|error| error.to_string())?;
    }
    migrate(&mut db)?;
    search::index_cut_off(&mut db).map_err(|error| error.to_string())?;
    Ok(db)
}

fn migrate(db: &mut Connection) -> Result<(), String> {
    let setup = |db: &mut Connection| -> rusqlite::Result<i64> {
        db.busy_timeout(Duration::from_secs(5))?;
        // Before the journal and the first table, or it can't be set without
        // a VACUUM. Older histories get it from their next Compact.
        let pages: i64 = db.query_row("PRAGMA page_count", [], |row| row.get(0))?;
        if pages == 0 {
            db.pragma_update(None, "auto_vacuum", "INCREMENTAL")?;
        }
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "foreign_keys", true)?;
        let step = db.transaction()?;
        let version = step.query_row("PRAGMA user_version", [], |row| row.get(0))?;
        if version < 1 {
            step.execute_batch(
                "CREATE TABLE chats (
                    id TEXT PRIMARY KEY,
                    folder TEXT,
                    title TEXT NOT NULL,
                    updated_at INTEGER NOT NULL,
                    data TEXT NOT NULL
                );
                CREATE TABLE turns (
                    chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
                    position INTEGER NOT NULL,
                    data TEXT NOT NULL,
                    PRIMARY KEY (chat_id, position)
                );
                CREATE TABLE drafts (
                    chat_id TEXT PRIMARY KEY,
                    data TEXT NOT NULL
                );",
            )?;
        }
        if version < 2 {
            step.execute_batch(
                "ALTER TABLE chats ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE chats ADD COLUMN archived_at INTEGER;",
            )?;
        }
        if version < 3 {
            step.execute_batch("CREATE TABLE projects (id TEXT PRIMARY KEY, data TEXT NOT NULL);")?;
        }
        if version < 4 {
            step.execute_batch(
                "ALTER TABLE chats ADD COLUMN status TEXT;
                ALTER TABLE chats ADD COLUMN is_unread INTEGER NOT NULL DEFAULT 0;
                ALTER TABLE chats ADD COLUMN branch TEXT;
                ALTER TABLE chats ADD COLUMN pull_request TEXT;
                UPDATE chats SET status = (
                    SELECT CASE WHEN json_valid(data) THEN json_extract(data, '$.status') END
                    FROM turns WHERE chat_id = chats.id ORDER BY position DESC LIMIT 1
                );",
            )?;
        }
        if version < 5 {
            step.execute_batch(
                "ALTER TABLE chats ADD COLUMN is_watching INTEGER NOT NULL DEFAULT 0;",
            )?;
        }
        if version < 6 {
            step.execute_batch(
                "ALTER TABLE chats ADD COLUMN pull_requests TEXT;
                UPDATE chats SET pull_requests = json_array(json_object('url', pull_request))
                    WHERE pull_request IS NOT NULL;
                ALTER TABLE chats DROP COLUMN pull_request;",
            )?;
        }
        if version < 7 {
            step.execute_batch(
                "CREATE TABLE context_pull_requests (
                    url TEXT PRIMARY KEY, updated_at TEXT NOT NULL, data TEXT NOT NULL
                );",
            )?;
        }
        if version < 8 {
            step.execute_batch(
                "ALTER TABLE chats ADD COLUMN worktree TEXT;
                ALTER TABLE chats ADD COLUMN settled_at INTEGER;
                ALTER TABLE chats ADD COLUMN unsettled_at INTEGER;
                ALTER TABLE chats ADD COLUMN asked_at INTEGER;
                UPDATE chats SET asked_at = (SELECT MAX(CASE
                    WHEN json_valid(data) AND json_extract(data, '$.prompt.watch') IS NULL
                        AND json_extract(data, '$.prompt.id') IS NOT NULL
                    THEN json_extract(data, '$.startedAt') END)
                    FROM turns WHERE chat_id = chats.id);",
            )?;
        }
        if version < 9 {
            step.execute_batch(
                "ALTER TABLE chats ADD COLUMN delegation TEXT;
                CREATE TABLE schedules (id TEXT PRIMARY KEY, data TEXT NOT NULL);",
            )?;
        }
        if version < 10 {
            step.execute_batch("ALTER TABLE chats ADD COLUMN usage_limit TEXT;")?;
        }
        if version < 11 {
            // What starts a run names it, so nothing starts the same one twice.
            step.execute_batch(
                "CREATE TABLE workflows (id TEXT PRIMARY KEY, data TEXT NOT NULL);
                CREATE TABLE workflow_runs (
                    id TEXT PRIMARY KEY,
                    workflow_id TEXT NOT NULL REFERENCES workflows (id) ON DELETE CASCADE,
                    key TEXT NOT NULL,
                    data TEXT NOT NULL,
                    UNIQUE (workflow_id, key)
                );",
            )?;
        }
        if version < 12 {
            step.execute_batch("ALTER TABLE chats ADD COLUMN snoozed_until INTEGER;")?;
        }
        if version < 13 {
            step.execute_batch("ALTER TABLE chats ADD COLUMN side_of TEXT;")?;
        }
        if version < 14 {
            search::create(&step)?;
        }
        if version < 15 {
            step.execute_batch(guides::CREATE)?;
        }
        if version < 16 {
            step.execute_batch("ALTER TABLE chats ADD COLUMN issues TEXT;")?;
        }
        if version < 17 {
            step.execute_batch(
                "ALTER TABLE chats ADD COLUMN group_id TEXT;
                CREATE TABLE chat_groups (id TEXT PRIMARY KEY, data TEXT NOT NULL);",
            )?;
        }
        if version < 18 {
            // It fed the knowledge graphs, which are gone.
            step.execute_batch("DROP TABLE IF EXISTS context_pull_requests;")?;
        }
        if version < VERSION {
            step.pragma_update(None, "user_version", VERSION)?;
        }
        step.commit()?;
        Ok(version)
    };
    match setup(db) {
        Ok(version) if version > VERSION => {
            Err("These chats were saved by a newer version of rcode. Update rcode.".into())
        }
        Ok(_) => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

fn list(db: &Connection) -> rusqlite::Result<History> {
    let chats = db
        .prepare(
            "SELECT id, folder, title, updated_at, is_pinned, archived_at,
                status, is_unread, branch, pull_requests, is_watching,
                worktree, settled_at, unsettled_at, asked_at, delegation, usage_limit,
                snoozed_until, side_of, issues, group_id
            FROM chats ORDER BY updated_at DESC",
        )?
        .query_map([], read_summary)?
        .collect::<Result<_, _>>()?;
    let drafts = db
        .prepare("SELECT chat_id, data FROM drafts")?
        .query_map([], |row| {
            Ok(Draft {
                chat_id: row.get(0)?,
                data: row.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let projects = db
        .prepare("SELECT id, data FROM projects ORDER BY rowid")?
        .query_map([], |row| {
            Ok(SavedProject {
                id: row.get(0)?,
                data: row.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    let groups = db
        .prepare("SELECT id, data FROM chat_groups ORDER BY rowid")?
        .query_map([], |row| {
            Ok(SavedGroup {
                id: row.get(0)?,
                data: row.get(1)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(History {
        projects,
        chats,
        drafts,
        groups,
    })
}

/// Reads the columns every list and chat starts with.
fn read_summary(row: &Row) -> rusqlite::Result<ChatSummary> {
    Ok(ChatSummary {
        id: row.get(0)?,
        folder: row.get(1)?,
        title: row.get(2)?,
        updated_at: row.get(3)?,
        is_pinned: row.get(4)?,
        archived_at: row.get(5)?,
        status: row.get(6)?,
        is_unread: row.get(7)?,
        branch: row.get(8)?,
        pull_requests: row.get(9)?,
        is_watching: row.get(10)?,
        worktree: row.get(11)?,
        settled_at: row.get(12)?,
        unsettled_at: row.get(13)?,
        asked_at: row.get(14)?,
        delegation: row.get(15)?,
        limit: row.get(16)?,
        snoozed_until: row.get(17)?,
        side_of: row.get(18)?,
        issues: row.get(19)?,
        group_id: row.get(20)?,
    })
}

fn read_chat(db: &Connection, id: &str) -> rusqlite::Result<Option<SavedChat>> {
    let chat = db
        .query_row(
            "SELECT id, folder, title, updated_at, is_pinned, archived_at,
                status, is_unread, branch, pull_requests, is_watching,
                worktree, settled_at, unsettled_at, asked_at, delegation, usage_limit,
                snoozed_until, side_of, issues, group_id, data
            FROM chats WHERE id = ?1",
            [id],
            |row| {
                Ok(SavedChat {
                    summary: read_summary(row)?,
                    data: row.get(21)?,
                    turns: Vec::new(),
                })
            },
        )
        .optional()?;
    let Some(mut chat) = chat else {
        return Ok(None);
    };
    chat.turns = db
        .prepare("SELECT data FROM turns WHERE chat_id = ?1 ORDER BY position")?
        .query_map([id], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(Some(chat))
}

/// Saves a change whole or not at all, so a crash can't leave half of it.
fn write_chat(db: &mut Connection, chat: &ChatChange) -> rusqlite::Result<()> {
    let step = db.transaction()?;
    let summary = &chat.summary;
    step.execute(
        "INSERT INTO chats (id, folder, title, updated_at, is_pinned, archived_at, data,
            status, is_unread, branch, pull_requests, is_watching,
            worktree, settled_at, unsettled_at, asked_at, delegation, usage_limit, snoozed_until,
            side_of, issues, group_id)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19,
            ?20, ?21, ?22)
        ON CONFLICT (id) DO UPDATE SET
            folder = excluded.folder,
            title = excluded.title,
            updated_at = excluded.updated_at,
            is_pinned = excluded.is_pinned,
            archived_at = excluded.archived_at,
            data = excluded.data,
            status = excluded.status,
            is_unread = excluded.is_unread,
            branch = excluded.branch,
            pull_requests = excluded.pull_requests,
            is_watching = excluded.is_watching,
            worktree = excluded.worktree,
            settled_at = excluded.settled_at,
            unsettled_at = excluded.unsettled_at,
            asked_at = excluded.asked_at,
            delegation = excluded.delegation,
            usage_limit = excluded.usage_limit,
            snoozed_until = excluded.snoozed_until,
            side_of = excluded.side_of,
            issues = excluded.issues,
            group_id = excluded.group_id",
        params![
            summary.id,
            summary.folder,
            summary.title,
            summary.updated_at,
            summary.is_pinned,
            summary.archived_at,
            chat.data,
            summary.status,
            summary.is_unread,
            summary.branch,
            summary.pull_requests,
            summary.is_watching,
            summary.worktree,
            summary.settled_at,
            summary.unsettled_at,
            summary.asked_at,
            summary.delegation,
            summary.limit,
            summary.snoozed_until,
            summary.side_of,
            summary.issues,
            summary.group_id
        ],
    )?;
    write_turns(&step, chat)?;
    step.commit()
}

fn write_turns(step: &Transaction, chat: &ChatChange) -> rusqlite::Result<()> {
    let id = &chat.summary.id;
    let mut insert = step.prepare_cached(
        "INSERT INTO turns (chat_id, position, data) VALUES (?1, ?2, ?3)
        ON CONFLICT (chat_id, position) DO UPDATE SET data = excluded.data",
    )?;
    for turn in &chat.turns {
        insert.execute(params![id, turn.position, turn.data])?;
        search::index_turn(step, id, turn.position, &turn.data, false)?;
    }
    step.execute(
        "DELETE FROM turns WHERE chat_id = ?1 AND position >= ?2",
        params![id, chat.turn_count],
    )?;
    search::drop_from(step, id, chat.turn_count)
}

fn update_summary(db: &Connection, chat: &ChatSummary) -> rusqlite::Result<()> {
    db.execute(
        "UPDATE chats SET title = ?2, is_pinned = ?3, archived_at = ?4, is_unread = ?5, branch = ?6,
            pull_requests = ?7, is_watching = ?8, worktree = ?9, settled_at = ?10,
            unsettled_at = ?11, asked_at = ?12, delegation = ?13, usage_limit = ?14,
            snoozed_until = ?15, updated_at = ?16, side_of = ?17,
            issues = ?18, group_id = ?19
        WHERE id = ?1",
        params![
            chat.id,
            chat.title,
            chat.is_pinned,
            chat.archived_at,
            chat.is_unread,
            chat.branch,
            chat.pull_requests,
            chat.is_watching,
            chat.worktree,
            chat.settled_at,
            chat.unsettled_at,
            chat.asked_at,
            chat.delegation,
            chat.limit,
            chat.snoozed_until,
            chat.updated_at,
            chat.side_of,
            chat.issues,
            chat.group_id
        ],
    )
    .map(drop)
}

fn erase_chat(db: &mut Connection, id: &str) -> rusqlite::Result<()> {
    let step = db.transaction()?;
    // Its messages go with it.
    step.execute("DELETE FROM chats WHERE id = ?1", [id])?;
    step.execute("DELETE FROM drafts WHERE chat_id = ?1", [id])?;
    step.commit()
}

fn write_project(db: &Connection, project: &SavedProject) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO projects (id, data) VALUES (?1, ?2)
        ON CONFLICT (id) DO UPDATE SET data = excluded.data",
        params![project.id, project.data],
    )
    .map(drop)
}

fn write_group(db: &Connection, group: &SavedGroup) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO chat_groups (id, data) VALUES (?1, ?2)
        ON CONFLICT (id) DO UPDATE SET data = excluded.data",
        params![group.id, group.data],
    )
    .map(drop)
}

/// Takes the group off its chats in the same step, so none points at nothing.
fn erase_group(db: &mut Connection, id: &str) -> rusqlite::Result<()> {
    let step = db.transaction()?;
    step.execute("UPDATE chats SET group_id = NULL WHERE group_id = ?1", [id])?;
    step.execute("DELETE FROM chat_groups WHERE id = ?1", [id])?;
    step.commit()
}

fn list_schedules(db: &Connection) -> rusqlite::Result<Vec<String>> {
    db.prepare("SELECT data FROM schedules ORDER BY rowid")?
        .query_map([], |row| row.get(0))?
        .collect()
}

fn write_schedule(db: &Connection, id: &str, data: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO schedules (id, data) VALUES (?1, ?2)
        ON CONFLICT (id) DO UPDATE SET data = excluded.data",
        params![id, data],
    )
    .map(drop)
}

fn list_workflows(db: &Connection) -> rusqlite::Result<SavedWorkflows> {
    let read = |query: &str| -> rusqlite::Result<Vec<String>> {
        db.prepare(query)?
            .query_map([], |row| row.get(0))?
            .collect()
    };
    Ok(SavedWorkflows {
        workflows: read("SELECT data FROM workflows ORDER BY rowid")?,
        runs: read("SELECT data FROM workflow_runs ORDER BY rowid")?,
    })
}

fn write_workflow(db: &Connection, id: &str, data: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO workflows (id, data) VALUES (?1, ?2)
        ON CONFLICT (id) DO UPDATE SET data = excluded.data",
        params![id, data],
    )
    .map(drop)
}

/// Fails for another run with the same key, and for a workflow that is gone.
fn write_workflow_run(
    db: &Connection,
    id: &str,
    workflow_id: &str,
    key: &str,
    data: &str,
) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO workflow_runs (id, workflow_id, key, data) VALUES (?1, ?2, ?3, ?4)
        ON CONFLICT (id) DO UPDATE SET data = excluded.data",
        params![id, workflow_id, key, data],
    )
    .map(drop)
}

fn write_draft(db: &Connection, draft: &Draft) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO drafts (chat_id, data) VALUES (?1, ?2)
        ON CONFLICT (chat_id) DO UPDATE SET data = excluded.data",
        params![draft.chat_id, draft.data],
    )
    .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        migrate(&mut db).unwrap();
        db
    }

    #[test]
    fn workspace_scripts_require_a_saved_project_folder_and_script() {
        let db = memory();
        write_project(
            &db,
            &SavedProject {
                id: "project".into(),
                data: r#"{"folders":["/work/app","/work/docs"],"scripts":[{"id":"build","command":"bun run build","formerIds":["old"]},{"id":"new","command":"bun run new","isPending":true}]}"#.into(),
            },
        )
        .unwrap();

        let lookup =
            |project, folder, script| read_workspace_script(&db, project, folder, script).unwrap();
        assert_eq!(
            lookup("project", "/work/docs", "build").unwrap(),
            "bun run build"
        );
        assert_eq!(
            lookup("project", "/work/app", "old").unwrap(),
            "bun run build"
        );
        assert_eq!(
            lookup("missing", "/work/app", "build").unwrap_err(),
            "This project was removed."
        );
        assert_eq!(
            lookup("project", "/work/app", "missing").unwrap_err(),
            "This script isn't saved in the project."
        );
        assert_eq!(
            lookup("project", "/work/app", "new").unwrap_err(),
            "This script came from another computer. Allow it on the project's page first."
        );
        assert_eq!(
            lookup("project", "/work/other", "build").unwrap_err(),
            "This folder doesn't belong to the project."
        );
    }

    fn change(turns: &[(i64, &str)], turn_count: i64) -> ChatChange {
        ChatChange {
            summary: ChatSummary {
                id: "a".into(),
                folder: Some("/work/app".into()),
                title: "Fix it".into(),
                updated_at: turn_count,
                is_pinned: false,
                archived_at: None,
                status: Some("completed".into()),
                is_unread: true,
                branch: Some("feat/a".into()),
                pull_requests: Some(r#"[{"url":"https://github.com/me/app/pull/7"}]"#.into()),
                is_watching: false,
                worktree: Some("/trees/app/feat-a".into()),
                settled_at: Some(5),
                unsettled_at: Some(4),
                asked_at: Some(3),
                delegation: Some(r#"{"parentId":"b"}"#.into()),
                limit: Some(r#"{"resetsAt":9}"#.into()),
                snoozed_until: Some(7),
                side_of: Some(r#"{"chatId":"b"}"#.into()),
                issues: Some(r#"["https://github.com/me/app/issues/3"]"#.into()),
                group_id: Some("group".into()),
            },
            data: "{}".into(),
            turns: turns
                .iter()
                .map(|(position, data)| ChangedTurn {
                    position: *position,
                    data: (*data).into(),
                })
                .collect(),
            turn_count,
        }
    }

    fn turns(db: &Connection) -> Vec<String> {
        read_chat(db, "a").unwrap().unwrap().turns
    }

    #[test]
    fn reads_how_chats_end_without_their_messages() {
        let mut db = memory();
        let first = r#"{"id":"t1","startedAt":10,"endedAt":20}"#;
        let last = r#"{"id":"t2","startedAt":30,"model":{"agent":"claude","cliId":"opus"},"prompt":{"effort":"high","access":"ask"}}"#;
        write_chat(&mut db, &change(&[(0, first), (1, last)], 2)).unwrap();
        let heads = read_heads(&db).unwrap();
        let [head] = heads.as_slice() else {
            panic!("one chat was saved");
        };
        assert_eq!(head.chat_id, "a");
        assert_eq!(head.created_at, Some(10));
        assert_eq!(head.turn_id.as_deref(), Some("t2"));
        assert_eq!((head.started_at, head.ended_at), (Some(30), None));
        assert_eq!(
            head.model.as_deref(),
            Some(r#"{"agent":"claude","cliId":"opus"}"#)
        );
        assert_eq!(head.effort.as_deref(), Some("high"));
        assert_eq!(head.access.as_deref(), Some("ask"));

        // One that can't be read doesn't hide the rest.
        write_chat(&mut db, &change(&[(1, "broken")], 2)).unwrap();
        assert!(read_heads(&db).unwrap().is_empty());
    }

    #[test]
    fn measures_storage_in_bytes_for_one_chat() {
        let mut db = memory();
        write_chat(&mut db, &change(&[(0, "é")], 1)).unwrap();
        for (id, contents) in [("a", "🌱"), ("b", "another chat")] {
            write_draft(
                &db,
                &Draft {
                    chat_id: id.into(),
                    data: contents.into(),
                },
            )
            .unwrap();
        }
        assert_eq!(storage_bytes(&db, "a").unwrap(), (4, 4));
        assert_eq!(storage_bytes(&db, "b").unwrap(), (0, 12));
        assert_eq!(storage_bytes(&db, "missing").unwrap(), (0, 0));
    }

    #[test]
    fn saves_only_what_changed_and_drops_what_was_taken_back() {
        let mut db = memory();
        write_chat(&mut db, &change(&[(0, "one"), (1, "two")], 2)).unwrap();
        write_chat(&mut db, &change(&[(1, "two!"), (2, "three")], 3)).unwrap();
        assert_eq!(turns(&db), ["one", "two!", "three"]);

        write_chat(&mut db, &change(&[], 1)).unwrap();
        assert_eq!(turns(&db), ["one"]);
        assert!(read_chat(&db, "b").unwrap().is_none());
    }

    #[test]
    fn keeps_projects_in_the_order_they_were_added() {
        let db = memory();
        let project = |id: &str, data: &str| SavedProject {
            id: id.into(),
            data: data.into(),
        };
        for (id, data) in [("b", "1"), ("a", "2"), ("b", "3")] {
            write_project(&db, &project(id, data)).unwrap();
        }
        let saved = list(&db).unwrap().projects;
        assert_eq!(saved, [project("b", "3"), project("a", "2")]);
    }

    #[test]
    fn archives_without_the_messages_and_deletes_with_them() {
        let mut db = memory();
        write_chat(&mut db, &change(&[(0, "one")], 1)).unwrap();
        let archived = ChatSummary {
            title: "Named".into(),
            updated_at: 8,
            snoozed_until: None,
            is_pinned: true,
            archived_at: Some(5),
            is_unread: false,
            ..change(&[], 1).summary
        };
        update_summary(&db, &archived).unwrap();
        assert_eq!(list(&db).unwrap().chats, [archived]);
        assert_eq!(turns(&db), ["one"]);

        erase_chat(&mut db, "a").unwrap();
        assert!(list(&db).unwrap().chats.is_empty());
        let left: i64 = db
            .query_row("SELECT count(*) FROM turns", [], |row| row.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    #[test]
    fn saves_links_and_unlinks_without_opening_the_chat() {
        let mut db = memory();
        let mut chat = change(&[(0, "one")], 1);
        let links = chat.summary.pull_requests.take();
        write_chat(&mut db, &chat).unwrap();
        chat.summary.pull_requests = links;
        update_summary(&db, &chat.summary).unwrap();
        assert_eq!(
            list(&db).unwrap().chats.as_slice(),
            std::slice::from_ref(&chat.summary)
        );
        chat.summary.pull_requests = None;
        update_summary(&db, &chat.summary).unwrap();
        assert_eq!(list(&db).unwrap().chats, [chat.summary]);
        assert_eq!(turns(&db), ["one"]);
    }

    #[test]
    fn updates_the_first_version_without_losing_chats() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE chats (id TEXT PRIMARY KEY, folder TEXT, title TEXT NOT NULL,
                updated_at INTEGER NOT NULL, data TEXT NOT NULL);
            CREATE TABLE turns (chat_id TEXT, position INTEGER, data TEXT);
            CREATE TABLE drafts (chat_id TEXT PRIMARY KEY, data TEXT NOT NULL);
            INSERT INTO chats VALUES ('a', '/work/app', 'Fix it', 0, '{}');
            INSERT INTO turns VALUES ('a', 0, '{\"status\":\"failed\"}'), ('a', 1, '{\"status\":\"completed\",\"startedAt\":7,\"prompt\":{\"id\":\"p\"}}'),
                ('a', 2, '{\"status\":\"completed\",\"startedAt\":9,\"prompt\":{\"id\":\"w\",\"watch\":{}}}');
            PRAGMA user_version = 1;",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        let expected = ChatSummary {
            is_unread: false,
            branch: None,
            pull_requests: None,
            worktree: None,
            settled_at: None,
            unsettled_at: None,
            asked_at: Some(7),
            delegation: None,
            limit: None,
            snoozed_until: None,
            side_of: None,
            issues: None,
            group_id: None,
            ..change(&[], 0).summary
        };
        assert_eq!(list(&db).unwrap().chats, [expected]);
        migrate(&mut db).unwrap();
    }

    #[test]
    fn keeps_the_pull_request_a_chat_had_as_its_first_link() {
        let mut db = memory();
        write_chat(&mut db, &change(&[], 0)).unwrap();
        db.execute_batch(
            "ALTER TABLE chats DROP COLUMN pull_requests;
            ALTER TABLE chats ADD COLUMN pull_request TEXT;
            UPDATE chats SET pull_request = 'https://github.com/me/app/pull/7';
            ALTER TABLE chats DROP COLUMN worktree;
            ALTER TABLE chats DROP COLUMN settled_at;
            ALTER TABLE chats DROP COLUMN unsettled_at;
            ALTER TABLE chats DROP COLUMN asked_at;
            ALTER TABLE chats DROP COLUMN delegation;
            ALTER TABLE chats DROP COLUMN usage_limit;
            ALTER TABLE chats DROP COLUMN snoozed_until;
            ALTER TABLE chats DROP COLUMN side_of;
            ALTER TABLE chats DROP COLUMN issues;
            ALTER TABLE chats DROP COLUMN group_id;
            DROP TABLE chat_groups;
            DROP TABLE schedules;
            DROP TABLE workflow_runs;
            DROP TABLE workflows;
            DROP TABLE message_search;
            DROP TABLE messages;
            PRAGMA user_version = 5;",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        let expected = ChatSummary {
            worktree: None,
            settled_at: None,
            unsettled_at: None,
            asked_at: None,
            delegation: None,
            limit: None,
            snoozed_until: None,
            side_of: None,
            issues: None,
            group_id: None,
            ..change(&[], 0).summary
        };
        assert_eq!(list(&db).unwrap().chats, [expected]);
    }

    #[test]
    fn keeps_the_chats_of_version_16_out_of_any_group() {
        let mut db = memory();
        write_chat(&mut db, &change(&[(0, "one")], 1)).unwrap();
        db.execute_batch(
            "ALTER TABLE chats DROP COLUMN group_id;
            DROP TABLE chat_groups;
            PRAGMA user_version = 16;",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        let history = list(&db).unwrap();
        let expected = ChatSummary {
            group_id: None,
            ..change(&[], 0).summary
        };
        assert_eq!(
            history.chats,
            [ChatSummary {
                updated_at: 1,
                ..expected
            }]
        );
        assert!(history.groups.is_empty());
        assert_eq!(turns(&db), ["one"]);
    }

    #[test]
    fn deletes_a_group_without_its_chats() {
        let mut db = memory();
        write_chat(&mut db, &change(&[(0, "one")], 1)).unwrap();
        let group = |id: &str, data: &str| SavedGroup {
            id: id.into(),
            data: data.into(),
        };
        write_group(&db, &group("group", "{}")).unwrap();
        write_group(&db, &group("other", "{}")).unwrap();
        write_group(&db, &group("group", r#"{"name":"Renamed"}"#)).unwrap();
        assert_eq!(
            list(&db).unwrap().groups,
            [
                group("group", r#"{"name":"Renamed"}"#),
                group("other", "{}")
            ]
        );

        erase_group(&mut db, "group").unwrap();
        let history = list(&db).unwrap();
        assert_eq!(history.groups, [group("other", "{}")]);
        assert_eq!(history.chats[0].group_id, None);
        assert_eq!(turns(&db), ["one"]);

        // A chat that wasn't opened joins one without its messages.
        let summary = ChatSummary {
            group_id: Some("other".into()),
            ..change(&[], 1).summary
        };
        update_summary(&db, &summary).unwrap();
        assert_eq!(
            list(&db).unwrap().chats[0].group_id.as_deref(),
            Some("other")
        );
    }

    #[test]
    fn refuses_a_chat_that_says_nothing_about_its_links() {
        let mut chat = serde_json::to_value(change(&[], 0).summary).unwrap();
        assert!(serde_json::from_value::<ChatSummary>(chat.clone()).is_ok());
        chat.as_object_mut().unwrap().remove("pullRequests");
        assert!(serde_json::from_value::<ChatSummary>(chat).is_err());
    }

    #[test]
    fn keeps_chats_and_drafts_after_closing() {
        let folder = std::env::temp_dir().join(format!("rcode-history-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("rcode.db");
        let mut db = open(&path).unwrap();
        write_chat(&mut db, &change(&[(0, "one")], 1)).unwrap();
        for text in ["h", "hello"] {
            let draft = Draft {
                chat_id: "b".into(),
                data: text.into(),
            };
            write_draft(&db, &draft).unwrap();
        }
        drop(db);

        let db = open(&path).unwrap();
        let history = list(&db).unwrap();
        assert_eq!(history.chats, [change(&[], 1).summary]);
        assert_eq!(history.drafts.len(), 1);
        assert_eq!(history.drafts[0].data, "hello");
        assert_eq!(turns(&db), ["one"]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = path.metadata().unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        drop(db);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_slow_search_never_holds_up_a_save() {
        let folder = std::env::temp_dir().join(format!("rcode-reader-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("rcode.db");
        let state = std::sync::Arc::new(HistoryState::with_open(open(&path).unwrap()));
        let started = std::sync::Arc::new(std::sync::Barrier::new(2));

        let search = std::thread::spawn({
            let (state, started, path) = (state.clone(), started.clone(), path.clone());
            move || {
                read_with(
                    &state,
                    || Ok(path),
                    |db| {
                        started.wait();
                        // Counts for a while, the way a search through a long
                        // history does.
                        db.query_row(
                            "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n
                         WHERE i < 3000000) SELECT count(*) FROM n",
                            [],
                            |row| row.get::<_, i64>(0),
                        )
                    },
                )
            }
        });
        started.wait();
        let at = std::time::Instant::now();
        {
            let mut db = state.db.lock().unwrap();
            write_chat(db.as_mut().unwrap(), &change(&[(0, "one")], 1)).unwrap();
        }
        let saved_in = at.elapsed();
        let searched = search.join().unwrap().unwrap();
        let searched_in = at.elapsed();

        assert_eq!(searched, 3_000_000);
        assert!(
            saved_in < searched_in / 2,
            "{saved_in:?} vs {searched_in:?}"
        );
        // What was saved is there for the next search, and it can't write.
        read_with(
            &state,
            || unreachable!(),
            |db| {
                assert_eq!(turns(db), ["one"]);
                assert!(db.execute("DELETE FROM turns", []).is_err());
                Ok(())
            },
        )
        .unwrap();
        #[cfg(unix)]
        for name in ["rcode.db", "rcode.db-wal", "rcode.db-shm"] {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(file) = folder.join(name).metadata() {
                assert_eq!(file.permissions().mode() & 0o777, 0o600, "{name}");
            }
        }
        drop(state);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn keeps_what_was_scheduled_in_order() {
        let db = memory();
        for (id, data) in [("b", "one"), ("a", "two"), ("b", "three")] {
            write_schedule(&db, id, data).unwrap();
        }
        assert_eq!(list_schedules(&db).unwrap(), ["three", "two"]);
    }

    #[test]
    fn keeps_how_far_each_run_of_a_workflow_got() {
        let db = memory();
        write_workflow(&db, "w", "flow").unwrap();
        write_workflow_run(&db, "a", "w", "monday", "step 1").unwrap();
        write_workflow_run(&db, "b", "w", "tuesday", "step 1").unwrap();
        write_workflow_run(&db, "a", "w", "monday", "step 2").unwrap();
        // Changing a workflow must not take its runs along.
        write_workflow(&db, "w", "changed").unwrap();
        let saved = list_workflows(&db).unwrap();
        assert_eq!(saved.workflows, ["changed"]);
        assert_eq!(saved.runs, ["step 2", "step 1"]);
    }

    #[test]
    fn starts_no_run_twice_and_none_without_its_workflow() {
        let db = memory();
        write_workflow(&db, "w", "flow").unwrap();
        write_workflow_run(&db, "a", "w", "monday", "one").unwrap();
        assert!(write_workflow_run(&db, "b", "w", "monday", "two").is_err());
        assert!(write_workflow_run(&db, "c", "gone", "monday", "three").is_err());
        db.execute("DELETE FROM workflows WHERE id = 'w'", [])
            .unwrap();
        assert_eq!(list_workflows(&db).unwrap().runs, Vec::<String>::new());
    }

    #[test]
    fn leaves_the_chats_of_a_newer_version_alone() {
        let mut db = memory();
        db.pragma_update(None, "user_version", VERSION + 1).unwrap();
        assert!(migrate(&mut db).unwrap_err().contains("newer version"));
    }
}
