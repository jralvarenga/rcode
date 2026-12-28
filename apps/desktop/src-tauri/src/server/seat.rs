//! Who runs the chats. They live in one page at a time (FR-RM-2): the window
//! that is open, or the engine, a page without a window, while there is none.
//! Two at once would send every message twice.
use crate::app::InvokeResponseBody;
use serde_json::{Value, json};
use std::{
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    sync::{mpsc::UnboundedSender, watch},
    time::{Instant, timeout_at},
};

/// How long a page gets to save before it's cut off. A worktree that is being
/// made is what takes the longest.
pub const PATIENCE: Duration = Duration::from_secs(12);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Window,
    Engine,
}

/// Something for a page.
#[derive(Debug, PartialEq)]
pub enum Outgoing {
    Text(String),
    Bytes(Vec<u8>),
    /// It has to go now.
    Close,
}

/// Why a page has to go.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    /// Another one takes its place.
    Taken,
    /// The server is about to end.
    Stopping,
}

/// A page that asks for the seat.
pub struct Candidate {
    pub kind: Kind,
    /// The paired computer or browser it's on, when it isn't this one.
    pub device: Option<String>,
    pub outgoing: UnboundedSender<Outgoing>,
}

struct Holder {
    id: u64,
    page: Candidate,
    is_leaving: bool,
}

pub struct Seat {
    holder: Mutex<Option<Holder>>,
    next: AtomicU64,
    /// Who has it now, for whoever waits for a change.
    changes: watch::Sender<Option<(u64, Kind)>>,
    is_closed: std::sync::atomic::AtomicBool,
}

impl Default for Seat {
    fn default() -> Self {
        Self {
            holder: Mutex::default(),
            next: AtomicU64::new(1),
            changes: watch::Sender::new(None),
            is_closed: false.into(),
        }
    }
}

impl Seat {
    fn lock(&self) -> MutexGuard<'_, Option<Holder>> {
        self.holder.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn changes(&self) -> watch::Receiver<Option<(u64, Kind)>> {
        self.changes.subscribe()
    }

    /// Gives a page the seat once the one that has it saved and left. An engine
    /// never takes it from a window.
    pub async fn take(&self, page: Candidate) -> Result<u64, &'static str> {
        let mut changes = self.changes();
        let mut deadline: Option<(u64, Instant)> = None;
        loop {
            let holder = {
                let mut holder = self.lock();
                if self.is_closed.load(Ordering::Acquire) {
                    return Err("stopping");
                }
                match &mut *holder {
                    None => {
                        let id = self.next.fetch_add(1, Ordering::Relaxed);
                        self.changes.send_replace(Some((id, page.kind)));
                        *holder = Some(Holder {
                            id,
                            page,
                            is_leaving: false,
                        });
                        return Ok(id);
                    }
                    Some(holder) => {
                        if page.kind == Kind::Engine && holder.page.kind == Kind::Window {
                            return Err("taken");
                        }
                        holder.ask_to_leave(Reason::Taken);
                        holder.id
                    }
                }
            };
            let until = match deadline {
                Some((id, until)) if id == holder => until,
                _ => Instant::now() + PATIENCE,
            };
            deadline = Some((holder, until));
            // Nobody waits for it once it's over, or when it stays too long.
            if timeout_at(until, changes.changed()).await.is_err() {
                self.remove(holder);
            }
        }
    }

    /// Takes the seat from a page, if it still has it, and closes it.
    pub fn remove(&self, id: u64) -> bool {
        let mut holder = self.lock();
        if !holder.as_ref().is_some_and(|holder| holder.id == id) {
            return false;
        }
        if let Some(holder) = holder.take() {
            let _ = holder.page.outgoing.send(Outgoing::Close);
        }
        self.changes.send_replace(None);
        true
    }

    /// The paired computer or browser whose page has it.
    pub fn device(&self) -> Option<String> {
        self.lock().as_ref()?.page.device.clone()
    }

    /// Closes the page of a computer that may not be here anymore.
    pub fn remove_devices(&self, is_theirs: impl Fn(&str) -> bool) {
        let id = self
            .lock()
            .as_ref()
            .filter(|holder| holder.page.device.as_deref().is_some_and(is_theirs))
            .map(|holder| holder.id);
        if let Some(id) = id {
            self.remove(id);
        }
    }

    /// Lets nobody else in, and waits for whoever is there to save and leave.
    pub async fn close(&self, patience: Duration) {
        let mut changes = self.changes();
        let id = {
            let mut holder = self.lock();
            self.is_closed.store(true, Ordering::Release);
            let Some(holder) = &mut *holder else { return };
            holder.is_leaving = false;
            holder.ask_to_leave(Reason::Stopping);
            holder.id
        };
        let left = changes.wait_for(|now| now.is_none_or(|(now, _)| now != id));
        if tokio::time::timeout(patience, left).await.is_err() {
            self.remove(id);
        }
    }

    /// Passes an event on to the page. It fails while nobody is there to act on
    /// it, and for a page that is only saving.
    pub fn emit(&self, event: &str, payload: &Value) -> Result<(), String> {
        let holder = self.lock();
        let page = holder
            .as_ref()
            .filter(|holder| !holder.is_leaving)
            .ok_or("Nobody runs the chats right now.")?;
        let text = json!({"event": event, "payload": payload}).to_string();
        page.page
            .outgoing
            .send(Outgoing::Text(text))
            .map_err(|_| "The page is gone.".to_owned())
    }
}

