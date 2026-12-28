//! What the server, the page and Settings share: who may connect, and who is
//! connected now.
use super::auth::{Access, Device, Introduction, PairError};
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    sync::{
        mpsc::{self, Receiver, Sender},
        oneshot,
    },
    time::timeout,
};

/// Messages that may wait for a slow connection. The page waits past that.
const MOST_WAITING: usize = 32;
const SLOWEST_SEND: Duration = Duration::from_secs(40);
/// Copying a chat's work and making its worktree are the slowest things asked.
const SLOWEST_ANSWER: Duration = Duration::from_secs(140);
/// Far more than one person's devices, and few enough to not run out.
const MOST_CONNECTIONS: usize = 24;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Notice {
    Opened {
        id: u64,
        can_operate: bool,
        can_use_terminals: bool,
    },
    Closed {
        id: u64,
    },
    Message {
        id: u64,
        text: String,
    },
    /// Another computer asks for something, and waits for the answer.
    Asked {
        id: u64,
        method: String,
        payload: Value,
    },
    /// Something Settings shows is different.
    Changed,
}

/// Who ended a connection.
#[derive(Clone, Copy, PartialEq)]
pub enum Closed {
    ByDevice,
    ByRcode,
}

/// What the page answered another computer, or why it couldn't.
pub type Answer = Result<Value, String>;

/// Why there is no answer.
#[derive(Debug, PartialEq)]
pub enum Unanswered {
    /// Nobody was there to ask, as while one page takes over from another.
    Unasked,
    /// It was asked, so it can have been done.
    Unknown,
}

struct Connection {
    device: String,
    outgoing: Sender<String>,
}

pub struct Hub {
    access: Mutex<Access>,
    path: PathBuf,
    label: String,
    connections: Mutex<HashMap<u64, Connection>>,
    asked: Mutex<HashMap<u64, oneshot::Sender<Answer>>>,
    next: AtomicU64,
    is_ready: AtomicBool,
    /// Tells the page, and says whether it got there.
    notify: Box<dyn Fn(Notice) -> bool + Send + Sync>,
}

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Milliseconds since 1970.
pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|since| i64::try_from(since.as_millis()).ok())
        .unwrap_or_default()
}

impl Hub {
    pub fn new(
        access: Access,
        path: PathBuf,
        label: String,
        notify: impl Fn(Notice) -> bool + Send + Sync + 'static,
    ) -> Self {
        Self {
            access: Mutex::new(access),
            path,
            label,
            connections: Mutex::default(),
            asked: Mutex::default(),
            next: AtomicU64::new(1),
            is_ready: AtomicBool::new(false),
            notify: Box::new(notify),
        }
    }

    pub fn label(&self) -> &str {
        &self.label
    }

    /// Reads or changes who may connect, without saving it.
    pub fn access<T>(&self, work: impl FnOnce(&mut Access) -> T) -> T {
        work(&mut lock(&self.access))
    }

    /// Changes who may connect and saves it. Nothing changes when it can't be saved.
    pub fn change<T, E: From<String>>(
        &self,
        work: impl FnOnce(&mut Access) -> Result<T, E>,
    ) -> Result<T, E> {
        let mut access = lock(&self.access);
        let before = access.saved.clone();
        let result = work(&mut access)?;
        if access.saved != before
            && let Err(message) = access.saved.write(&self.path)
        {
            access.saved = before;
            return Err(message.into());
        }
        drop(access);
        (self.notify)(Notice::Changed);
        Ok(result)
    }

    /// What T3 Code's apps read before they pair or connect.
    pub fn descriptor(&self) -> Value {
        let os = match std::env::consts::OS {
            "macos" => "darwin",
            "linux" => "linux",
            "windows" => "windows",
            _ => "unknown",
        };
        let arch = match std::env::consts::ARCH {
            "aarch64" => "arm64",
            "x86_64" => "x64",
            _ => "other",
        };
        json!({
            "environmentId": self.access(|access| access.saved.environment_id.clone()),
            "label": self.label,
            "platform": { "os": os, "arch": arch },
            "serverVersion": env!("CARGO_PKG_VERSION"),
            "orchestrationProtocolVersion": 2,
            "capabilities": {
                "repositoryIdentity": false,
                "connectionProbe": true,
                "threadPinning": true,
                "threadSettlement": true,
                "threadStop": true,
                "threadVisitedTracking": true,
                "vcsBranchStatus": true,
            },
        })
    }

    pub fn pair(&self, code: &str, device: Introduction) -> Result<(String, Device), PairError> {
        self.change(|access| access.pair(code, device, now()))
    }

