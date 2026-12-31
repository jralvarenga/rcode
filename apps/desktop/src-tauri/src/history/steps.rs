//! Deletes what agents did in old replies once the chat history is large
//! (FR-CH-1), after T3 Code's step retention. It's off until Settings →
//! Storage turns it on, and the page paces it: each call does one small batch.
//!
//! A step is a thought, a tool call or a subagent's message. What the person
//! wrote, what agents answered, plans, pages, notices and the reply's changes
//! always stay, and so does every step something still reads: failed and
//! declined calls, subagents' own calls with their answers, edits when the
//! reply has no `changes`, the pages Sources lists, recordings and tasks.
use super::{HistoryState, with};
use crate::app::AppHandle;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Below this, old steps cost too little to delete.
const MIN_USED_BYTES: i64 = 1 << 30;
const DAY_MS: i64 = 24 * 60 * 60 * 1000;
/// Subagents' steps and tasks' go after this long without activity.
const SUBAGENT_AGE_MS: i64 = 2 * DAY_MS;
/// Every other step goes after this long.
const STEP_AGE_MS: i64 = 30 * DAY_MS;
/// Most messages one batch reads.
const BATCH_TURNS: usize = 16;
/// Most bytes one batch reads, so a lock is never held long.
const BATCH_BYTES: usize = 4 << 20;
/// Most time one read holds the lock while it looks for chats.
const READ_BUDGET: Duration = Duration::from_millis(8);

/// What a chat must not be for its steps to go: at work, waiting, put away for
/// later, part of another, or still owed to the chat that asked for it.
const UNTOUCHED: &str = "status IS NOT 'running'
    AND is_watching = 0
    AND usage_limit IS NULL
    AND snoozed_until IS NULL
    AND side_of IS NULL
    AND (delegation IS NULL OR (json_valid(delegation)
        AND COALESCE(json_extract(delegation, '$.isPending'), 0) = 0))
    AND json_valid(data)
    AND json_extract(data, '$.live') IS NULL
    AND json_extract(data, '$.away') IS NULL
    AND COALESCE(json_array_length(data, '$.queue'), 0) = 0
    AND COALESCE(json_array_length(data, '$.secrets'), 0) = 0";

/// Where a pass got to: the last message it read.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepCursor {
    chat_id: String,
    position: i64,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StepBatch {
    /// Where the next batch starts, or `None` once the pass is over.
    cursor: Option<StepCursor>,
    /// How many steps went.
    deleted: u64,
    /// How long it worked, so the page rests in proportion.
    busy_ms: f64,
}

/// Deletes old steps of one small batch of messages, from `cursor` on. Chats
/// in `skip` are at work in the page, which knows before the database does.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_old_steps(
    app: AppHandle,
    cursor: Option<StepCursor>,
    skip: Vec<String>,
) -> Result<StepBatch, String> {
    crate::app::async_runtime::spawn_blocking(move || {
        let state = app.state::<HistoryState>();
        let started = Instant::now();
        let read = with(&app, &state, |db| {
            read_batch(db, cursor.as_ref(), now_ms(), &skip, MIN_USED_BYTES)
        })?;
        let Some((candidates, next)) = read else {
            return Ok(StepBatch {
                cursor: None,
                deleted: 0,
                busy_ms: started.elapsed().as_secs_f64() * 1000.,
            });
        };
        // Read and written apart, so the lock isn't held while it's worked out.
        let trimmed: Vec<_> = candidates.iter().filter_map(trim).collect();
        let deleted = if trimmed.is_empty() {
            0
        } else {
            with(&app, &state, |db| write_batch(db, &trimmed))?
        };
        Ok(StepBatch {
            cursor: Some(next),
            deleted,
            busy_ms: started.elapsed().as_secs_f64() * 1000.,
        })
    })
    .await
    .map_err(|_| "Old steps couldn't be deleted.".to_owned())?
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| {
            i64::try_from(since.as_millis()).unwrap_or(i64::MAX)
        })
}

/// One saved message that may have steps to delete.
#[derive(Debug)]
pub(super) struct Candidate {
    chat_id: String,
    position: i64,
    /// The chat's, to see whether it woke up before the write.
    updated_at: i64,
    /// Whether all its steps can go, not only its subagents'.
    is_old: bool,
    data: String,
}

