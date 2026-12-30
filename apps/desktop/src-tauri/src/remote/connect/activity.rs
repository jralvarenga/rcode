//! Agent activity on the person's phone (FR-RM-1, FR-AG-5). T3's relay turns
//! what each chat's agent is doing into push notifications and Live Activities
//! in the T3 Code apps of the account.
//!
//! The page works out each chat's state with the desktop notifications' rules
//! and hands it over with `set_phone_activity`. This sends what changed, signed
//! with this computer's key. Only the chat's title, its project's name, the
//! model and the phase go: never a message, code, path, command or what a
//! permission asks.
//!
//! Adapted from T3 Code's `apps/server/src/relay/AgentAwarenessRelay.ts` (MIT).
use super::{
    http::{Answer, client, send},
    jose::{self, EnvironmentKey},
    link::Connect,
    mint_keys::normalize_issuer,
    relay::{Relay, segment},
};
use crate::{
    app::async_runtime::spawn,
    remote::{hub::lock, server::iso},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeSet, HashMap},
    sync::{
        Arc, Mutex, Weak,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tokio::sync::Notify;

/// The `typ` of what the relay checks each state with.
pub const ACTIVITY_PROOF: &str = "t3-env-activity+jwt";
/// More than any person has at work at once.
const MOST_CHATS: usize = 200;
const LONGEST_TEXT: usize = 120;
const LONGEST_ID: usize = 128;
/// The relay pauses for its own limit's period when it doesn't say.
const PAUSE_MS: i64 = 60_000;
const LONGEST_PAUSE_MS: i64 = 15 * 60_000;
/// Backs off up to 16 seconds, then tries every minute.
const QUICK_RETRIES: u32 = 5;

/// What a chat's agent is doing, as T3's apps name it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Running,
    WaitingForApproval,
    WaitingForInput,
    Completed,
    Failed,
}

impl Phase {
    /// T3 Code's own words, which its apps show as they are.
    fn headline(self) -> &'static str {
        match self {
            Self::Running => "Agent is working",
            Self::WaitingForApproval => "Approval needed",
            Self::WaitingForInput => "Waiting for input",
            Self::Completed => "Agent finished",
            Self::Failed => "Agent failed",
        }
    }

    fn is_result(self) -> bool {
        matches!(self, Self::Completed | Self::Failed)
    }

    fn is_wait(self) -> bool {
        matches!(self, Self::WaitingForApproval | Self::WaitingForInput)
    }
}

/// One chat, as the page sees it.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatActivity {
    pub chat_id: String,
    pub title: String,
    pub project: String,
    pub model: String,
    pub phase: Phase,
    /// Which wait it is, so the same one alerts once.
    #[serde(default)]
    pub wait_id: Option<String>,
    /// When its reply ended, for a result.
    #[serde(default)]
    pub ended_at: Option<i64>,
}

impl ChatActivity {
    /// Within what T3's apps accept. None for an id that can't go in a path.
    fn cleaned(mut self) -> Option<Self> {
        let is_id = !self.chat_id.is_empty()
            && self.chat_id.len() <= LONGEST_ID
            && self
                .chat_id
                .chars()
                .all(|letter| letter.is_ascii_alphanumeric() || "-_.:~".contains(letter));
        if !is_id {
            return None;
        }
        self.title = text(&self.title, "New chat");
        self.project = text(&self.project, "No project");
        self.model = text(&self.model, "Agent");
        if let Some(wait) = &mut self.wait_id {
            // By letters: cutting inside one would panic.
            *wait = wait.chars().take(LONGEST_ID * 4).collect();
        }
        Some(self)
    }

    /// What makes two states the same on the phone.
    fn identity(&self) -> String {
        let wait = self.phase.is_wait().then_some(&self.wait_id);
        let ended = self.phase.is_result().then_some(self.ended_at);
        json!([
            self.title,
            self.project,
            self.model,
            self.phase,
            wait,
            ended
        ])
        .to_string()
    }

    /// The same wait reads the same apart from its project's name, which a
    /// rename changes. It keeps its time then, so Android doesn't alert again.
    fn wait_identity(&self) -> String {
        json!([self.title, self.model, self.phase, self.wait_id]).to_string()
    }

