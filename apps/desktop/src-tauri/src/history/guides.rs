//! Keeps the review guides agents wrote for pull requests (FR-PR-5), one per
//! pull request, so they come back after a restart. The page owns their shape
//! and sends them as JSON. Only the latest ones are kept.
use super::{HistoryState, with};
use crate::app::{AppHandle, State};
use rusqlite::{Connection, OptionalExtension, params};

/// The most guides kept. Saving one more forgets the one saved longest ago.
const MOST_GUIDES: i64 = 100;
/// A guide holds a few excerpts per stop, never a whole diff.
const MOST_BYTES: usize = 2 * 1024 * 1024;

pub(super) const CREATE: &str = "CREATE TABLE IF NOT EXISTS pull_request_guides (
    url TEXT PRIMARY KEY, saved_at INTEGER NOT NULL, data TEXT NOT NULL
);";

/// The guide of a pull request, by its link in lower case.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn load_pull_request_guide(
    app: AppHandle,
    state: State<'_, HistoryState>,
    url: String,
) -> Result<Option<String>, String> {
    with(&app, &state, |db| read_guide(db, &url))
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_pull_request_guide(
    app: AppHandle,
    state: State<'_, HistoryState>,
    url: String,
    data: String,
) -> Result<(), String> {
    check(&url, &data)?;
    with(&app, &state, |db| write_guide(db, &url, &data, now()))
}

fn check(url: &str, data: &str) -> Result<(), String> {
    if url.is_empty() || url.len() > 2000 {
        return Err("That isn't a pull request's link.".into());
    }
    if data.len() > MOST_BYTES {
        return Err("The guide is too long to keep.".into());
    }
    Ok(())
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}

fn read_guide(db: &Connection, url: &str) -> rusqlite::Result<Option<String>> {
    db.query_row(
        "SELECT data FROM pull_request_guides WHERE url = ?1",
        [url],
        |row| row.get(0),
    )
    .optional()
}

fn write_guide(db: &mut Connection, url: &str, data: &str, at: i64) -> rusqlite::Result<()> {
    let step = db.transaction()?;
    step.execute(
        "INSERT INTO pull_request_guides (url, saved_at, data) VALUES (?1, ?2, ?3)
        ON CONFLICT (url) DO UPDATE SET saved_at = excluded.saved_at, data = excluded.data",
        params![url, at, data],
    )?;
    step.execute(
        "DELETE FROM pull_request_guides WHERE url NOT IN (
            SELECT url FROM pull_request_guides ORDER BY saved_at DESC, rowid DESC LIMIT ?1
        )",
        [MOST_GUIDES],
    )?;
    step.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::migrate;

    fn memory() -> Connection {
        let mut db = Connection::open_in_memory().unwrap();
        migrate(&mut db).unwrap();
        db
    }

    #[test]
    fn a_saved_guide_replaces_the_one_before() {
        let mut db = memory();
        assert_eq!(read_guide(&db, "a").unwrap(), None);
        write_guide(&mut db, "a", "one", 1).unwrap();
        write_guide(&mut db, "a", "two", 2).unwrap();
        assert_eq!(read_guide(&db, "a").unwrap().as_deref(), Some("two"));
    }

    #[test]
    fn only_the_latest_guides_are_kept() {
        let mut db = memory();
        for at in 0..=MOST_GUIDES {
            write_guide(&mut db, &format!("pr {at}"), "{}", at).unwrap();
        }
        assert_eq!(read_guide(&db, "pr 0").unwrap(), None);
        assert!(read_guide(&db, "pr 1").unwrap().is_some());
        let count: i64 = db
            .query_row("SELECT COUNT(*) FROM pull_request_guides", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, MOST_GUIDES);
    }

    #[test]
    fn a_guide_too_long_is_refused() {
        assert!(check("a", &"x".repeat(MOST_BYTES + 1)).is_err());
        assert!(check("", "{}").is_err());
        assert!(check("a", "{}").is_ok());
    }
}
