// Adapted from T3 Code's DatabaseStorage reclaimPass (MIT), see THIRD_PARTY_NOTICES.
//! Gives the disk back the pages deleted chats and steps left free, a few at a
//! time, so the history shrinks without a Compact. It only works on a history
//! with incremental auto_vacuum: new ones have it, and a Compact turns it on
//! for older ones.
use super::HistoryState;
use crate::app::AppHandle;
use rusqlite::Connection;
use std::{
    fs, thread,
    time::{Duration, Instant},
};

const EVERY: Duration = Duration::from_secs(60);
/// Without a backlog, new writes soon reuse free pages, so only a few go each
/// minute.
const PAGES_PER_PASS: u64 = 1024;
/// Free space from which it keeps going until it's all back.
const BACKLOG_BYTES: u64 = 1 << 30;
/// Holds the free list of a backlog, which SQLite's own 2 MB cache can't, so
/// each batch doesn't read it again.
const BACKLOG_CACHE_KIB: i64 = 16 * 1024;
/// Freeing a page can take 0.02 ms or over 1 ms, so batches grow only while
/// they hold the lock briefly.
const MIN_BATCH: u64 = 4;
const MAX_BATCH: u64 = 64;
const BATCH_TARGET: Duration = Duration::from_millis(4);
/// Bounds a pass on a slow disk. A backlog has no bound: it has to drain.
const PASS_BUDGET: Duration = Duration::from_secs(1);
/// Resting three times as long as a batch held the lock leaves it free 75% of
/// the time.
const REST_FACTOR: u32 = 3;
const MIN_REST: Duration = Duration::from_millis(2);
/// While a reader holds a snapshot the journal only grows, so it waits.
const WAL_LIMIT: u64 = 128 << 20;

/// Looks every minute, for as long as rcode runs.
pub fn set_up(app: &AppHandle) {
    let app = app.clone();
    let _ = thread::Builder::new()
        .name("history-reclaim".into())
        .spawn(move || {
            loop {
                thread::sleep(EVERY);
                let _ = reclaim(&app.state::<HistoryState>(), thread::sleep);
            }
        });
}

/// Runs `work` only when the history is open already: nothing opens it for
/// this alone.
fn with_open<T>(
    state: &HistoryState,
    work: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
) -> Option<rusqlite::Result<T>> {
    let mut slot = state
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    slot.as_mut().map(work)
}

/// How the history is laid out, which only a VACUUM changes.
struct Layout {
    is_incremental: bool,
    page_size: u64,
    free_pages: u64,
    cache_size: i64,
    wal: Option<String>,
}

fn layout(db: &Connection) -> rusqlite::Result<Layout> {
    let number = |pragma: &str| db.query_row(pragma, [], |row| row.get::<_, i64>(0));
    Ok(Layout {
        is_incremental: number("PRAGMA auto_vacuum")? == 2,
        page_size: u64::try_from(number("PRAGMA page_size")?).unwrap_or(0),
        free_pages: u64::try_from(number("PRAGMA freelist_count")?).unwrap_or(0),
        cache_size: number("PRAGMA cache_size")?,
        wal: db
            .path()
            .filter(|path| !path.is_empty())
            .map(|path| format!("{path}-wal")),
    })
}

/// Gives back free pages in small batches, resting with `rest` between them.
/// Returns how many went.
pub(super) fn reclaim(state: &HistoryState, rest: impl Fn(Duration)) -> rusqlite::Result<u64> {
    let Some(read) = with_open(state, |db| layout(db)) else {
        return Ok(0);
    };
    let layout = read?;
    if !layout.is_incremental || layout.free_pages == 0 {
        return Ok(0);
    }
    let is_backlog = layout.free_pages * layout.page_size >= BACKLOG_BYTES;
    if is_backlog && layout.cache_size > -BACKLOG_CACHE_KIB {
        with_open(state, |db| {
            db.pragma_update(None, "cache_size", -BACKLOG_CACHE_KIB)
        });
    }
    let limit = if is_backlog {
        layout.free_pages
    } else {
        layout.free_pages.min(PAGES_PER_PASS)
    };
    let started = Instant::now();
    let mut wal_checked: Option<Instant> = None;
    let mut reclaimed = 0;
    let mut batch = MIN_BATCH;
    let mut held = Duration::ZERO;
    let result = (|| {
        while reclaimed < limit {
            if reclaimed > 0 {
                rest((held * REST_FACTOR).max(MIN_REST));
            }
            if !is_backlog && started.elapsed() >= PASS_BUDGET {
                break;
            }
            let pages = batch.min(limit - reclaimed);
            let Some(freed) = with_open(state, |db| {
                let at = Instant::now();
                let freed = free_pages(db, pages);
                held = at.elapsed();
                freed
            }) else {
                break;
            };
            let freed = freed?;
            reclaimed += freed;
            // A write between batches can reuse free pages.
            if freed < pages {
                break;
            }
            if !is_backlog && held < BATCH_TARGET / 2 {
                batch = (batch * 2).min(MAX_BATCH);
            } else if held > BATCH_TARGET {
                batch = (batch / 2).max(MIN_BATCH);
            }
            if wal_checked.is_none_or(|at| at.elapsed() >= Duration::from_secs(1)) {
                wal_checked = Some(Instant::now());
                let wal = layout.wal.as_deref().and_then(|wal| fs::metadata(wal).ok());
                if wal.is_some_and(|wal| wal.len() > WAL_LIMIT) {
                    break;
                }
            }
        }
        Ok(reclaimed)
    })();
    if is_backlog && layout.cache_size > -BACKLOG_CACHE_KIB {
        with_open(state, |db| {
            db.pragma_update(None, "cache_size", layout.cache_size)
        });
    }
    result
}