    fn state(&self, environment: &str, updated_at: i64) -> Value {
        json!({
            "environmentId": environment,
            "threadId": self.chat_id,
            "projectTitle": self.project,
            "threadTitle": self.title,
            "phase": self.phase,
            "headline": self.phase.headline(),
            "modelTitle": self.model,
            "updatedAt": iso(updated_at),
            "deepLink": format!("/threads/{}/{}", segment(environment), segment(&self.chat_id)),
        })
    }
}

/// Trimmed, within its length, and never empty.
fn text(value: &str, otherwise: &str) -> String {
    let value: String = value.trim().chars().take(LONGEST_TEXT).collect();
    match value.trim() {
        "" => otherwise.into(),
        value => value.into(),
    }
}

/// How long it waits for what.
#[derive(Clone, Copy, Debug)]
pub struct Timing {
    /// A finish is held this long, since a waiting message can start the next
    /// reply right after, and the relay alerts on every move into a result.
    /// Clearing a row is held too, so a moment between two states doesn't.
    pub hold_ms: i64,
    /// The relay marks a Live Activity out of date 10 minutes after its last
    /// push, so a long reply is sent again sooner.
    pub beat_ms: i64,
    pub first_retry_ms: i64,
    pub steady_retry_ms: i64,
    pub request: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            hold_ms: 5_000,
            beat_ms: 4 * 60_000,
            first_retry_ms: 1_000,
            steady_retry_ms: 60_000,
            request: Duration::from_secs(10),
        }
    }
}

impl Timing {
    fn retry_after(&self, attempts: u32) -> i64 {
        if attempts < QUICK_RETRIES {
            self.first_retry_ms << attempts
        } else {
            self.steady_retry_ms
        }
    }
}

/// What the relay was last sent for a chat, on this link.
#[derive(Clone, Debug)]
struct Sent {
    identity: String,
    at: i64,
}

#[derive(Clone, Debug)]
struct Retry {
    identity: String,
    attempts: u32,
    next_at: i64,
}

/// One state to send now. `state` is None to clear what the phone shows.
#[derive(Clone, Debug)]
pub struct Due {
    pub chat_id: String,
    pub state: Option<ChatActivity>,
    pub updated_at: i64,
    identity: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Outcome {
    Sent,
    /// The relay limits each computer. Everything waits this long.
    Paused {
        for_ms: i64,
    },
    /// The relay no longer takes this link's credential.
    Rejected,
    /// Try again later.
    Failed,
}

/// What is wanted, what was sent, and what waits.
#[derive(Debug, Default)]
pub struct Book {
    wanted: HashMap<String, ChatActivity>,
    /// Nothing is sent before the page has said what goes on, or every row
    /// would be cleared at launch.
    is_told: bool,
    sent: HashMap<String, Sent>,
    holds: HashMap<String, i64>,
    retries: HashMap<String, Retry>,
    /// Each wait's first time, by chat.
    waits: HashMap<String, (String, i64)>,
    paused_until: i64,
    credential: Option<String>,
    rejected: Option<String>,
    /// Results from before this are old news.
    since: i64,
}

impl Book {
    pub fn want(&mut self, chats: Vec<ChatActivity>) {
        self.wanted = chats
            .into_iter()
            .filter_map(ChatActivity::cleaned)
            .take(MOST_CHATS)
            .map(|chat| (chat.chat_id.clone(), chat))
            .collect();
        self.is_told = true;
    }

    /// Starts over, as when the person turns it on: everything goes again,
    /// and results that ended before stay quiet.
    pub fn restart(&mut self, now: i64) {
        self.sent.clear();
        self.holds.clear();
        self.retries.clear();
        self.waits.clear();
        self.since = now;
    }

    /// Follows the link. Another credential is another link, which has been
    /// sent nothing yet.
    pub fn follow(&mut self, credential: &str) -> bool {
        if self.credential.as_deref() != Some(credential) {
            self.credential = Some(credential.to_owned());
            self.sent.clear();
            self.holds.clear();
            self.retries.clear();
        }
        self.rejected.as_deref() != Some(credential)
    }