/// A message without its old steps.
#[derive(Debug)]
pub(super) struct Trimmed {
    chat_id: String,
    position: i64,
    updated_at: i64,
    /// The size it had, to see whether it was saved again since.
    read_bytes: usize,
    data: String,
    deleted: u64,
}

/// Reads the next messages of chats quiet long enough, or `None` when the
/// pass is over or the history is too small to start one.
pub(super) fn read_batch(
    db: &Connection,
    cursor: Option<&StepCursor>,
    now: i64,
    skip: &[String],
    min_used_bytes: i64,
) -> rusqlite::Result<Option<(Vec<Candidate>, StepCursor)>> {
    // Only a pass that starts looks at the size: one that stopped as soon as the
    // history got small would clean some chats and not others.
    if cursor.is_none() && used_bytes(db)? < min_used_bytes {
        return Ok(None);
    }
    let started = Instant::now();
    let mut at = cursor.cloned().unwrap_or(StepCursor {
        chat_id: String::new(),
        position: -1,
    });
    let mut is_same_chat = cursor.is_some();
    let mut candidates = Vec::new();
    let mut bytes = 0;
    let mut next_chat = db.prepare_cached(&format!(
        "SELECT id, updated_at, delegation IS NOT NULL FROM chats
        WHERE (id > ?1 OR (?2 AND id = ?1)) AND updated_at < ?3 AND {UNTOUCHED}
        ORDER BY id LIMIT 1"
    ))?;
    let mut turns = db.prepare_cached(
        "SELECT position, data FROM turns WHERE chat_id = ?1 AND position > ?2
        ORDER BY position",
    )?;
    loop {
        let chat = next_chat
            .query_row(
                params![at.chat_id, is_same_chat, now - SUBAGENT_AGE_MS],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, bool>(2)?,
                    ))
                },
            )
            .optional()?;
        let Some((chat_id, updated_at, is_task)) = chat else {
            // Nothing is left after the last one read.
            return Ok((!candidates.is_empty()).then_some((candidates, at)));
        };
        if !is_same_chat || at.chat_id != chat_id {
            at = StepCursor {
                chat_id,
                position: -1,
            };
        }
        is_same_chat = false;
        if !skip.contains(&at.chat_id) {
            let is_old = is_task || updated_at < now - STEP_AGE_MS;
            let mut rows = turns.query(params![at.chat_id, at.position])?;
            while let Some(row) = rows.next()? {
                let position: i64 = row.get(0)?;
                let data: String = row.get(1)?;
                at.position = position;
                bytes += data.len();
                candidates.push(Candidate {
                    chat_id: at.chat_id.clone(),
                    position,
                    updated_at,
                    is_old,
                    data,
                });
                if candidates.len() >= BATCH_TURNS || bytes >= BATCH_BYTES {
                    // The same chat goes on from here next time.
                    return Ok(Some((candidates, at)));
                }
            }
        }
        if started.elapsed() >= READ_BUDGET {
            return Ok(Some((candidates, at)));
        }
    }
}

/// The bytes the history uses, without the pages it has free.
pub(super) fn used_bytes(db: &Connection) -> rusqlite::Result<i64> {
    db.query_row(
        "SELECT (page_count - freelist_count) * page_size
        FROM pragma_page_count, pragma_freelist_count, pragma_page_size",
        [],
        |row| row.get(0),
    )
}

/// What becomes of one part of a reply.
#[derive(PartialEq)]
enum Fate {
    Keep,
    /// Kept without what it printed.
    Quiet,
    Delete,
}