/// Frees up to `pages` pages at the end of the file. The pragma frees one page
/// for each row it steps, so every row is read: run as a statement, it would
/// free only one.
pub(super) fn free_pages(db: &Connection, pages: u64) -> rusqlite::Result<u64> {
    let count =
        |db: &Connection| db.query_row("PRAGMA freelist_count", [], |row| row.get::<_, i64>(0));
    let before = count(db)?;
    let mut statement = db.prepare(&format!("PRAGMA incremental_vacuum({pages})"))?;
    let mut rows = statement.query([])?;
    while rows.next()?.is_some() {}
    drop(rows);
    let after = count(db)?;
    Ok(u64::try_from(before - after).unwrap_or(0))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn file_size(db: &Connection) -> u64 {
        fs::metadata(db.path().unwrap()).unwrap().len()
    }

    /// Fills a history in a temporary folder, then deletes most of it.
    fn freed(db: &Connection) {
        db.execute_batch(
            "INSERT OR IGNORE INTO chats (id, title, updated_at, data) VALUES ('a', 'A', 1, '{}');",
        )
        .unwrap();
        let big = "x".repeat(64 * 1024);
        for position in 0..64 {
            db.execute(
                "INSERT INTO turns (chat_id, position, data) VALUES ('a', ?1, ?2)",
                rusqlite::params![position, big],
            )
            .unwrap();
        }
        db.execute("DELETE FROM turns", []).unwrap();
        db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .unwrap();
    }

    fn state_of(db: Connection) -> HistoryState {
        HistoryState(Mutex::new(Some(db)))
    }

    fn free(state: &HistoryState) -> u64 {
        with_open(state, |db| layout(db))
            .unwrap()
            .unwrap()
            .free_pages
    }

    #[test]
    fn a_new_history_gives_back_many_pages_a_batch() {
        let folder = tempfile::tempdir().unwrap();
        let db = super::super::open(&folder.path().join("rcode.db")).unwrap();
        freed(&db);
        let before = free_pages_now(&db);
        assert!(before > 100);

        assert!(free_pages(&db, 16).unwrap() == 16);

        let state = state_of(db);
        let reclaimed = reclaim(&state, |_| ()).unwrap();
        assert_eq!(reclaimed + 16, before);
        assert_eq!(free(&state), 0);
        let db = state.0.into_inner().unwrap().unwrap();
        db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()))
            .unwrap();
        assert!(file_size(&db) < 1 << 20);
    }

    fn free_pages_now(db: &Connection) -> u64 {
        layout(db).unwrap().free_pages
    }

    #[test]
    fn an_older_history_waits_for_a_compact() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("rcode.db");
        // As rcode made them before: a table first, so auto_vacuum stays off.
        Connection::open(&path)
            .unwrap()
            .execute_batch("CREATE TABLE early (id INTEGER);")
            .unwrap();
        let db = super::super::open(&path).unwrap();
        freed(&db);
        let before = free_pages_now(&db);
        let state = state_of(db);

        assert_eq!(reclaim(&state, |_| ()).unwrap(), 0);
        assert_eq!(free(&state), before);

        with_open(&state, super::super::compact_db)
            .unwrap()
            .unwrap();
        let db = state.0.into_inner().unwrap().unwrap();
        assert!(layout(&db).unwrap().is_incremental);
        let compacted = file_size(&db);
        freed(&db);
        assert!(file_size(&db) > compacted);
        let after = free_pages_now(&db);
        let state = state_of(db);
        assert_eq!(reclaim(&state, |_| ()).unwrap(), after.min(PAGES_PER_PASS));
        assert_eq!(free(&state), after - after.min(PAGES_PER_PASS));
    }

    #[test]
    fn nothing_opens_the_history_for_it() {
        let state = HistoryState::default();

        assert_eq!(reclaim(&state, |_| ()).unwrap(), 0);
        assert!(state.0.lock().unwrap().is_none());
    }

    #[test]
    fn a_pass_without_backlog_stops_at_its_page_limit() {
        let folder = tempfile::tempdir().unwrap();
        let db = super::super::open(&folder.path().join("rcode.db")).unwrap();
        db.execute_batch(
            "INSERT INTO chats (id, title, updated_at, data) VALUES ('a', 'A', 1, '{}');",
        )
        .unwrap();
        let big = "x".repeat(1 << 20);
        for position in 0..8 {
            db.execute(
                "INSERT INTO turns (chat_id, position, data) VALUES ('a', ?1, ?2)",
                rusqlite::params![position, big],
            )
            .unwrap();
        }
        db.execute("DELETE FROM turns", []).unwrap();
        let before = free_pages_now(&db);
        assert!(before > PAGES_PER_PASS);
        let state = state_of(db);
        let rests = Mutex::new(0);

        let reclaimed = reclaim(&state, |_| *rests.lock().unwrap() += 1).unwrap();

        assert_eq!(reclaimed, PAGES_PER_PASS);
        // It grew its batches instead of resting after every few pages.
        assert!(*rests.lock().unwrap() < (PAGES_PER_PASS / MIN_BATCH) as usize);
    }
}