    /// What to send now, and when to look again. `rows` are the chats the
    /// relay may show.
    pub fn plan(
        &mut self,
        now: i64,
        rows: &BTreeSet<String>,
        timing: &Timing,
    ) -> (Vec<Due>, Option<i64>) {
        if !self.is_told {
            return (Vec::new(), None);
        }
        if now < self.paused_until {
            return (Vec::new(), Some(self.paused_until));
        }
        let mut wake: Option<i64> = None;
        let mut soonest = |at: i64| wake = Some(wake.map_or(at, |wake| wake.min(at)));
        let ids: BTreeSet<String> = self.wanted.keys().chain(rows).cloned().collect();
        let mut due = Vec::new();
        for id in ids {
            let may_show = rows.contains(&id);
            let target = self.wanted.get(&id).filter(|chat| {
                !chat.phase.is_result() || may_show || chat.ended_at.unwrap_or(0) >= self.since
            });
            if target.is_none() && !may_show {
                // Nothing to clear.
                self.holds.remove(&id);
                self.sent.remove(&id);
                continue;
            }
            let identity = target.map_or_else(|| "null".into(), ChatActivity::identity);
            let sent = self.sent.get(&id).filter(|sent| sent.identity == identity);
            let is_running = target.is_some_and(|chat| chat.phase == Phase::Running);
            if let Some(sent) = sent {
                let beat_at = sent.at + timing.beat_ms;
                if !is_running || now < beat_at {
                    if is_running {
                        soonest(beat_at);
                    }
                    self.holds.remove(&id);
                    continue;
                }
            }
            if target.is_none_or(|chat| chat.phase == Phase::Completed) {
                let until = *self.holds.entry(id.clone()).or_insert(now + timing.hold_ms);
                if now < until {
                    soonest(until);
                    continue;
                }
            } else {
                self.holds.remove(&id);
            }
            if let Some(retry) = self.retries.get(&id)
                && retry.identity == identity
                && now < retry.next_at
            {
                soonest(retry.next_at);
                continue;
            }
            let updated_at = match target {
                Some(chat) if chat.phase.is_wait() => self
                    .waits
                    .get(&id)
                    .filter(|(wait, _)| *wait == chat.wait_identity())
                    .map_or(now, |(_, at)| *at),
                Some(chat) if chat.phase.is_result() => chat.ended_at.unwrap_or(now),
                _ => now,
            };
            due.push(Due {
                chat_id: id,
                state: target.cloned(),
                updated_at,
                identity,
            });
        }
        (due, wake)
    }

    pub fn record(&mut self, due: &Due, outcome: &Outcome, now: i64, timing: &Timing) {
        let id = &due.chat_id;
        match outcome {
            Outcome::Sent => {
                self.sent.insert(
                    id.clone(),
                    Sent {
                        identity: due.identity.clone(),
                        at: now,
                    },
                );
                self.holds.remove(id);
                self.retries.remove(id);
                match &due.state {
                    Some(chat) if chat.phase.is_wait() => {
                        self.waits
                            .insert(id.clone(), (chat.wait_identity(), due.updated_at));
                    }
                    _ => {
                        self.waits.remove(id);
                    }
                }
            }
            Outcome::Paused { for_ms } => {
                self.paused_until = now + for_ms.clamp(&1_000, &LONGEST_PAUSE_MS);
            }
            Outcome::Rejected => self.rejected.clone_from(&self.credential),
            Outcome::Failed => {
                let attempts = self
                    .retries
                    .get(id)
                    .filter(|retry| retry.identity == due.identity)
                    .map_or(0, |retry| retry.attempts);
                self.retries.insert(
                    id.clone(),
                    Retry {
                        identity: due.identity.clone(),
                        attempts: attempts + 1,
                        next_at: now + timing.retry_after(attempts),
                    },
                );
            }
        }
    }
}

/// Sorts the relay's answer as T3 Code does. Nothing of it is kept or logged.
pub fn outcome_of(answer: Option<Answer>) -> Outcome {
    let Some(answer) = answer else {
        return Outcome::Failed;
    };
    match answer.status {
        200..=299 => Outcome::Sent,
        429 => {
            let seconds = answer
                .retry_after
                .as_deref()
                .and_then(|after| after.trim().parse::<i64>().ok())
                .or_else(|| answer.body["retryAfterSeconds"].as_i64());
            Outcome::Paused {
                for_ms: seconds.map_or(PAUSE_MS, |seconds| seconds.saturating_mul(1000)),
            }
        }
        401 if answer.body["_tag"] == "RelayAuthInvalidError"
            && answer.body["reason"] == "not_authorized" =>
        {
            Outcome::Rejected
        }
        _ => Outcome::Failed,
    }
}

/// The publisher of one `Connect`.
pub struct Activity {
    book: Mutex<Book>,
    wake: Arc<Notify>,
    /// One look at a time, and clearing after it, so nothing sent before
    /// lands after a clear.
    turn: tokio::sync::Mutex<()>,
    is_running: AtomicBool,
    timing: Mutex<Timing>,
}

impl Default for Activity {
    fn default() -> Self {
        Self {
            book: Mutex::new(Book {
                since: super::now_ms(),
                ..Book::default()
            }),
            wake: Arc::default(),
            turn: tokio::sync::Mutex::default(),
            is_running: AtomicBool::new(false),
            timing: Mutex::new(Timing::default()),
        }
    }
}

impl Activity {
    pub fn restart(&self, now: i64) {
        lock(&self.book).restart(now);
        self.wake.notify_one();
    }