    pub fn device(&self, token: &str) -> Option<Device> {
        let mut access = lock(&self.access);
        let (device, is_news) = access.device(token, now())?;
        // Only says when it was last here, which can wait for the next time.
        if is_news && let Err(message) = access.saved.write(&self.path) {
            eprintln!("rcode couldn't save when a device was last here: {message}");
        }
        Some(device)
    }

    pub fn create_ticket(&self, device: &str) -> Result<(String, i64), String> {
        self.access(|access| access.create_ticket(device, now()))
    }

    pub fn take_ticket(&self, ticket: &str) -> Option<Device> {
        self.access(|access| access.take_ticket(ticket, now()))
    }

    /// Whether the page is there to answer.
    pub fn is_ready(&self) -> bool {
        self.is_ready.load(Ordering::Acquire)
    }

    pub fn set_ready(&self) {
        self.is_ready.store(true, Ordering::Release);
    }

    /// Nobody answers until the next page is ready.
    pub fn pause(&self) {
        self.is_ready.store(false, Ordering::Release);
        self.disconnect_all(|_| true);
        // Dropping them says that no answer comes.
        lock(&self.asked).clear();
    }

    /// Asks the page something for another computer. `None` means that nobody
    /// answered.
    pub async fn ask(&self, method: String, payload: Value) -> Result<Answer, Unanswered> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (answer, answered) = oneshot::channel();
        lock(&self.asked).insert(id, answer);
        let is_told = (self.notify)(Notice::Asked {
            id,
            method,
            payload,
        });
        if !is_told {
            lock(&self.asked).remove(&id);
            return Err(Unanswered::Unasked);
        }
        let answer = timeout(SLOWEST_ANSWER, answered).await;
        lock(&self.asked).remove(&id);
        answer.ok().and_then(Result::ok).ok_or(Unanswered::Unknown)
    }

    pub fn answer(&self, id: u64, answer: Answer) {
        if let Some(asked) = lock(&self.asked).remove(&id) {
            let _ = asked.send(answer);
        }
    }

    pub fn connected_devices(&self) -> Vec<String> {
        lock(&self.connections)
            .values()
            .map(|connection| connection.device.clone())
            .collect()
    }

    /// Adds a connection, unless there are too many or its device was just
    /// removed.
    pub fn connect(&self, device: &Device) -> Option<(u64, Receiver<String>)> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (outgoing, receiver) = mpsc::channel(MOST_WAITING);
        {
            let access = lock(&self.access);
            let mut connections = lock(&self.connections);
            let is_known = access
                .saved
                .devices
                .iter()
                .any(|known| known.id == device.id);
            if !is_known || !access.saved.is_enabled || connections.len() >= MOST_CONNECTIONS {
                return None;
            }
            connections.insert(
                id,
                Connection {
                    device: device.id.clone(),
                    outgoing,
                },
            );
        }
        (self.notify)(Notice::Opened {
            id,
            can_operate: device.can_operate,
            can_use_terminals: device.can_use_terminals,
        });
        (self.notify)(Notice::Changed);
        Some((id, receiver))
    }

    pub fn receive(&self, id: u64, text: &str) {
        // One that was just closed has nothing more to say.
        if lock(&self.connections).contains_key(&id) {
            (self.notify)(Notice::Message {
                id,
                text: text.to_owned(),
            });
        }
    }

    pub fn disconnect(&self, id: u64, by: Closed) {
        // Dropping the sender ends the socket's own loop.
        if lock(&self.connections).remove(&id).is_some() {
            (self.notify)(Notice::Closed { id });
            (self.notify)(Notice::Changed);
        } else if by == Closed::ByRcode {
            // The page asked about one it should no longer have.
            (self.notify)(Notice::Closed { id });
        }
    }

    pub fn disconnect_all(&self, is_theirs: impl Fn(&str) -> bool) {
        let ids: Vec<u64> = lock(&self.connections)
            .iter()
            .filter(|(_, connection)| is_theirs(&connection.device))
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            self.disconnect(id, Closed::ByRcode);
        }
    }

    /// Sends messages in order, waiting for a slow connection. One that stays
    /// slow is closed, since it would miss what comes next.
    pub async fn send(&self, id: u64, frames: Vec<String>) {
        let outgoing = lock(&self.connections)
            .get(&id)
            .map(|connection| connection.outgoing.clone());
        let Some(outgoing) = outgoing else { return };
        for frame in frames {
            let sent = outgoing.send_timeout(frame, SLOWEST_SEND).await;
            if sent.is_err() {
                self.disconnect(id, Closed::ByRcode);
                return;
            }
        }
    }
}
