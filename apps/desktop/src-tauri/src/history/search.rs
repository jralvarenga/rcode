//! Finds chats by what was said in them (FR-CH-1), after T3 Code's thread search.
//!
//! What the person wrote and what agents answered is kept apart from the rest
//! of a message, with a trigram index over it: it finds any part of a word of
//! three letters or more, whatever its case or accents, without reading every
//! chat. What tools read and printed isn't in it.
use super::{HistoryState, with};
use crate::app::{AppHandle, State};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, params, params_from_iter};
use serde::{Deserialize, Serialize, de::IgnoredAny};
use serde_json::json;
use std::collections::HashMap;

/// The newest messages looked at for one search, so a common word stays fast.
const READ_LIMIT: usize = 1000;
const MAX_QUERY: usize = 200;
/// The index holds nothing shorter.
const MIN_WORD: usize = 3;
/// A shorter part of a word is noise: "del" isn't looking for "model".
const MIN_INSIDE: usize = 4;
const SNIPPET: usize = 200;
/// What comes before the match in its snippet, so one line still shows it.
const LEAD: usize = 28;
/// How many matches of one message are weighed.
const MAX_MARKS: usize = 200;
const PREVIEW: usize = 600;
const OPEN: char = '\u{2}';
const CLOSE: char = '\u{3}';

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    text: String,
    is_match: bool,
}

/// The best message of a chat for what was searched.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageMatch {
    chat_id: String,
    turn_id: String,
    /// Which message of the chat, counted from 0.
    position: i64,
    /// `user` or `agent`.
    source: String,
    sent_at: i64,
    snippet: Vec<Segment>,
    /// How many of its messages match.
    hits: usize,
}

/// One message and its answer, to look at a chat without opening it.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct ChatPreview {
    prompt: Option<String>,
    reply: Option<String>,
}

/// Finds the chats where every word was said, the best match first. With
/// `chat_ids`, only among those.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn search_messages(
    app: AppHandle,
    state: State<'_, HistoryState>,
    query: String,
    chat_ids: Option<Vec<String>>,
    limit: usize,
) -> Result<Vec<MessageMatch>, String> {
    with(&app, &state, |db| {
        search(db, &query, chat_ids.as_deref(), limit)
    })
}

/// Reads a message of a chat and its answer, the last one by default.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn chat_preview(
    app: AppHandle,
    state: State<'_, HistoryState>,
    chat_id: String,
    turn_id: Option<String>,
) -> Result<ChatPreview, String> {
    with(&app, &state, |db| preview(db, &chat_id, turn_id.as_deref()))
}

/// Makes the index and fills it with the messages saved before it.
pub(super) fn create(step: &Transaction) -> rusqlite::Result<()> {
    // `id` is a key of its own because VACUUM can renumber any other rowid,
    // and the index would then point at other messages. With `secure-delete`,
    // the words of a deleted chat leave the index at once.
    step.execute_batch(
        "CREATE TABLE messages (
            id INTEGER PRIMARY KEY,
            chat_id TEXT NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
            position INTEGER NOT NULL,
            source TEXT NOT NULL,
            turn_id TEXT NOT NULL,
            sent_at INTEGER NOT NULL,
            text TEXT NOT NULL,
            UNIQUE (chat_id, position, source)
        );
        CREATE VIRTUAL TABLE message_search USING fts5(
            text, content = 'messages', content_rowid = 'id',
            tokenize = 'trigram remove_diacritics 1'
        );
        INSERT INTO message_search (message_search, rank) VALUES ('secure-delete', 1);
        CREATE TRIGGER messages_added AFTER INSERT ON messages BEGIN
            INSERT INTO message_search (rowid, text) VALUES (new.id, new.text);
        END;
        CREATE TRIGGER messages_removed AFTER DELETE ON messages BEGIN
            INSERT INTO message_search (message_search, rowid, text)
                VALUES ('delete', old.id, old.text);
        END;
        CREATE TRIGGER messages_changed AFTER UPDATE OF text ON messages BEGIN
            INSERT INTO message_search (message_search, rowid, text)
                VALUES ('delete', old.id, old.text);
            INSERT INTO message_search (rowid, text) VALUES (new.id, new.text);
        END;",
    )?;
    // The oldest first, since the newest are read from the end.
    // Only the chats are sorted: sorting their turns would copy the whole
    // history to the disk first.
    let chats = step
        .prepare("SELECT id FROM chats ORDER BY updated_at, id")?
        .query_map([], |row| row.get(0))?
        .collect::<rusqlite::Result<Vec<String>>>()?;
    let mut turns =
        step.prepare("SELECT position, data FROM turns WHERE chat_id = ?1 ORDER BY position")?;
    for chat_id in chats {
        let mut rows = turns.query([&chat_id])?;
        while let Some(row) = rows.next()? {
            index_turn(step, &chat_id, row.get(0)?, row.get_ref(1)?.as_str()?, true)?;
        }
    }
    Ok(())
}