    #[cfg(test)]
    pub fn set_timing(&self, timing: Timing) {
        *lock(&self.timing) = timing;
    }
}

/// What sending needs, read once per look.
struct Sending {
    relay: String,
    issuer: String,
    credential: String,
    environment: String,
    key: EnvironmentKey,
}

impl Connect {
    /// What the page says each chat's agent is doing. It only changes what is
    /// wanted, so a chat never waits for the relay.
    pub fn tell_activity(self: &Arc<Self>, chats: Vec<ChatActivity>) {
        lock(&self.activity.book).want(chats);
        if !self.activity.is_running.swap(true, Ordering::Relaxed) {
            spawn(publish(Arc::downgrade(self)));
        }
        self.activity.wake.notify_one();
    }

    /// What sending needs. `is_clearing` goes on after the person turned it
    /// off, to clear what they had.
    fn sending(&self, is_clearing: bool) -> Option<Sending> {
        let saved = self.saved();
        if !is_clearing && (!saved.phone_notifications || !saved.is_wanted) {
            return None;
        }
        let link = saved.link.as_ref()?;
        Some(Sending {
            relay: self.endpoints.relay.clone(),
            issuer: link.issuer.clone(),
            credential: link.credential.clone(),
            environment: self.environment_id(),
            key: saved.key()?,
        })
    }

    /// Sends what is due. Says when to look again.
    async fn publish_due(&self) -> Option<i64> {
        let _turn = self.activity.turn.lock().await;
        let sending = self.sending(false)?;
        let timing = *lock(&self.activity.timing);
        let now = super::now_ms();
        let rows = self.saved().phone_rows;
        let (due, wake) = {
            let mut book = lock(&self.activity.book);
            if !book.follow(&sending.credential) {
                return None;
            }
            book.plan(now, &rows, &timing)
        };
        if due.is_empty() {
            return wake;
        }
        for item in due {
            let id = item.chat_id.clone();
            // The relay can keep it even when its answer is lost.
            if item.state.is_some() {
                self.keep(|saved| {
                    saved.phone_rows.insert(id.clone());
                });
            }
            let outcome = self.post(&sending, &item, timing.request).await;
            if outcome == Outcome::Sent && item.state.is_none() {
                self.keep(|saved| {
                    saved.phone_rows.remove(&id);
                });
            }
            match &outcome {
                Outcome::Paused { .. } => {
                    eprintln!("T3 limits agent activity for now; rcode waits before sending more.");
                }
                Outcome::Rejected => {
                    eprintln!(
                        "T3 no longer takes this computer's link; agent activity waits for the next one."
                    );
                }
                _ => {}
            }
            let stops = matches!(outcome, Outcome::Paused { .. } | Outcome::Rejected);
            lock(&self.activity.book).record(&item, &outcome, super::now_ms(), &timing);
            if stops {
                break;
            }
        }
        // What was sent can make more due, like a hold or a beat.
        Some(super::now_ms())
    }