/// Takes the old steps out of a message, or `None` when nothing changes. One
/// that can't be read, or is still being written, is left alone.
pub(super) fn trim(candidate: &Candidate) -> Option<Trimmed> {
    if !could_have_steps(candidate) {
        return None;
    }
    let mut turn: Value = serde_json::from_str(&candidate.data).ok()?;
    let fields = turn.as_object_mut()?;
    // A reply still being written isn't over.
    if fields
        .get("status")
        .and_then(Value::as_str)
        .is_none_or(|status| status == "running")
    {
        return None;
    }
    // `listEdits` reads the tools' edits only when the turn has no changes.
    let has_changes = fields
        .get("changes")
        .is_some_and(|changes| !changes.is_null());
    let parts = fields.get_mut("parts")?.as_array_mut()?;
    let answer_edge = call_before_answer(parts);
    let mut deleted = 0;
    let mut quieted = false;
    let mut index = 0;
    parts.retain_mut(|part| {
        let fate = fate(
            part,
            candidate.is_old,
            has_changes,
            Some(index) == answer_edge,
        );
        index += 1;
        match fate {
            Fate::Keep => true,
            Fate::Quiet => {
                quieted |= quiet(part);
                true
            }
            Fate::Delete => {
                deleted += 1;
                false
            }
        }
    });
    if deleted == 0 && !quieted {
        return None;
    }
    if deleted > 0 {
        let before = fields
            .get("deletedSteps")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        fields.insert("deletedSteps".into(), Value::from(before + deleted));
    }
    Some(Trimmed {
        chat_id: candidate.chat_id.clone(),
        position: candidate.position,
        updated_at: candidate.updated_at,
        read_bytes: candidate.data.len(),
        data: serde_json::to_string(&turn).ok()?,
        deleted,
    })
}

