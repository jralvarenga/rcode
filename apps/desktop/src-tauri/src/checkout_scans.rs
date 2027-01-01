//! Reads that walk a whole checkout, like `git status` and the changes
//! against its base, take a second of CPU in a large repository. Two at once
//! in one checkout only compete for the same disk and give the same answer,
//! so each checkout runs one at a time and the others wait their turn.
use std::{
    collections::HashMap,
    sync::{Arc, LazyLock, Mutex, PoisonError},
};

static RUNNING: LazyLock<Mutex<HashMap<String, Arc<Mutex<()>>>>> = LazyLock::new(Mutex::default);

/// The same checkout written two ways is one key.
fn key(folder: &str) -> String {
    let trimmed = folder.trim_end_matches('/');
    if trimmed.is_empty() { folder } else { trimmed }.to_owned()
}

/// Runs `work` once no other scan of this checkout runs.
pub fn one_at_a_time<T>(folder: &str, work: impl FnOnce() -> T) -> T {
    let key = key(folder);
    let turn = RUNNING
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .entry(key.clone())
        .or_default()
        .clone();
    let result = {
        let _held = turn.lock().unwrap_or_else(PoisonError::into_inner);
        work()
    };
    // Forgets checkouts nobody scans, so the map doesn't grow.
    let mut running = RUNNING.lock().unwrap_or_else(PoisonError::into_inner);
    if Arc::strong_count(&turn) == 2 {
        running.remove(&key);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        sync::atomic::{AtomicUsize, Ordering},
        thread,
        time::Duration,
    };

    #[test]
    fn scans_of_one_checkout_never_overlap() {
        let now = Arc::new(AtomicUsize::new(0));
        let most = Arc::new(AtomicUsize::new(0));
        let threads: Vec<_> = (0..6)
            .map(|index| {
                let (now, most) = (now.clone(), most.clone());
                let folder = if index % 2 == 0 {
                    "/repo/a"
                } else {
                    "/repo/a/"
                };
                thread::spawn(move || {
                    one_at_a_time(folder, || {
                        let at = now.fetch_add(1, Ordering::SeqCst) + 1;
                        most.fetch_max(at, Ordering::SeqCst);
                        thread::sleep(Duration::from_millis(20));
                        now.fetch_sub(1, Ordering::SeqCst);
                    });
                })
            })
            .collect();
        for one in threads {
            one.join().unwrap();
        }
        assert_eq!(most.load(Ordering::SeqCst), 1);
        assert!(RUNNING.lock().unwrap().get("/repo/a").is_none());
    }

    #[test]
    fn other_checkouts_scan_at_the_same_time() {
        let both = Arc::new(std::sync::Barrier::new(2));
        let threads: Vec<_> = ["/repo/b", "/repo/c"]
            .into_iter()
            .map(|folder| {
                let both = both.clone();
                // Each waits for the other inside, which only ends if both run.
                thread::spawn(move || one_at_a_time(folder, || both.wait()))
            })
            .collect();
        for one in threads {
            one.join().unwrap();
        }
    }
}