impl Holder {
    fn ask_to_leave(&mut self, reason: Reason) {
        if self.is_leaving {
            return;
        }
        self.is_leaving = true;
        let reason = match reason {
            Reason::Taken => "taken",
            Reason::Stopping => "stopping",
        };
        let text = json!({"leave": reason}).to_string();
        let _ = self.page.outgoing.send(Outgoing::Text(text));
    }
}

/// How an answer or a message of a channel travels. JSON goes as text, and the
/// bytes of a file go after a short header that says what they are.
pub fn frame(header: &str, body: InvokeResponseBody) -> Outgoing {
    match body {
        InvokeResponseBody::Json(json) => Outgoing::Text(format!("{{{header},\"ok\":{json}}}")),
        InvokeResponseBody::Raw(bytes) => {
            let header = format!("{{{header}}}");
            let size = u32::try_from(header.len()).unwrap_or_default();
            let mut frame = Vec::with_capacity(4 + header.len() + bytes.len());
            frame.extend(size.to_be_bytes());
            frame.extend(header.as_bytes());
            frame.extend(bytes);
            Outgoing::Bytes(frame)
        }
    }
}

/// Takes such a frame apart again.
pub fn parts(frame: &[u8]) -> Option<(&[u8], &[u8])> {
    let (size, rest) = frame.split_first_chunk::<4>()?;
    rest.split_at_checked(u32::from_be_bytes(*size) as usize)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tokio::sync::mpsc::{UnboundedReceiver, unbounded_channel};

    fn page(kind: Kind) -> (Candidate, UnboundedReceiver<Outgoing>) {
        let (outgoing, received) = unbounded_channel();
        let page = Candidate {
            kind,
            device: None,
            outgoing,
        };
        (page, received)
    }

    #[tokio::test]
    async fn a_window_waits_for_the_engine_to_leave() {
        let seat = Arc::new(Seat::default());
        let (engine, mut told) = page(Kind::Engine);
        let engine = seat.take(engine).await.unwrap();
        let taking = tokio::spawn({
            let seat = Arc::clone(&seat);
            async move { seat.take(page(Kind::Window).0).await }
        });
        let leave = told.recv().await.unwrap();
        assert_eq!(leave, Outgoing::Text(r#"{"leave":"taken"}"#.into()));
        // It's saving, so nothing new goes to it.
        assert!(seat.emit("news", &json!({})).is_err());
        assert!(!taking.is_finished());
        seat.remove(engine);
        let window = taking.await.unwrap().unwrap();
        assert_eq!(*seat.changes().borrow(), Some((window, Kind::Window)));
        // The engine's socket ends after that, and must not take it away.
        assert!(!seat.remove(engine));
    }

    #[tokio::test]
    async fn an_engine_never_takes_it_from_a_window() {
        let seat = Seat::default();
        seat.take(page(Kind::Window).0).await.unwrap();
        assert_eq!(seat.take(page(Kind::Engine).0).await, Err("taken"));
    }

    #[tokio::test(start_paused = true)]
    async fn a_page_that_hangs_is_cut_off() {
        let seat = Seat::default();
        let (first, mut told) = page(Kind::Window);
        seat.take(first).await.unwrap();
        seat.take(page(Kind::Window).0).await.unwrap();
        assert!(matches!(told.recv().await, Some(Outgoing::Text(_))));
        assert_eq!(told.recv().await, Some(Outgoing::Close));
    }

    #[tokio::test(start_paused = true)]
    async fn nobody_gets_in_once_it_closes() {
        let seat = Seat::default();
        let (window, mut told) = page(Kind::Window);
        seat.take(window).await.unwrap();
        seat.close(PATIENCE).await;
        let leave = Outgoing::Text(r#"{"leave":"stopping"}"#.into());
        assert_eq!(told.recv().await, Some(leave));
        assert_eq!(seat.take(page(Kind::Window).0).await, Err("stopping"));
    }

    #[tokio::test]
    async fn removing_a_computer_closes_only_its_page() {
        let seat = Seat::default();
        let (mut window, _told) = page(Kind::Window);
        window.device = Some("laptop".into());
        seat.take(window).await.unwrap();
        seat.remove_devices(|device| device == "phone");
        assert!(seat.changes().borrow().is_some());
        seat.remove_devices(|device| device == "laptop");
        assert!(seat.changes().borrow().is_none());
    }

    #[test]
    fn bytes_travel_behind_a_header() {
        let body = InvokeResponseBody::Raw(vec![0, 1, 255]);
        let Outgoing::Bytes(bytes) = frame("\"id\":7", body) else {
            panic!("it isn't bytes");
        };
        assert_eq!(parts(&bytes), Some((&b"{\"id\":7}"[..], &[0, 1, 255][..])));
        assert_eq!(parts(&bytes[..6]), None);
        let json = InvokeResponseBody::Json("[1]".into());
        assert_eq!(
            frame("\"id\":7", json),
            Outgoing::Text(r#"{"id":7,"ok":[1]}"#.into())
        );
    }
}
