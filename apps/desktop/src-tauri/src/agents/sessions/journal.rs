//! What a session said, kept until the page has saved it. The page that runs
//! the chats can change while an agent works: the window closes and the engine
//! goes on, or the page reloads (FR-RM-2). The next one reads from here what it
//! missed, so no event is lost and none is applied twice.
use super::event::Event;
use crate::app::Channel;
use serde::Serialize;
use std::{
    collections::VecDeque,
    sync::{Mutex, MutexGuard, PoisonError},
};

/// Far more than a page leaves unsaved for the ten seconds it can wait to save
/// a long reply. Past it nobody is saving, and the memory matters more.
const MOST_KEPT: usize = 64 * 1024 * 1024;

/// What happened since the last batch, numbered in order from one.
#[derive(Clone, Debug, Serialize)]
pub struct Batch {
    pub seq: u64,
    pub events: Vec<Event>,
}

#[derive(Default)]
struct Kept {
    last: u64,
    /// Up to this one was saved by the page, or dropped.
    first_missing: u64,
    batches: VecDeque<(Batch, usize)>,
    bytes: usize,
    viewer: Option<Channel<Batch>>,
}

#[derive(Default)]
pub struct Journal(Mutex<Kept>);

impl Journal {
    pub fn new(viewer: Channel<Batch>) -> Self {
        Self(Mutex::new(Kept {
            viewer: Some(viewer),
            ..Kept::default()
        }))
    }

    fn lock(&self) -> MutexGuard<'_, Kept> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Keeps a batch and passes it on to the page, if there is one.
    pub fn push(&self, events: Vec<Event>) {
        let mut kept = self.lock();
        kept.last += 1;
        let batch = Batch {
            seq: kept.last,
            events,
        };
        if let Some(viewer) = &kept.viewer
            && viewer.send(batch.clone()).is_err()
        {
            kept.viewer = None;
        }
        let size = serde_json::to_vec(&batch).map_or(0, |json| json.len());
        kept.bytes += size;
        kept.batches.push_back((batch, size));
        while kept.bytes > MOST_KEPT {
            kept.drop_first();
        }
    }

    /// The page saved everything up to this batch.
    pub fn saved(&self, seq: u64) {
        let mut kept = self.lock();
        while kept
            .batches
            .front()
            .is_some_and(|(batch, _)| batch.seq <= seq)
        {
            kept.drop_first();
        }
    }

    /// Sends a new page what came after the last batch it knows, and everything
    /// from now on. Returns false when some of that is gone already.
    pub fn attach(&self, after: u64, viewer: Channel<Batch>) -> bool {
        let mut kept = self.lock();
        if after < kept.first_missing || after > kept.last {
            return false;
        }
        for (batch, _) in &kept.batches {
            if batch.seq > after && viewer.send(batch.clone()).is_err() {
                return false;
            }
        }
        kept.viewer = Some(viewer);
        true
    }
}

impl Kept {
    fn drop_first(&mut self) {
        if let Some((batch, size)) = self.batches.pop_front() {
            self.first_missing = batch.seq;
            self.bytes -= size;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, mpsc};

    fn text(delta: &str) -> Vec<Event> {
        vec![Event::Text {
            id: "t".into(),
            delta: delta.into(),
        }]
    }

    /// A page that notes the number of every batch it gets.
    fn page() -> (Channel<Batch>, mpsc::Receiver<u64>) {
        let (sender, seen) = mpsc::channel();
        let sender = Mutex::new(sender);
        let channel = Channel::new(move |body| {
            let crate::app::InvokeResponseBody::Json(json) = body else {
                return Err("not JSON".into());
            };
            let value: serde_json::Value = serde_json::from_str(&json).unwrap();
            let sent = sender.lock().unwrap().send(value["seq"].as_u64().unwrap());
            sent.map_err(|error| error.to_string())
        });
        (channel, seen)
    }

    #[test]
    fn a_new_page_gets_only_what_the_last_one_did_not_save() {
        let (first, seen) = page();
        let journal = Arc::new(Journal::new(first));
        journal.push(text("a"));
        journal.push(text("b"));
        assert_eq!(seen.try_iter().collect::<Vec<_>>(), [1, 2]);
        journal.saved(1);
        drop(seen);
        // Nobody is there to read this one.
        journal.push(text("c"));

        let (second, seen) = page();
        assert!(journal.attach(1, second));
        journal.push(text("d"));
        assert_eq!(seen.try_iter().collect::<Vec<_>>(), [2, 3, 4]);
    }

    #[test]
    fn a_page_that_applied_more_than_it_saved_gets_nothing_twice() {
        let (first, _seen) = page();
        let journal = Journal::new(first);
        journal.push(text("a"));
        journal.push(text("b"));
        let (second, seen) = page();
        assert!(journal.attach(2, second));
        assert_eq!(seen.try_iter().count(), 0);
    }

    #[test]
    fn refuses_a_page_that_missed_what_is_gone() {
        let (first, _seen) = page();
        let journal = Journal::new(first);
        journal.push(text("a"));
        journal.push(text("b"));
        journal.saved(2);
        assert!(!journal.attach(1, page().0));
        assert!(!journal.attach(3, page().0));
        assert!(journal.attach(2, page().0));
    }

    #[test]
    fn stops_keeping_what_nobody_saves() {
        let (first, _seen) = page();
        let journal = Journal::new(first);
        let long = "x".repeat(MOST_KEPT / 2);
        for _ in 0..3 {
            journal.push(text(&long));
        }
        assert!(journal.lock().bytes <= MOST_KEPT);
        assert!(!journal.attach(0, page().0));
    }
}