    async fn post(&self, sending: &Sending, item: &Due, limit: Duration) -> Outcome {
        let state = item
            .state
            .as_ref()
            .map(|chat| chat.state(&sending.environment, item.updated_at));
        let Ok(jti) = jose::uuid() else {
            return Outcome::Failed;
        };
        let now = super::now_ms().div_euclid(1000);
        let environment = &sending.environment;
        let proof = sending.key.sign(
            ACTIVITY_PROOF,
            &json!({
                "iss": format!("t3-env:{environment}"),
                "aud": normalize_issuer(&sending.issuer),
                "sub": environment,
                "jti": jti,
                "iat": now,
                "exp": now + 5 * 60,
                "environmentId": environment,
                "threadId": item.chat_id,
                "state": state,
            }),
        );
        let path = format!(
            "/v1/environments/{}/threads/{}/agent-activity",
            segment(environment),
            segment(&item.chat_id)
        );
        let relay = Relay {
            url: &sending.relay,
        };
        let request = client()
            .post(relay.at(&path))
            .bearer_auth(&sending.credential)
            .json(&json!({ "state": state, "proof": proof }));
        outcome_of(send(request, limit).await)
    }

    /// Clears everything the phone shows, within `limit`, while the link still
    /// works. What couldn't be cleared is cleared the next time it's on, and
    /// the relay shows nothing of a link that is gone.
    pub async fn clear_activity(&self, limit: Duration) {
        let Some(sending) = self.sending(true) else {
            return;
        };
        let clearing = async {
            let _turn = self.activity.turn.lock().await;
            let rows = self.saved().phone_rows;
            for chat_id in rows {
                let item = Due {
                    chat_id: chat_id.clone(),
                    state: None,
                    updated_at: super::now_ms(),
                    identity: "null".into(),
                };
                if self.post(&sending, &item, limit).await == Outcome::Sent {
                    self.keep(|saved| {
                        saved.phone_rows.remove(&chat_id);
                    });
                }
            }
        };
        let _ = tokio::time::timeout(limit, clearing).await;
    }
}

/// Sends what changes for as long as its `Connect` lasts.
async fn publish(connect: Weak<Connect>) {
    loop {
        let Some(this) = connect.upgrade() else {
            return;
        };
        let wake = this.activity.wake.clone();
        let next = this.publish_due().await;
        drop(this);
        let wait = next.map_or(Duration::from_secs(3600), |at| {
            Duration::from_millis(u64::try_from(at - super::now_ms()).unwrap_or(0))
        });
        tokio::select! {
            () = wake.notified() => {}
            () = tokio::time::sleep(wait) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TIMING: Timing = Timing {
        hold_ms: 5_000,
        beat_ms: 240_000,
        first_retry_ms: 1_000,
        steady_retry_ms: 60_000,
        request: Duration::from_secs(1),
    };

    fn chat(id: &str, phase: Phase) -> ChatActivity {
        ChatActivity {
            chat_id: id.into(),
            title: "Fix the login".into(),
            project: "rcode".into(),
            model: "gpt-5".into(),
            phase,
            wait_id: phase.is_wait().then(|| "request-1".into()),
            ended_at: phase.is_result().then_some(2_000),
        }
    }

    #[test]
    fn a_long_id_is_cut_between_letters() {
        let mut long = chat("a", Phase::WaitingForInput);
        long.wait_id = Some(format!("x{}", "é".repeat(LONGEST_ID * 4)));
        let wait = long.cleaned().and_then(|chat| chat.wait_id).unwrap();
        assert_eq!(wait.chars().count(), LONGEST_ID * 4);
    }

    fn told(chats: Vec<ChatActivity>) -> Book {
        let mut book = Book::default();
        book.restart(1_000);
        book.follow("credential");
        book.want(chats);
        book
    }

    /// Plans, and says every state went.
    fn send_all(book: &mut Book, now: i64, rows: &mut BTreeSet<String>) -> Vec<Due> {
        let (due, _) = book.plan(now, rows, &TIMING);
        for item in &due {
            if item.state.is_some() {
                rows.insert(item.chat_id.clone());
            } else {
                rows.remove(&item.chat_id);
            }
            book.record(item, &Outcome::Sent, now, &TIMING);
        }
        due
    }

    #[test]
    fn sends_nothing_before_the_page_says_what_goes_on() {
        let mut book = Book::default();
        let rows = BTreeSet::from(["a".to_owned()]);
        assert!(book.plan(10_000, &rows, &TIMING).0.is_empty());
    }

    #[test]
    fn sends_a_change_once() {
        let mut book = told(vec![chat("a", Phase::Running)]);
        let mut rows = BTreeSet::new();
        let due = send_all(&mut book, 3_000, &mut rows);
        assert_eq!(due.len(), 1);
        assert!(send_all(&mut book, 4_000, &mut rows).is_empty());
        book.want(vec![chat("a", Phase::WaitingForApproval)]);
        let due = send_all(&mut book, 5_000, &mut rows);
        assert_eq!(
            due[0].state.as_ref().unwrap().phase,
            Phase::WaitingForApproval
        );
    }

    #[test]
    fn holds_a_finish_in_case_the_next_reply_starts() {
        let mut book = told(vec![chat("a", Phase::Running)]);
        let mut rows = BTreeSet::new();
        send_all(&mut book, 3_000, &mut rows);
        book.want(vec![chat("a", Phase::Completed)]);
        let (due, wake) = book.plan(3_100, &rows, &TIMING);
        assert!(due.is_empty());
        assert_eq!(wake, Some(8_100));
        // A waiting message started the next one: no finish goes.
        book.want(vec![chat("a", Phase::Running)]);
        assert!(send_all(&mut book, 4_000, &mut rows).is_empty());
        book.want(vec![chat("a", Phase::Completed)]);
        assert!(send_all(&mut book, 4_100, &mut rows).is_empty());
        let due = send_all(&mut book, 9_100, &mut rows);
        assert_eq!(due[0].state.as_ref().unwrap().phase, Phase::Completed);
        // A result carries when it ended, which the relay checks is recent.
        assert_eq!(due[0].updated_at, 2_000);
    }

    #[test]
    fn clears_what_the_phone_shows_once_it_is_over() {
        let mut book = told(vec![chat("a", Phase::Failed)]);
        let mut rows = BTreeSet::new();
        assert_eq!(send_all(&mut book, 3_000, &mut rows).len(), 1);
        book.want(Vec::new());
        assert!(send_all(&mut book, 3_100, &mut rows).is_empty());
        let due = send_all(&mut book, 8_100, &mut rows);
        assert!(due[0].state.is_none());
        assert!(rows.is_empty());
        // Nothing is left to clear.
        assert!(send_all(&mut book, 20_000, &mut rows).is_empty());
    }

    #[test]
    fn rows_left_from_before_are_cleared() {
        let mut book = told(Vec::new());
        let mut rows = BTreeSet::from(["old".to_owned()]);
        assert!(send_all(&mut book, 1_000, &mut rows).is_empty());
        let due = send_all(&mut book, 6_000, &mut rows);
        assert_eq!(due[0].chat_id, "old");
        assert!(due[0].state.is_none());
    }

    #[test]
    fn old_results_stay_quiet() {
        let mut old = chat("a", Phase::Completed);
        old.ended_at = Some(500);
        let mut book = told(vec![old]);
        let mut rows = BTreeSet::new();
        assert!(send_all(&mut book, 3_000, &mut rows).is_empty());
        assert!(send_all(&mut book, 30_000, &mut rows).is_empty());
    }

    #[test]
    fn a_wait_keeps_its_first_time() {
        let mut book = told(vec![chat("a", Phase::WaitingForInput)]);
        let mut rows = BTreeSet::new();
        let first = send_all(&mut book, 3_000, &mut rows);
        assert_eq!(first[0].updated_at, 3_000);
        let mut renamed = chat("a", Phase::WaitingForInput);
        renamed.project = "rcode app".into();
        book.want(vec![renamed]);
        let again = send_all(&mut book, 9_000, &mut rows);
        assert_eq!(again[0].updated_at, 3_000);
        let mut another = chat("a", Phase::WaitingForInput);
        another.wait_id = Some("request-2".into());
        book.want(vec![another]);
        assert_eq!(send_all(&mut book, 10_000, &mut rows)[0].updated_at, 10_000);
    }

    #[test]
    fn a_long_reply_is_sent_again_before_it_goes_stale() {
        let mut book = told(vec![chat("a", Phase::Running)]);
        let mut rows = BTreeSet::new();
        send_all(&mut book, 3_000, &mut rows);
        let (due, wake) = book.plan(4_000, &rows, &TIMING);
        assert!(due.is_empty());
        assert_eq!(wake, Some(243_000));
        let due = send_all(&mut book, 243_000, &mut rows);
        assert_eq!(due[0].updated_at, 243_000);
    }

    #[test]
    fn backs_off_and_never_tries_in_a_tight_loop() {
        let mut book = told(vec![chat("a", Phase::Failed)]);
        let rows = BTreeSet::new();
        let mut now = 3_000;
        let mut waits = Vec::new();
        for _ in 0..7 {
            let (due, _) = book.plan(now, &rows, &TIMING);
            assert_eq!(due.len(), 1);
            book.record(&due[0], &Outcome::Failed, now, &TIMING);
            let (none, wake) = book.plan(now, &rows, &TIMING);
            assert!(none.is_empty());
            waits.push(wake.unwrap() - now);
            now = wake.unwrap();
        }
        assert_eq!(waits, [1_000, 2_000, 4_000, 8_000, 16_000, 60_000, 60_000]);
    }

    #[test]
    fn a_limit_pauses_everything_and_a_refusal_stops_it() {
        let mut book = told(vec![chat("a", Phase::Running), chat("b", Phase::Running)]);
        let rows = BTreeSet::new();
        let (due, _) = book.plan(3_000, &rows, &TIMING);
        book.record(&due[0], &Outcome::Paused { for_ms: 30_000 }, 3_000, &TIMING);
        let (paused, wake) = book.plan(4_000, &rows, &TIMING);
        assert!(paused.is_empty());
        assert_eq!(wake, Some(33_000));
        assert_eq!(book.plan(33_000, &rows, &TIMING).0.len(), 2);
        book.record(&due[0], &Outcome::Rejected, 33_000, &TIMING);
        assert!(!book.follow("credential"));
        // A new link is another credential.
        assert!(book.follow("credential-2"));
        assert_eq!(book.plan(34_000, &rows, &TIMING).0.len(), 2);
    }

    #[test]
    fn keeps_to_what_t3_accepts() {
        let mut long = chat("a", Phase::Running);
        long.title = format!("  {}  ", "x".repeat(500));
        long.project = "   ".into();
        let cleaned = long.cleaned().unwrap();
        assert_eq!(cleaned.title.len(), LONGEST_TEXT);
        assert_eq!(cleaned.project, "No project");
        assert!(chat("a/b", Phase::Running).cleaned().is_none());
        assert!(chat("", Phase::Running).cleaned().is_none());
        let state = chat("a", Phase::Completed).state("environment", 2_000);
        assert_eq!(state["phase"], "completed");
        assert_eq!(state["headline"], "Agent finished");
        assert_eq!(state["deepLink"], "/threads/environment/a");
        assert!(state.get("detail").is_none());
    }

    #[test]
    fn reads_the_relays_answers() {
        let answer = |status, body: Value, retry_after: Option<&str>| {
            Some(Answer {
                status,
                retry_after: retry_after.map(str::to_owned),
                body,
            })
        };
        assert_eq!(outcome_of(answer(200, json!({}), None)), Outcome::Sent);
        assert_eq!(outcome_of(None), Outcome::Failed);
        assert_eq!(
            outcome_of(answer(429, json!({ "retryAfterSeconds": 9 }), None)),
            Outcome::Paused { for_ms: 9_000 }
        );
        assert_eq!(
            outcome_of(answer(429, json!({}), Some("30"))),
            Outcome::Paused { for_ms: 30_000 }
        );
        let refused = json!({ "_tag": "RelayAuthInvalidError", "reason": "not_authorized" });
        assert_eq!(outcome_of(answer(401, refused, None)), Outcome::Rejected);
        // A proof that expired is made again.
        let expired = json!({ "_tag": "RelayAgentActivityPublishProofExpiredError" });
        assert_eq!(outcome_of(answer(401, expired, None)), Outcome::Failed);
        assert_eq!(outcome_of(answer(503, Value::Null, None)), Outcome::Failed);
    }
}