/// Skips reading messages that have nothing to delete. The page writes JSON
/// without spaces.
fn could_have_steps(candidate: &Candidate) -> bool {
    let data = &candidate.data;
    let has_subagents = data.contains(r#""parentId":""#) || data.contains(r#""subagentText""#);
    has_subagents
        || (candidate.is_old
            && (data.contains(r#""type":"tool""#) || data.contains(r#""type":"thinking""#)))
}

fn kind_of(part: &Value) -> Option<&str> {
    part.get("type").and_then(Value::as_str)
}

/// The call `finalAnswer` stops at: the last one before the reply's last text.
/// Without it, the answer would take in what was said before the work.
fn call_before_answer(parts: &[Value]) -> Option<usize> {
    let answer = parts.iter().rposition(|part| {
        matches!(kind_of(part), Some("text" | "planDocument" | "html"))
            && part
                .get("text")
                .and_then(Value::as_str)
                .is_some_and(|text| !text.trim().is_empty())
    })?;
    parts[..answer]
        .iter()
        .rposition(|part| kind_of(part) == Some("tool"))
}

fn fate(part: &Value, is_old: bool, has_changes: bool, is_before_answer: bool) -> Fate {
    match kind_of(part) {
        Some("subagentText") => Fate::Delete,
        Some("thinking") if is_old => Fate::Delete,
        Some("tool") => {
            let Some(tool) = part.get("tool").and_then(Value::as_object) else {
                return Fate::Keep;
            };
            let is_subagent_step = tool.get("parentId").is_some_and(|parent| !parent.is_null());
            if !is_old && !is_subagent_step {
                return Fate::Keep;
            }
            tool_fate(tool, has_changes, is_before_answer)
        }
        _ => Fate::Keep,
    }
}

fn tool_fate(tool: &Map<String, Value>, has_changes: bool, is_before_answer: bool) -> Fate {
    let text = |key: &str| tool.get(key).and_then(Value::as_str).unwrap_or("");
    // Failures are told to the next agent, and running ones aren't over.
    if text("status") != "done" {
        return Fate::Keep;
    }
    let is_subagent_step = tool.get("parentId").is_some_and(|parent| !parent.is_null());
    // A subagent's call holds what it found.
    if text("kind") == "agent" && !is_subagent_step {
        return Fate::Keep;
    }
    let name = text("subject").lines().next().unwrap_or("");
    let action = tool
        .get("integration")
        .and_then(|integration| integration.get("action"))
        .and_then(Value::as_str)
        .unwrap_or("");
    // A recording's path, and the tasks handed to other agents.
    let is_kept = ["preview_recording_stop", "delegate_task"]
        .iter()
        .any(|kept| name.ends_with(kept) || action == *kept);
    if is_kept {
        return Fate::Keep;
    }
    let has_diffs = tool
        .get("diffs")
        .and_then(Value::as_array)
        .is_some_and(|diffs| !diffs.is_empty());
    // Changes and undo read these, and Sources reads the pages.
    if (has_diffs && !has_changes) || text("kind") == "web" || is_before_answer {
        return Fate::Quiet;
    }
    Fate::Delete
}

/// Drops what a call printed. Says whether there was anything.
fn quiet(part: &mut Value) -> bool {
    let Some(output) = part.get_mut("tool").and_then(|tool| tool.get_mut("output")) else {
        return false;
    };
    if output.is_null() {
        return false;
    }
    *output = Value::Null;
    true
}

/// Saves trimmed messages in one short step, each only while its chat is as it
/// was read: still quiet, untouched, and the message not saved again since.
pub(super) fn write_batch(db: &mut Connection, trimmed: &[Trimmed]) -> rusqlite::Result<u64> {
    let step = db.transaction()?;
    let mut deleted = 0;
    {
        let mut is_quiet = step.prepare_cached(&format!(
            "SELECT 1 FROM chats WHERE id = ?1 AND updated_at = ?2 AND {UNTOUCHED}"
        ))?;
        // Changing `data` leaves `messages`, and so the search, as it was.
        let mut update = step.prepare_cached(
            "UPDATE turns SET data = ?3
            WHERE chat_id = ?1 AND position = ?2 AND octet_length(data) = ?4",
        )?;
        let mut checked: Option<(&str, bool)> = None;
        for turn in trimmed {
            let is_still_quiet = match checked {
                Some((chat_id, is_quiet)) if chat_id == turn.chat_id => is_quiet,
                _ => {
                    let is_quiet = is_quiet.exists(params![turn.chat_id, turn.updated_at])?;
                    checked = Some((&turn.chat_id, is_quiet));
                    is_quiet
                }
            };
            if !is_still_quiet {
                continue;
            }
            let bytes = i64::try_from(turn.read_bytes).unwrap_or(i64::MAX);
            let changed = update.execute(params![turn.chat_id, turn.position, turn.data, bytes])?;
            if changed > 0 {
                deleted += turn.deleted;
            }
        }
    }
    step.commit()?;
    Ok(deleted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: i64 = 1_000 * DAY_MS;

    fn memory() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        super::super::migrate(&mut db).unwrap();
        db
    }

    fn tool(id: &str, kind: &str, status: &str, parent: Option<&str>) -> Value {
        json!({
            "id": id, "type": "tool", "startedAt": 1, "endedAt": 2,
            "tool": {
                "id": id, "kind": kind, "subject": format!("{kind} {id}"), "status": status,
                "output": "printed", "diffs": [], "parentId": parent, "prompt": null,
                "agent": null, "integration": null,
            },
        })
    }

    fn part(kind: &str, id: &str) -> Value {
        json!({ "id": id, "type": kind, "startedAt": 1, "endedAt": 2, "text": "words" })
    }

    fn turn(parts: Vec<Value>) -> Value {
        json!({
            "id": "t", "startedAt": 1, "endedAt": 2, "status": "completed",
            "model": { "id": "m" }, "parts": parts, "mystery": { "kept": true },
        })
    }

    /// Saves a chat with the given columns, and its messages as the page does.
    fn save(
        db: &mut Connection,
        chat: &str,
        updated_at: i64,
        column: Option<(&str, &str)>,
        data: &str,
        turns: &[Value],
    ) {
        let (name, value) = column.map_or((String::new(), String::new()), |(name, value)| {
            (format!(", {name}"), format!(", {value}"))
        });
        let step = db.transaction().unwrap();
        step.execute(
            &format!(
                "INSERT INTO chats (id, title, updated_at, data{name})
                VALUES (?1, 'Chat', ?2, ?3{value})"
            ),
            params![chat, updated_at, data],
        )
        .unwrap();
        for (position, turn) in (0..).zip(turns) {
            let data = turn.to_string();
            step.execute(
                "INSERT INTO turns (chat_id, position, data) VALUES (?1, ?2, ?3)",
                params![chat, position, data],
            )
            .unwrap();
            super::super::search::index_turn(&step, chat, position, &data, false).unwrap();
        }
        step.commit().unwrap();
    }

    fn quiet_chat(db: &mut Connection, chat: &str, updated_at: i64, turns: &[Value]) {
        save(db, chat, updated_at, None, r#"{"queue":[]}"#, turns);
    }

    /// Runs a whole pass, as the page does, and counts what went.
    fn pass(db: &mut Connection, skip: &[String]) -> u64 {
        let mut cursor = None;
        let mut deleted = 0;
        while let Some((candidates, next)) = read_batch(db, cursor.as_ref(), NOW, skip, 0).unwrap()
        {
            let trimmed: Vec<_> = candidates.iter().filter_map(trim).collect();
            deleted += write_batch(db, &trimmed).unwrap();
            cursor = Some(next);
        }
        deleted
    }

    fn saved(db: &Connection, chat: &str, position: i64) -> Value {
        let data: String = db
            .query_row(
                "SELECT data FROM turns WHERE chat_id = ?1 AND position = ?2",
                params![chat, position],
                |row| row.get(0),
            )
            .unwrap();
        serde_json::from_str(&data).unwrap()
    }

    fn part_ids(turn: &Value) -> Vec<&str> {
        turn["parts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|part| part["id"].as_str().unwrap())
            .collect()
    }

    fn old() -> i64 {
        NOW - STEP_AGE_MS - 1
    }

    fn recent() -> i64 {
        NOW - SUBAGENT_AGE_MS - 1
    }

    fn every_kind() -> Value {
        let mut web = tool("web", "web", "done", None);
        web["tool"]["subject"] = json!("https://example.com");
        let mut edit = tool("edit", "edit", "done", None);
        edit["tool"]["diffs"] = json!([{ "path": "a.ts", "change": "edited", "lines": ["+a"],
            "starts": [1], "added": 1, "removed": 0, "isBinary": false }]);
        let mut recording = tool("recording", "other", "done", None);
        recording["tool"]["subject"] = json!("rcode · preview_recording_stop");
        let mut task = tool("task", "other", "done", None);
        task["tool"]["subject"] = json!("rcode · delegate_task\n{}");
        turn(vec![
            part("text", "intro"),
            part("thinking", "thought"),
            tool("read", "read", "done", None),
            tool("failed", "command", "failed", None),
            tool("declined", "command", "declined", None),
            tool("agent", "agent", "done", None),
            tool("inner", "read", "done", Some("agent")),
            json!({ "id": "said", "type": "subagentText", "parentId": "agent", "startedAt": 1, "text": "found" }),
            web,
            edit,
            recording,
            task,
            json!({ "id": "plan", "type": "plan", "startedAt": 1, "steps": [] }),
            part("planDocument", "document"),
            json!({ "id": "page", "type": "html", "startedAt": 1, "title": "T", "html": "<p>", "height": 1, "text": "" }),
            part("notice", "notice"),
            tool("last", "command", "done", None),
            part("text", "answer"),
        ])
    }

    #[test]
    fn old_chats_lose_their_steps_but_keep_what_is_read() {
        let mut db = memory();
        quiet_chat(&mut db, "a", old(), &[every_kind()]);

        assert_eq!(pass(&mut db, &[]), 4);

        let turn = saved(&db, "a", 0);
        assert_eq!(
            part_ids(&turn),
            [
                "intro",
                "failed",
                "declined",
                "agent",
                "web",
                "edit",
                "recording",
                "task",
                "plan",
                "document",
                "page",
                "notice",
                "last",
                "answer"
            ]
        );
        assert_eq!(turn["deletedSteps"], 4);
        let parts = turn["parts"].as_array().unwrap();
        let output = |id: &str| {
            parts.iter().find(|part| part["id"] == id).unwrap()["tool"]["output"].clone()
        };
        // What Sources, changes and the final answer need stays, without output.
        assert_eq!(output("web"), Value::Null);
        assert_eq!(output("edit"), Value::Null);
        assert_eq!(output("last"), Value::Null);
        assert_eq!(output("failed"), "printed");
        assert_eq!(output("agent"), "printed");
        assert_eq!(output("recording"), "printed");
        assert_eq!(output("task"), "printed");
        assert_eq!(turn["mystery"], json!({ "kept": true }));
    }

    #[test]
    fn the_answer_stays_the_same_when_a_call_comes_after_it() {
        let mut db = memory();
        let reply = turn(vec![
            part("text", "intro"),
            tool("first", "read", "done", None),
            tool("before", "command", "done", None),
            part("text", "answer"),
            tool("after", "other", "done", None),
        ]);
        quiet_chat(&mut db, "a", old(), &[reply]);

        assert_eq!(pass(&mut db, &[]), 2);

        assert_eq!(part_ids(&saved(&db, "a", 0)), ["intro", "before", "answer"]);
    }

    #[test]
    fn edits_go_when_the_reply_keeps_its_changes() {
        let mut db = memory();
        let mut with_changes = every_kind();
        with_changes["changes"] = json!([]);
        quiet_chat(&mut db, "a", old(), &[with_changes]);

        assert_eq!(pass(&mut db, &[]), 5);

        assert!(!part_ids(&saved(&db, "a", 0)).contains(&"edit"));
    }

    #[test]
    fn chats_quiet_for_days_only_lose_their_subagents_steps() {
        let mut db = memory();
        quiet_chat(&mut db, "a", recent(), &[every_kind()]);

        assert_eq!(pass(&mut db, &[]), 2);

        let turn = saved(&db, "a", 0);
        let ids = part_ids(&turn);
        assert!(!ids.contains(&"inner") && !ids.contains(&"said"));
        assert!(ids.contains(&"thought") && ids.contains(&"read"));
        let read = turn["parts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|part| part["id"] == "read");
        assert_eq!(read.unwrap()["tool"]["output"], "printed");
    }

    #[test]
    fn tasks_lose_every_step_after_two_days() {
        let mut db = memory();
        save(
            &mut db,
            "a",
            recent(),
            Some(("delegation", r#"'{"isPending":false}'"#)),
            r#"{"queue":[]}"#,
            &[every_kind()],
        );

        assert_eq!(pass(&mut db, &[]), 4);
    }

    #[test]
    fn recent_chats_keep_everything() {
        let mut db = memory();
        quiet_chat(&mut db, "a", NOW - DAY_MS, &[every_kind()]);

        assert_eq!(pass(&mut db, &[]), 0);
        assert_eq!(saved(&db, "a", 0), every_kind());
    }

    #[test]
    fn protected_chats_are_never_touched() {
        let mut db = memory();
        let quiet = r#"{"queue":[]}"#;
        let protected = [
            (Some(("status", "'running'")), quiet),
            (Some(("is_watching", "1")), quiet),
            (Some(("usage_limit", "'{}'")), quiet),
            (Some(("snoozed_until", "5")), quiet),
            (Some(("side_of", r#"'{"chatId":"b"}'"#)), quiet),
            (Some(("delegation", r#"'{"isPending":true}'"#)), quiet),
            (Some(("delegation", "'broken'")), quiet),
            (None, r#"{"queue":[],"live":{"run":"r"}}"#),
            (None, r#"{"queue":[{"id":"p"}]}"#),
            (None, r#"{"queue":[],"secrets":[{"id":"s"}]}"#),
            (None, r#"{"queue":[],"away":{"computer":"c"}}"#),
            (None, "not json"),
        ];
        for (index, (column, data)) in protected.into_iter().enumerate() {
            save(
                &mut db,
                &format!("chat{index}"),
                old(),
                column,
                data,
                &[every_kind()],
            );
        }
        quiet_chat(&mut db, "skipped", old(), &[every_kind()]);
        let mut running = every_kind();
        running["status"] = json!("running");
        quiet_chat(&mut db, "replying", old(), &[running.clone()]);

        assert_eq!(pass(&mut db, &["skipped".into()]), 0);

        for index in 0..protected.len() {
            assert_eq!(saved(&db, &format!("chat{index}"), 0), every_kind());
        }
        assert_eq!(saved(&db, "replying", 0), running);
    }

    #[test]
    fn a_chat_that_wakes_up_before_the_write_is_left_alone() {
        let mut db = memory();
        quiet_chat(&mut db, "a", old(), &[every_kind()]);
        quiet_chat(&mut db, "b", old(), &[every_kind()]);
        let (candidates, _) = read_batch(&db, None, NOW, &[], 0).unwrap().unwrap();
        let trimmed: Vec<_> = candidates.iter().filter_map(trim).collect();
        db.execute("UPDATE chats SET updated_at = ?1 WHERE id = 'a'", [NOW])
            .unwrap();
        // The other one was saved again with something new.
        let mut longer = every_kind();
        longer["parts"]
            .as_array_mut()
            .unwrap()
            .push(part("text", "more"));
        db.execute(
            "UPDATE turns SET data = ?1 WHERE chat_id = 'b'",
            [longer.to_string()],
        )
        .unwrap();

        assert_eq!(write_batch(&mut db, &trimmed).unwrap(), 0);

        assert_eq!(saved(&db, "a", 0), every_kind());
        assert_eq!(saved(&db, "b", 0), longer);
    }

    #[test]
    fn a_damaged_message_is_skipped_and_the_pass_goes_on() {
        let mut db = memory();
        quiet_chat(&mut db, "a", old(), &[every_kind()]);
        db.execute(
            "INSERT INTO turns (chat_id, position, data) VALUES ('a', 1, '{\"type\":\"tool\" broken')",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO turns (chat_id, position, data) VALUES ('a', 2, '{\"parts\":\"no\",\"type\":\"tool\"}')",
            [],
        )
        .unwrap();
        quiet_chat(&mut db, "b", old(), &[every_kind()]);

        assert_eq!(pass(&mut db, &[]), 8);
    }

    #[test]
    fn a_second_pass_does_nothing() {
        let mut db = memory();
        quiet_chat(&mut db, "a", old(), &[every_kind(), every_kind()]);
        assert_eq!(pass(&mut db, &[]), 8);
        let before = saved(&db, "a", 1);

        assert_eq!(pass(&mut db, &[]), 0);

        assert_eq!(saved(&db, "a", 1), before);
    }

    #[test]
    fn the_chat_keeps_its_time_and_is_still_found() {
        let mut db = memory();
        let mut said = every_kind();
        said["prompt"] = json!({ "id": "p", "text": "rename the parser" });
        quiet_chat(&mut db, "a", old(), &[said]);
        let indexed: i64 = db
            .query_row("SELECT COUNT(*) FROM messages", [], |row| row.get(0))
            .unwrap();

        pass(&mut db, &[]);

        let updated_at: i64 = db
            .query_row("SELECT updated_at FROM chats WHERE id = 'a'", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(updated_at, old());
        let still: i64 = db
            .query_row("SELECT COUNT(*) FROM messages", [], |row| row.get(0))
            .unwrap();
        assert_eq!(still, indexed);
        let found = super::super::search::search(&db, "parser", None, 10).unwrap();
        assert_eq!(found.len(), 1);
    }

    #[test]
    fn a_small_history_is_left_as_it_is() {
        let mut db = memory();
        quiet_chat(&mut db, "a", old(), &[every_kind()]);
        let used = used_bytes(&db).unwrap();

        assert!(read_batch(&db, None, NOW, &[], used + 1).unwrap().is_none());
        assert!(read_batch(&db, None, NOW, &[], used).unwrap().is_some());
    }

    #[test]
    fn a_pass_that_started_goes_on_once_the_history_is_small() {
        let mut db = memory();
        let turns: Vec<_> = (0..=BATCH_TURNS).map(|_| every_kind()).collect();
        quiet_chat(&mut db, "a", old(), &turns);
        let (_, cursor) = read_batch(&db, None, NOW, &[], 0).unwrap().unwrap();

        let rest = read_batch(&db, Some(&cursor), NOW, &[], i64::MAX).unwrap();

        assert_eq!(rest.unwrap().0.len(), 1);
    }

    #[test]
    fn batches_stop_at_their_size_and_go_on_from_there() {
        let mut db = memory();
        let turns: Vec<_> = (0..BATCH_TURNS + 3).map(|_| every_kind()).collect();
        quiet_chat(&mut db, "a", old(), &turns);

        let (first, cursor) = read_batch(&db, None, NOW, &[], 0).unwrap().unwrap();
        assert_eq!(first.len(), BATCH_TURNS);
        let (rest, _) = read_batch(&db, Some(&cursor), NOW, &[], 0)
            .unwrap()
            .unwrap();
        assert_eq!(rest.len(), 3);
        assert_eq!(pass(&mut db, &[]), 4 * (BATCH_TURNS as u64 + 3));
    }

    /// Measures a pass and the reclaim after it on a made-up history.
    #[test]
    #[ignore = "measures a large made-up history"]
    fn measure_old_steps() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("rcode.db");
        let mut db = super::super::open(&path).unwrap();
        let output = "o".repeat(8 * 1024);
        let reply = |index: usize| {
            let mut parts = vec![part("text", "intro")];
            for step in 0..6 {
                let mut call = tool(&format!("c{step}"), "command", "done", None);
                call["tool"]["output"] = json!(output);
                parts.push(call);
                parts.push(json!({ "id": format!("h{step}"), "type": "thinking", "startedAt": 1, "text": "t".repeat(2048) }));
            }
            parts.push(tool("agent", "agent", "done", None));
            let mut inner = tool("inner", "read", "done", Some("agent"));
            inner["tool"]["output"] = json!(output);
            parts.push(inner);
            parts.push(part("text", "answer"));
            let mut turn = turn(parts);
            turn["prompt"] = json!({ "id": format!("p{index}"), "text": "fix the parser" });
            turn
        };
        let started = Instant::now();
        let long: Vec<_> = (0..300).map(reply).collect();
        quiet_chat(&mut db, "long", old(), &long);
        let short: Vec<_> = (0..40).map(reply).collect();
        for chat in 0..119 {
            quiet_chat(&mut db, &format!("chat{chat:03}"), old(), &short);
        }
        db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .unwrap();
        let size = || fs_size(&path);
        eprintln!("made in {:?}: {} MB", started.elapsed(), size() / 1_000_000);
        let load = |db: &Connection| {
            let at = Instant::now();
            let chat = super::super::read_chat(db, "long").unwrap().unwrap();
            let bytes: usize = chat.turns.iter().map(String::len).sum();
            (at.elapsed(), bytes)
        };
        let (before_load, before_bytes) = load(&db);

        let started = Instant::now();
        let mut cursor = None;
        let mut deleted = 0;
        let mut longest = Duration::ZERO;
        let mut batches = 0;
        loop {
            let at = Instant::now();
            let Some((candidates, next)) = read_batch(&db, cursor.as_ref(), NOW, &[], 0).unwrap()
            else {
                break;
            };
            longest = longest.max(at.elapsed());
            let trimmed: Vec<_> = candidates.iter().filter_map(trim).collect();
            let at = Instant::now();
            deleted += write_batch(&mut db, &trimmed).unwrap();
            longest = longest.max(at.elapsed());
            cursor = Some(next);
            batches += 1;
        }
        eprintln!(
            "pass: {deleted} steps in {batches} batches, {:?} working, longest lock {longest:?}",
            started.elapsed()
        );
        let (after_load, after_bytes) = load(&db);
        eprintln!(
            "long chat: {} MB in {before_load:?} before, {} MB in {after_load:?} after",
            before_bytes / 1_000_000,
            after_bytes / 1_000_000
        );

        let state = HistoryState::with_open(db);
        let started = Instant::now();
        let longest = std::sync::Mutex::new(Duration::ZERO);
        let mut reclaimed = 0;
        while started.elapsed() < Duration::from_secs(20) {
            let pages = super::super::reclaim::reclaim(&state, |rest| {
                let mut longest = longest.lock().unwrap();
                *longest = (*longest).max(rest / 3);
            })
            .unwrap();
            if pages == 0 {
                break;
            }
            reclaimed += pages;
        }
        let db = state.db.into_inner().unwrap().unwrap();
        db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .unwrap();
        eprintln!(
            "reclaim: {reclaimed} pages in {:?}, longest batch at most {:?}, {} MB left with {} MB free",
            started.elapsed(),
            *longest.lock().unwrap(),
            size() / 1_000_000,
            used_free(&db) / 1_000_000
        );
    }

    fn fs_size(path: &std::path::Path) -> u64 {
        std::fs::metadata(path).unwrap().len()
    }

    fn used_free(db: &Connection) -> i64 {
        db.query_row(
            "SELECT freelist_count * page_size FROM pragma_freelist_count, pragma_page_size",
            [],
            |row| row.get(0),
        )
        .unwrap()
    }
}