/// Indexes the replies rcode was closed in the middle of. They stay `running`
/// until their chat is opened.
pub(super) fn index_cut_off(db: &mut Connection) -> rusqlite::Result<()> {
    let step = db.transaction()?;
    {
        let mut turns = step.prepare(
            "SELECT turns.chat_id, turns.position, turns.data FROM chats
            JOIN turns ON turns.chat_id = chats.id
            WHERE chats.status = 'running' AND turns.position =
                (SELECT MAX(position) FROM turns WHERE chat_id = chats.id)",
        )?;
        let mut rows = turns.query([])?;
        while let Some(row) = rows.next()? {
            let (chat_id, position): (String, i64) = (row.get(0)?, row.get(1)?);
            index_turn(&step, &chat_id, position, row.get_ref(2)?.as_str()?, true)?;
        }
    }
    step.commit()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Turn {
    id: String,
    #[serde(default)]
    started_at: f64,
    status: String,
    prompt: Option<Prompt>,
    #[serde(default)]
    parts: Vec<Part>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Prompt {
    #[serde(default)]
    text: String,
    /// The watch or the agent that sent it, when the person didn't.
    watch: Option<IgnoredAny>,
    sent_by: Option<IgnoredAny>,
}

#[derive(Deserialize)]
struct Part {
    r#type: String,
    text: Option<String>,
}

impl Turn {
    /// What the person wrote. What watches and agents sent isn't theirs.
    fn asked(&self) -> Option<&str> {
        let prompt = self.prompt.as_ref()?;
        let is_theirs = prompt.watch.is_none() && prompt.sent_by.is_none();
        Some(prompt.text.trim()).filter(|text| is_theirs && !text.is_empty())
    }

    /// What the agent answered, once it's done: the same parts as `isWriting`
    /// in `written.ts`. One that `is_over` was cut off if it says it's running.
    fn answered(&self, is_over: bool) -> Option<String> {
        if self.status == "running" && !is_over {
            return None;
        }
        let text = self
            .parts
            .iter()
            .filter(|part| matches!(part.r#type.as_str(), "text" | "planDocument" | "html"))
            .filter_map(|part| part.text.as_deref().map(str::trim))
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        Some(text).filter(|text| !text.is_empty())
    }
}

/// Keeps what a message says as it is now. One that can't be read has nothing
/// to find, and never holds back saving it. With `is_over`, no agent can still
/// be writing its reply.
pub(super) fn index_turn(
    step: &Transaction,
    chat_id: &str,
    position: i64,
    data: &str,
    is_over: bool,
) -> rusqlite::Result<()> {
    let turn = serde_json::from_str::<Turn>(data).ok();
    let asked = turn.as_ref().and_then(Turn::asked).map(str::to_owned);
    let answered = turn.as_ref().and_then(|turn| turn.answered(is_over));
    for (source, text) in [("user", asked), ("agent", answered)] {
        let (Some(turn), Some(text)) = (&turn, text) else {
            step.prepare_cached(
                "DELETE FROM messages WHERE chat_id = ?1 AND position = ?2 AND source = ?3",
            )?
            .execute(params![chat_id, position, source])?;
            continue;
        };
        // A reply is saved every second while it's written, and its message
        // is the same each time.
        step.prepare_cached(
            "INSERT INTO messages (chat_id, position, source, turn_id, sent_at, text)
            VALUES (?1, ?2, ?3, ?4, ?5, ?6)
            ON CONFLICT (chat_id, position, source) DO UPDATE SET
                turn_id = excluded.turn_id, sent_at = excluded.sent_at, text = excluded.text
            WHERE text <> excluded.text OR turn_id <> excluded.turn_id",
        )?
        .execute(params![
            chat_id,
            position,
            source,
            turn.id,
            turn.started_at as i64,
            text
        ])?;
    }
    Ok(())
}

/// Forgets the messages a chat doesn't have anymore.
pub(super) fn drop_from(
    step: &Transaction,
    chat_id: &str,
    turn_count: i64,
) -> rusqlite::Result<()> {
    step.execute(
        "DELETE FROM messages WHERE chat_id = ?1 AND position >= ?2",
        params![chat_id, turn_count],
    )
    .map(drop)
}

/// The words of a search. Double quotes around some keep them together, and one
/// that isn't closed yet doesn't count. One inside a word is part of it.
fn words(query: &str) -> Vec<String> {
    let query: String = query.chars().take(MAX_QUERY).collect();
    let is_quote = |c: char| matches!(c, '"' | '“' | '”');
    let mut words: Vec<String> = Vec::new();
    let mut rest = query.trim_start();
    while !rest.is_empty() {
        let quoted = rest
            .strip_prefix(is_quote)
            .and_then(|inside| inside.split_once(is_quote))
            .filter(|(_, after)| after.is_empty() || after.starts_with(char::is_whitespace));
        let (word, after) = quoted.unwrap_or_else(|| {
            let (word, after) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
            (word.trim_matches(is_quote), after)
        });
        let word = word.trim();
        if !word.is_empty() && !words.iter().any(|other| other == word) {
            words.push(word.to_owned());
        }
        rest = after.trim_start();
    }
    words
}

pub(super) fn search(
    db: &Connection,
    query: &str,
    chat_ids: Option<&[String]>,
    limit: usize,
) -> rusqlite::Result<Vec<MessageMatch>> {
    let words = words(query);
    let (long, short): (Vec<_>, Vec<_>) = words
        .iter()
        .partition(|word| word.chars().count() >= MIN_WORD);
    if long.is_empty() {
        return Ok(Vec::new());
    }
    let phrases = long
        .iter()
        .map(|word| format!("\"{}\"", word.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(" ");
    let mut values = vec![phrases, OPEN.into(), CLOSE.into()];
    // Too short for the index, so they only narrow what it found.
    let mut narrowing = String::new();
    for word in short {
        let escaped = word
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_");
        values.push(format!("%{escaped}%"));
        narrowing += &format!(" AND messages.text LIKE ?{} ESCAPE '\\'", values.len());
    }
    // Before the limit on what is read, so other chats don't use it up.
    if let Some(ids) = chat_ids {
        values.push(json!(ids).to_string());
        narrowing += &format!(
            " AND messages.chat_id IN (SELECT value FROM json_each(?{}))",
            values.len()
        );
    }
    // Tasks and side chats show inside their chat, so no list has them.
    let sql = format!(
        "SELECT messages.chat_id, messages.turn_id, messages.source, messages.sent_at,
            highlight(message_search, 0, ?2, ?3), messages.position
        FROM message_search
        JOIN messages ON messages.id = message_search.rowid
        JOIN chats ON chats.id = messages.chat_id
        WHERE message_search MATCH ?1 AND chats.delegation IS NULL AND chats.side_of IS NULL
            {narrowing}
        ORDER BY message_search.rowid DESC LIMIT {READ_LIMIT}"
    );
    let mut query = db.prepare_cached(&sql)?;
    let mut rows = query.query(params_from_iter(values))?;
    let mut best: HashMap<String, (u32, MessageMatch)> = HashMap::new();
    while let Some(row) = rows.next()? {
        let marked = Marked::read(row.get_ref(4)?.as_str()?);
        let Some((score, start)) = marked.best(long.len()) else {
            continue;
        };
        let chat_id: String = row.get(0)?;
        let sent_at: i64 = row.get(3)?;
        let hits = match best.get_mut(&chat_id) {
            Some((top, found)) if (*top, found.sent_at) >= (score, sent_at) => {
                found.hits += 1;
                continue;
            }
            Some((_, found)) => found.hits + 1,
            None => 1,
        };
        let found = read_match(row, sent_at, marked.snippet(start), hits)?;
        best.insert(chat_id, (score, found));
    }
    let mut matches: Vec<_> = best.into_values().collect();
    matches.sort_by(|(a, one), (b, other)| {
        (b, other.sent_at, &other.chat_id).cmp(&(a, one.sent_at, &one.chat_id))
    });
    matches.truncate(limit);
    Ok(matches.into_iter().map(|(_, found)| found).collect())
}

fn read_match(
    row: &Row,
    sent_at: i64,
    snippet: Vec<Segment>,
    hits: usize,
) -> rusqlite::Result<MessageMatch> {
    Ok(MessageMatch {
        chat_id: row.get(0)?,
        turn_id: row.get(1)?,
        position: row.get(5)?,
        source: row.get(2)?,
        sent_at,
        snippet,
        hits,
    })
}

/// A message with the places SQLite found the words in, so what matched is
/// told by the index itself and never worked out a second way.
struct Marked {
    text: Vec<char>,
    marks: Vec<(usize, usize)>,
}

impl Marked {
    fn read(highlighted: &str) -> Self {
        let mut text = Vec::with_capacity(highlighted.len());
        let mut marks = Vec::new();
        let mut start = None;
        for c in highlighted.chars() {
            match c {
                OPEN => start = Some(text.len()),
                CLOSE => marks.extend(start.take().map(|start| (start, text.len()))),
                _ => text.push(c),
            }
        }
        Self { text, marks }
    }

    /// How well one place matches: a whole word, the start of one or a part.
    fn weigh(&self, (start, end): (usize, usize)) -> u32 {
        let is_letter = |at: Option<usize>| {
            at.and_then(|at| self.text.get(at))
                .is_some_and(|c| c.is_alphanumeric())
        };
        // Punctuation at the edge of the match ends the word by itself.
        let starts = !is_letter(Some(start)) || !is_letter(start.checked_sub(1));
        let ends = !is_letter(end.checked_sub(1)) || !is_letter(Some(end));
        match (starts, ends) {
            (true, true) => 100,
            (true, false) => 80,
            _ if end - start >= MIN_INSIDE => 30,
            _ => 0,
        }
    }

    /// The place where most of the words are together, and how well they match.
    fn best(&self, words: usize) -> Option<(u32, usize)> {
        let marks = &self.marks[..self.marks.len().min(MAX_MARKS)];
        let mut best: Option<(u32, usize)> = None;
        for (index, &(start, _)) in marks.iter().enumerate() {
            let mut found: HashMap<String, u32> = HashMap::new();
            for &mark in marks[index..]
                .iter()
                .take_while(|(at, _)| *at < start + SNIPPET - LEAD)
            {
                let word = self.text[mark.0..mark.1].iter().collect::<String>();
                let weight = found.entry(word.to_lowercase()).or_default();
                *weight = (*weight).max(self.weigh(mark));
            }
            let score = (found.values().sum::<u32>() / words.max(1) as u32).min(100);
            if score > 0 && best.is_none_or(|(top, _)| score > top) {
                best = Some((score, start));
            }
        }
        best
    }

    /// One line around a place, without the marks Markdown is written with.
    fn snippet(&self, start: usize) -> Vec<Segment> {
        let mut from = start.saturating_sub(LEAD);
        if from > 0 {
            // Up to the next word, so it doesn't start in the middle of one.
            from = (from..start)
                .find(|at| self.text[*at].is_whitespace())
                .map_or(start, |at| at + 1);
        }
        let to = (from + SNIPPET).min(self.text.len());
        let mut segments: Vec<Segment> = Vec::new();
        let mut push = |c: char, is_match: bool| match segments.last_mut() {
            Some(last) if last.is_match == is_match => last.text.push(c),
            _ => segments.push(Segment {
                text: c.into(),
                is_match,
            }),
        };
        if from > 0 {
            push('…', false);
        }
        let mut was_space = true;
        for at in from..to {
            let c = self.text[at];
            let is_match = self.marks.iter().any(|(a, b)| (*a..*b).contains(&at));
            let is_star = c == '*'
                && (self.text.get(at + 1) == Some(&'*')
                    || at.checked_sub(1).map(|at| self.text[at]) == Some('*'));
            if !is_match && (c == '`' || is_star) {
                continue;
            }
            if !c.is_whitespace() {
                push(c, is_match);
            } else if !was_space {
                push(' ', is_match);
            }
            was_space = c.is_whitespace();
        }
        if to < self.text.len() {
            push('…', false);
        }
        segments
    }
}

fn preview(db: &Connection, chat_id: &str, turn_id: Option<&str>) -> rusqlite::Result<ChatPreview> {
    let position: Option<i64> = db
        .query_row(
            "SELECT position FROM messages WHERE chat_id = ?1 AND (?2 IS NULL OR turn_id = ?2)
            ORDER BY position DESC LIMIT 1",
            params![chat_id, turn_id],
            |row| row.get(0),
        )
        .optional()?;
    let read = |source: &str| {
        db.query_row(
            "SELECT substr(text, 1, ?4) FROM messages
            WHERE chat_id = ?1 AND position = ?2 AND source = ?3",
            params![chat_id, position, source, PREVIEW as i64],
            |row| row.get(0),
        )
        .optional()
    };
    Ok(ChatPreview {
        prompt: read("user")?,
        reply: read("agent")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        super::super::migrate(&mut db).unwrap();
        db
    }

    fn add_chat(db: &Connection, id: &str) {
        db.execute(
            "INSERT INTO chats (id, title, updated_at, data) VALUES (?1, ?1, 0, '{}')",
            [id],
        )
        .unwrap();
    }

    fn turn(id: &str, at: i64, asked: &str, answered: &str) -> serde_json::Value {
        json!({
            "id": id, "startedAt": at, "status": "completed",
            "prompt": { "id": id, "text": asked },
            "parts": [
                { "type": "thinking", "text": "pondering" },
                { "type": "tool", "tool": { "output": "tooling" } },
                { "type": "text", "text": answered },
            ],
        })
    }

    fn save(db: &mut Connection, chat: &str, position: i64, turn: &serde_json::Value) {
        let step = db.transaction().unwrap();
        index_turn(&step, chat, position, &turn.to_string(), false).unwrap();
        step.commit().unwrap();
    }

    fn said(chats: &[(&str, &str)]) -> Connection {
        let mut db = memory();
        for (at, (chat, text)) in chats.iter().enumerate() {
            add_chat(&db, chat);
            save(&mut db, chat, 0, &turn(chat, at as i64, text, ""));
        }
        db
    }

    fn found(db: &Connection, query: &str) -> Vec<String> {
        let matches = search(db, query, None, 20).unwrap();
        matches.into_iter().map(|found| found.chat_id).collect()
    }

    fn line(found: &MessageMatch) -> String {
        let mark = |segment: &Segment| match segment.is_match {
            true => format!("[{}]", segment.text),
            false => segment.text.clone(),
        };
        found.snippet.iter().map(mark).collect()
    }

    #[test]
    fn finds_what_was_asked_and_answered_but_not_the_work_in_between() {
        let mut db = memory();
        add_chat(&db, "a");
        save(
            &mut db,
            "a",
            0,
            &turn("t1", 5, "Fix the sidebar", "The gutter was off"),
        );

        let asked = &search(&db, "sidebar", None, 20).unwrap()[0];
        assert_eq!(
            (asked.source.as_str(), asked.turn_id.as_str()),
            ("user", "t1")
        );
        assert_eq!((asked.sent_at, asked.hits), (5, 1));
        assert_eq!(line(asked), "Fix the [sidebar]");
        assert_eq!(search(&db, "gutter", None, 20).unwrap()[0].source, "agent");
        assert!(found(&db, "pondering").is_empty());
        assert!(found(&db, "tooling").is_empty());
    }

    #[test]
    fn ignores_case_and_accents() {
        let db = said(&[("a", "Revisar la Habitación")]);
        assert_eq!(found(&db, "habitacion"), ["a"]);
        assert_eq!(found(&db, "HABITACIÓN"), ["a"]);
        assert_eq!(
            line(&search(&db, "habitacion", None, 1).unwrap()[0]),
            "Revisar la [Habitación]"
        );
    }

    #[test]
    fn needs_every_word_and_puts_the_best_match_first() {
        let db = said(&[
            ("whole", "deploy the page"),
            ("start", "deployment of the page"),
            ("inside", "redeployed the page"),
            ("other", "deploy the app"),
        ]);
        assert_eq!(found(&db, "deploy page"), ["whole", "start", "inside"]);
        // The latest goes first among equals.
        assert_eq!(found(&db, "deploy"), ["other", "whole", "start", "inside"]);
    }

    #[test]
    fn leaves_out_short_parts_of_words_and_narrows_by_short_words() {
        let db = said(&[
            ("a", "pick a model"),
            ("b", "pick a UI model"),
            ("c", "50% off"),
        ]);
        assert!(found(&db, "del").is_empty());
        assert_eq!(found(&db, "ui model"), ["b"]);
        assert!(found(&db, "% model").is_empty());
        assert!(found(&db, "ui").is_empty());
        assert!(found(&db, "  ").is_empty());
    }

    #[test]
    fn keeps_quoted_words_together() {
        let db = said(&[("a", "the page to deploy"), ("b", "deploy the page")]);
        assert_eq!(found(&db, "\"deploy the page\""), ["b"]);
        assert_eq!(found(&db, "\"deploy the\" page"), ["b"]);
        assert_eq!(found(&db, "page “the page”").len(), 2);
        // One that isn't closed yet finds what it has so far.
        assert_eq!(found(&db, "\"deploy pa").len(), 2);
        let code = said(&[("a", "set name=\"x\" here"), ("b", "set name=x here")]);
        assert_eq!(found(&code, "name=\"x"), ["a"]);
        // Whatever the index reads as its own syntax is only text.
        for query in ["\"", "dep\"loy", "text: OR NOT (", "page* AND", "\"\"\""] {
            search(&db, query, None, 20).unwrap();
        }
    }

    #[test]
    fn follows_a_message_that_changes_and_goes() {
        let mut db = memory();
        add_chat(&db, "a");
        let mut writing = turn("t1", 0, "first words", "half an answer");
        writing["status"] = "running".into();
        save(&mut db, "a", 0, &writing);
        assert_eq!(found(&db, "first"), ["a"]);
        assert!(found(&db, "half").is_empty());

        save(
            &mut db,
            "a",
            0,
            &turn("t2", 0, "other words", "whole answer"),
        );
        assert!(found(&db, "first").is_empty());
        assert_eq!(found(&db, "other"), ["a"]);
        assert_eq!(found(&db, "whole"), ["a"]);

        let step = db.transaction().unwrap();
        drop_from(&step, "a", 0).unwrap();
        step.commit().unwrap();
        assert!(found(&db, "other").is_empty());

        save(&mut db, "a", 0, &turn("t3", 0, "secret words", ""));
        super::super::erase_chat(&mut db, "a").unwrap();
        assert!(found(&db, "secret").is_empty());
        db.execute_batch("INSERT INTO message_search (message_search) VALUES ('integrity-check')")
            .unwrap();
    }

    #[test]
    fn leaves_out_what_the_person_did_not_write_and_chats_no_list_has() {
        let mut db = said(&[("task", "hello"), ("side", "hello"), ("archived", "hello")]);
        db.execute_batch(
            "UPDATE chats SET delegation = '{}' WHERE id = 'task';
            UPDATE chats SET side_of = '{}' WHERE id = 'side';
            UPDATE chats SET archived_at = 1 WHERE id = 'archived';",
        )
        .unwrap();
        add_chat(&db, "watched");
        for (position, sender) in ["watch", "sentBy"].into_iter().enumerate() {
            let mut sent = turn("t", 0, "hello", "");
            sent["prompt"][sender] = json!({ "kind": "x" });
            save(&mut db, "watched", position as i64, &sent);
        }
        assert_eq!(found(&db, "hello"), ["archived"]);
    }

    #[test]
    fn shows_one_line_around_the_match() {
        let long = format!(
            "{} **Fix** the\n\n`side` bar {}",
            "word ".repeat(40),
            "more ".repeat(60)
        );
        let db = said(&[("a", &long)]);
        let snippet = line(&search(&db, "side", None, 1).unwrap()[0]);
        assert!(snippet.starts_with("…word word"), "{snippet}");
        assert!(snippet.contains("Fix the [side] bar more"), "{snippet}");
        assert!(snippet.ends_with('…'), "{snippet}");
        assert!(snippet.chars().count() <= SNIPPET + 4);
    }

    #[test]
    fn looks_only_in_the_chats_it_is_given_and_says_where() {
        let mut db = said(&[("a", "hello"), ("b", "hello")]);
        save(&mut db, "a", 3, &turn("t4", 9, "", "hello again"));
        let ids = ["a".to_owned(), "gone".to_owned()];
        let matches = search(&db, "again", Some(&ids), 20).unwrap();
        assert_eq!(
            (matches[0].position, matches[0].source.as_str()),
            (3, "agent")
        );
        let matches = search(&db, "hello", Some(&ids), 20).unwrap();
        assert_eq!((matches.len(), matches[0].chat_id.as_str()), (1, "a"));
        assert!(search(&db, "hello", Some(&[]), 20).unwrap().is_empty());
    }

    #[test]
    fn counts_every_message_of_a_chat_once() {
        let mut db = memory();
        add_chat(&db, "a");
        for position in 0..3 {
            save(
                &mut db,
                "a",
                position,
                &turn("t", position, "hello", "hello back"),
            );
        }
        let matches = search(&db, "hello", None, 20).unwrap();
        assert_eq!((matches.len(), matches[0].hits), (1, 6));
    }

    #[test]
    fn fills_the_index_with_what_was_saved_before_it() {
        let mut db = memory();
        add_chat(&db, "a");
        let data = turn("t1", 5, "Fix the sidebar", "Done").to_string();
        db.execute(
            "INSERT INTO turns VALUES ('a', 0, ?1), ('a', 1, 'broken')",
            [data],
        )
        .unwrap();
        db.execute_batch(
            "DROP TABLE message_search; DROP TABLE messages;
            ALTER TABLE chats DROP COLUMN issues; ALTER TABLE chats DROP COLUMN group_id;
            DROP TABLE chat_groups; PRAGMA user_version = 13;",
        )
        .unwrap();
        super::super::migrate(&mut db).unwrap();
        assert_eq!(found(&db, "sidebar"), ["a"]);
    }

    #[test]
    fn finds_a_reply_that_was_cut_off_before_its_chat_is_opened() {
        let mut db = memory();
        add_chat(&db, "a");
        let mut cut = turn("t1", 0, "asked", "half an answer");
        cut["status"] = "running".into();
        save(&mut db, "a", 0, &cut);
        db.execute("INSERT INTO turns VALUES ('a', 0, ?1)", [cut.to_string()])
            .unwrap();
        db.execute("UPDATE chats SET status = 'running'", [])
            .unwrap();
        assert!(found(&db, "half").is_empty());
        index_cut_off(&mut db).unwrap();
        assert_eq!(found(&db, "half"), ["a"]);
    }

    #[test]
    fn previews_a_message_and_its_answer() {
        let mut db = memory();
        add_chat(&db, "a");
        save(&mut db, "a", 0, &turn("t1", 0, "one", "first"));
        save(
            &mut db,
            "a",
            1,
            &turn("t2", 1, "two", &"é".repeat(PREVIEW + 5)),
        );
        let first = preview(&db, "a", Some("t1")).unwrap();
        assert_eq!(first.prompt.as_deref(), Some("one"));
        assert_eq!(first.reply.as_deref(), Some("first"));
        let last = preview(&db, "a", None).unwrap();
        assert_eq!(last.prompt.as_deref(), Some("two"));
        assert_eq!(last.reply.unwrap().chars().count(), PREVIEW);
        assert_eq!(preview(&db, "b", None).unwrap(), ChatPreview::default());
    }

    /// `cargo test --release live_searches -- --ignored --nocapture`
    #[test]
    #[ignore = "measures how long a big history takes"]
    fn live_searches_a_big_history() {
        use std::time::Instant;
        let mut db = memory();
        let step = db.transaction().unwrap();
        let text = "The composer keeps its draft while the agent works on the page. ".repeat(30);
        for chat in 0..500 {
            step.execute(
                "INSERT INTO chats (id, title, updated_at, data) VALUES (?1, '', ?1, '{}')",
                [chat],
            )
            .unwrap();
            for position in 0..40 {
                let mut data = turn(
                    "t",
                    position,
                    "Fix the composer",
                    &format!("{text} n{chat}x{position}"),
                );
                data["parts"][1]["tool"]["output"] = "output ".repeat(2000).into();
                step.execute(
                    "INSERT INTO turns VALUES (?1, ?2, ?3)",
                    params![chat.to_string(), position, data.to_string()],
                )
                .unwrap();
            }
        }
        step.execute_batch("DROP TABLE message_search; DROP TABLE messages;")
            .unwrap();
        let started = Instant::now();
        create(&step).unwrap();
        eprintln!("20,000 messages indexed in {:?}", started.elapsed());
        step.commit().unwrap();
        for query in ["composer", "agent page", "n250x20", "missing"] {
            let started = Instant::now();
            let count = search(&db, query, None, 50).unwrap().len();
            eprintln!("{query}: {count} chats in {:?}", started.elapsed());
        }
    }
}
