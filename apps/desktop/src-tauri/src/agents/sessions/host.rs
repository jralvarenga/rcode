//! Runs one agent session: a thread owns the CLI's process and its adapter,
//! and passes on what happens in small batches.
use super::{
    adapter::{Adapter, Output},
    diff::FileDiff,
    event::{Answer, Event, Outcome, Settings, ToolKind, ToolStatus, Turn},
    snapshot::Snapshots,
};
use crate::cli::{process, stream::strip_ansi};
#[cfg(unix)]
use crate::terminals;
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Write},
    process::Command,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

/// One frame. The first event of a quiet session never waits for it.
const BATCH: Duration = Duration::from_millis(16);
/// How long an agent may take to stop by itself before its process is ended.
const STOP_GRACE: Duration = Duration::from_secs(5);
/// An unused process is closed. The next message resumes the conversation.
const IDLE: Duration = Duration::from_secs(15 * 60);

pub type Launched = (Command, Box<dyn Adapter>);

/// Prepares a process for these settings, resuming a conversation by its id.
pub type Launch = Box<dyn Fn(&Settings, Option<String>) -> Result<Launched, String> + Send>;
pub type Sink = Box<dyn Fn(Vec<Event>) + Send>;

pub enum Input {
    Turn(Turn),
    Interrupt,
    Respond {
        id: String,
        answer: Answer,
    },
    Stop,
    /// Stops, and ends the commands the agent left running as well.
    End(Ending),
    Line {
        process: u64,
        message: Value,
    },
    Exited {
        process: u64,
    },
}

/// Counts a session that is being ended until it's dropped, so quitting can
/// wait for its commands.
pub struct Ending(());

static ENDING: AtomicUsize = AtomicUsize::new(0);

impl Default for Ending {
    fn default() -> Self {
        ENDING.fetch_add(1, Ordering::SeqCst);
        Self(())
    }
}

impl Drop for Ending {
    fn drop(&mut self) {
        ENDING.fetch_sub(1, Ordering::SeqCst);
    }
}

impl Ending {
    pub fn is_any() -> bool {
        ENDING.load(Ordering::SeqCst) > 0
    }
}

struct Running {
    adapter: Box<dyn Adapter>,
    process: process::Live,
    errors: Arc<Mutex<String>>,
}

struct Host {
    launch: Launch,
    sink: Sink,
    sender: mpsc::Sender<Input>,
    running: Option<Running>,
    process_id: u64,
    /// Set once a message was sent. Before that there is nothing to resume.
    resume: Option<String>,
    used: bool,
    /// Whether this process resumed a conversation and hasn't answered yet.
    resuming: bool,
    pending: Vec<Event>,
    flushed: Instant,
    stop_at: Option<Instant>,
    snapshots: Option<Snapshots>,
    /// The edits the agent reported in this turn, by the id of their call.
    edits: Vec<(String, Vec<FileDiff>)>,
    /// Whether something ran that could have changed files on its own.
    has_run: bool,
}

/// Starts a session and its process, so it is warm by the first message.
pub fn start(
    launch: Launch,
    settings: Settings,
    resume: Option<String>,
    snapshots: Option<Snapshots>,
    sink: Sink,
) -> mpsc::Sender<Input> {
    let (sender, receiver) = mpsc::channel();
    let mut host = Host {
        launch,
        sink,
        sender: sender.clone(),
        running: None,
        process_id: 0,
        used: resume.is_some(),
        resume,
        resuming: false,
        pending: Vec::new(),
        flushed: Instant::now() - BATCH,
        stop_at: None,
        snapshots,
        edits: Vec::new(),
        has_run: false,
    };
    thread::spawn(move || {
        // A failure is reported with the first message, which tries again.
        let _ = host.spawn(&settings);
        host.flush();
        host.work(&receiver);
    });
    sender
}

impl Host {
    fn work(&mut self, receiver: &mpsc::Receiver<Input>) {
        loop {
            let now = Instant::now();
            let batch = (!self.pending.is_empty()).then(|| self.flushed + BATCH);
            let wake = [batch, self.stop_at].into_iter().flatten().min();
            let wait = wake.map_or(IDLE, |at| at.saturating_duration_since(now));
            match receiver.recv_timeout(wait) {
                Ok(Input::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => return,
                Ok(Input::End(_ending)) => {
                    self.end();
                    return;
                }
                Ok(input) => self.handle(input),
                Err(mpsc::RecvTimeoutError::Timeout) if wake.is_none() => {
                    if self.running.as_ref().is_some_and(|running| {
                        !running.adapter.is_busy() && !running.adapter.has_subagents_working()
                    }) {
                        self.close();
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
            }
            if self.stop_at.is_some_and(|at| at <= Instant::now()) {
                self.close();
                self.fail(Outcome::Interrupted, None);
            }
            if !self.pending.is_empty() && self.flushed.elapsed() >= BATCH {
                self.flush();
            }
        }
    }

    fn handle(&mut self, input: Input) {
        match input {
            Input::Turn(turn) => self.turn(turn),
            Input::Interrupt => {
                self.adapt(|adapter, out| adapter.interrupt(out));
                if self
                    .running
                    .as_ref()
                    .is_some_and(|running| running.adapter.is_busy())
                {
                    self.stop_at
                        .get_or_insert_with(|| Instant::now() + STOP_GRACE);
                }
            }
            Input::Respond { id, answer } => {
                self.adapt(|adapter, out| adapter.respond(&id, answer, out));
            }
            Input::Line { process, message } if process == self.process_id => {
                self.adapt(|adapter, out| adapter.receive(&message, out));
            }
            Input::Exited { process } if process == self.process_id => self.exited(),
            Input::Line { .. } | Input::Exited { .. } | Input::Stop | Input::End(_) => {}
        }
    }

    fn turn(&mut self, turn: Turn) {
        if self
            .running
            .as_ref()
            .is_some_and(|running| running.adapter.needs_restart(&turn.settings))
        {
            self.report_lost();
            self.close();
        }
        if self.running.is_none()
            && let Err(error) = self.spawn(&turn.settings)
        {
            self.fail(Outcome::Failed, Some(error));
            return;
        }
        self.used = true;
        self.adapt(|adapter, out| adapter.send_turn(turn, out));
        // The message is on its way, and no model answers sooner than this.
        self.watch();
    }

    fn spawn(&mut self, settings: &Settings) -> Result<(), String> {
        let resume = self.resume.clone().filter(|_| self.used);
        self.resuming = resume.is_some();
        let (command, adapter) = (self.launch)(settings, resume)?;
        let mut process =
            process::spawn(command).map_err(|error| format!("The CLI couldn't start. {error}"))?;
        self.process_id += 1;
        let errors = Arc::new(Mutex::new(String::new()));
        // Closes when the last error was read.
        let (reading_errors, errors_read) = mpsc::channel::<()>();
        if let Some(stdout) = process.stdout.take() {
            let (sender, process) = (self.sender.clone(), self.process_id);
            thread::spawn(move || {
                let mut reader = BufReader::new(stdout);
                let mut line = Vec::new();
                while matches!(reader.read_until(b'\n', &mut line), Ok(size) if size > 0) {
                    // Anything that isn't JSON is a log line the CLI let slip.
                    if let Ok(message) = serde_json::from_slice(&line)
                        && sender.send(Input::Line { process, message }).is_err()
                    {
                        return;
                    }
                    line.clear();
                }
                // Its last words say why. A descendant can hold them back.
                let _ = errors_read.recv_timeout(Duration::from_millis(500));
                let _ = sender.send(Input::Exited { process });
            });
        }
        if let Some(stderr) = process.stderr.take() {
            let errors = errors.clone();
            thread::spawn(move || {
                let _reading_errors = reading_errors;
                let mut reader = BufReader::new(stderr);
                let mut line = Vec::new();
                while matches!(reader.read_until(b'\n', &mut line), Ok(size) if size > 0) {
                    let text = strip_ansi(&String::from_utf8_lossy(&line));
                    if !text.trim().is_empty() {
                        *errors.lock().unwrap() = text.chars().take(500).collect();
                    }
                    line.clear();
                }
            });
        }
        self.running = Some(Running {
            adapter,
            process,
            errors,
        });
        self.adapt(|adapter, out| adapter.open(out));
        Ok(())
    }

    /// Runs one step of the adapter, then writes and queues what it returns.
    fn adapt(&mut self, step: impl FnOnce(&mut dyn Adapter, &mut Output)) {
        let Some(running) = &mut self.running else {
            return;
        };
        let mut out = Output::default();
        step(running.adapter.as_mut(), &mut out);
        if let Some(stdin) = &mut running.process.stdin {
            for message in out.messages {
                let mut line = message.to_string();
                line.push('\n');
                // A closed pipe means it exited, which its reader reports.
                if stdin.write_all(line.as_bytes()).is_err() {
                    break;
                }
            }
            let _ = stdin.flush();
        }
        if let Some(id) = running.adapter.native_id() {
            self.resume = Some(id.to_owned());
        }
        for event in out.events {
            self.push(event);
        }
    }

    fn watch(&mut self) {
        if let Some(snapshots) = &mut self.snapshots {
            snapshots.begin();
        }
    }

    /// Reports what a turn changed, each file once however often it was edited.
    fn report_changes(&mut self) {
        let edits: Vec<_> = self.edits.drain(..).flat_map(|(_, diffs)| diffs).collect();
        let has_run = std::mem::take(&mut self.has_run);
        let Some(snapshots) = &mut self.snapshots else {
            return;
        };
        if !has_run && edits.is_empty() {
            snapshots.skip();
            return;
        }
        // Comparing takes a moment, so what was said so far goes first.
        if !self.pending.is_empty() {
            (self.sink)(std::mem::take(&mut self.pending));
            self.flushed = Instant::now();
        }
        if let Some(diffs) = snapshots.end(&edits, !has_run) {
            self.pending.push(Event::Changes { diffs });
        }
    }

    fn push(&mut self, event: Event) {
        match &event {
            // An agent can also go on by itself, after a task in the background.
            Event::TurnStarted => self.watch(),
            Event::TurnEnded { .. } => self.report_changes(),
            Event::Tool { tool } => {
                self.has_run |= matches!(
                    tool.kind,
                    ToolKind::Command | ToolKind::Agent | ToolKind::Other
                );
                self.edits.retain(|(id, _)| *id != tool.id);
                if matches!(tool.status, ToolStatus::Done | ToolStatus::Running) {
                    self.edits.push((tool.id.clone(), tool.diffs.clone()));
                }
            }
            _ => {}
        }
        match &event {
            Event::Text { .. }
            | Event::Thinking { .. }
            | Event::SubagentText { .. }
            | Event::Tool { .. }
            // The conversation is fine, and goes on when there is use again.
            | Event::LimitReached { .. } => {
                self.resuming = false;
            }
            Event::TurnEnded { outcome, .. } => {
                self.stop_at = None;
                // Resuming it again would only fail again.
                let is_kept = self
                    .running
                    .as_ref()
                    .is_some_and(|running| running.adapter.keeps_conversation());
                if is_kept {
                    self.resuming = *outcome == Outcome::Failed;
                } else if std::mem::take(&mut self.resuming) && *outcome == Outcome::Failed {
                    self.pending.push(Event::Forgotten);
                }
            }
            _ => {}
        }
        match (self.pending.last_mut(), &event) {
            (
                Some(Event::Text { id, delta }),
                Event::Text {
                    id: next,
                    delta: more,
                },
            )
            | (
                Some(Event::Thinking { id, delta }),
                Event::Thinking {
                    id: next,
                    delta: more,
                },
            )
            | (
                Some(Event::ToolOutput { id, delta }),
                Event::ToolOutput {
                    id: next,
                    delta: more,
                },
            ) if id == next => delta.push_str(more),
            _ => self.pending.push(event),
        }
    }

    fn flush(&mut self) {
        if !self.pending.is_empty() {
            (self.sink)(std::mem::take(&mut self.pending));
            self.flushed = Instant::now();
        }
    }

    /// Says that the subagents still at work go with their CLI, or they would
    /// look like they work forever.
    fn report_lost(&mut self) {
        if self
            .running
            .as_ref()
            .is_some_and(|running| running.adapter.has_subagents_working())
        {
            self.push(Event::Closed);
        }
    }

    fn exited(&mut self) {
        self.report_lost();
        let Some(running) = self.running.take() else {
            return;
        };
        if running.adapter.is_busy() {
            // Some CLIs stop by closing, which is what was asked for.
            if self.stop_at.is_some() {
                self.fail(Outcome::Interrupted, None);
                return;
            }
            let error = running.errors.lock().unwrap().trim().to_owned();
            let message = if error.is_empty() {
                "The CLI closed before it finished.".to_owned()
            } else {
                error
            };
            self.fail(Outcome::Failed, Some(message));
        }
    }

    /// Closes the CLI and what it still runs. Codex starts commands in groups
    /// of their own, so closing it alone leaves them behind. What an agent
    /// detached on purpose isn't the CLI's anymore, and goes on.
    fn end(&mut self) {
        #[cfg(unix)]
        {
            let Some(cli) = self.running.as_ref().map(|running| running.process.id()) else {
                return;
            };
            // Read first, since closing it gives them another parent.
            let commands = terminals::descendants(cli);
            self.close();
            terminals::end(&commands);
        }
        #[cfg(not(unix))]
        self.close();
    }

    fn close(&mut self) {
        self.running = None;
        // Late lines from the old process must not reach a new one.
        self.process_id += 1;
    }

    fn fail(&mut self, outcome: Outcome, message: Option<String>) {
        self.push(Event::TurnEnded { outcome, message });
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::{super::claude::Claude, *};

    /// A stand-in CLI that runs this script for every process it starts.
    fn session(script: &'static str) -> (mpsc::Sender<Input>, mpsc::Receiver<Vec<Event>>) {
        let (sender, events) = mpsc::channel();
        let launch: Launch = Box::new(move |settings, resume| {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", script, "sh", resume.as_deref().unwrap_or("new")]);
            Ok((
                command,
                Box::new(Claude::new(vec!["/w".into()], settings.clone(), resume)),
            ))
        });
        let sink = Box::new(move |batch| {
            let _ = sender.send(batch);
        });
        (start(launch, Settings::default(), None, None, sink), events)
    }

    fn turn() -> Input {
        Input::Turn(Turn {
            text: "hi".into(),
            suggest: false,
            attachments: Vec::new(),
            settings: Settings::default(),
            ..Turn::default()
        })
    }

    fn until_end(events: &mpsc::Receiver<Vec<Event>>) -> Vec<Event> {
        let mut all = Vec::new();
        while !matches!(all.last(), Some(Event::TurnEnded { .. })) {
            all.extend(events.recv_timeout(Duration::from_secs(10)).unwrap());
        }
        all
    }

    #[test]
    fn ending_a_session_ends_commands_in_groups_of_their_own() {
        // Job control gives each command its own group, as Codex does.
        let (session, events) = session(
            r#"set -m; sleep 300 &
            echo '{"type":"stream_event","event":{"type":"message_start","message":{"id":"m"}}}'
            echo "{\"type\":\"stream_event\",\"event\":{\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"$!\"}}}"
            wait"#,
        );
        session.send(turn()).unwrap();
        let mut text = String::new();
        while text.is_empty() {
            for event in events.recv_timeout(Duration::from_secs(10)).unwrap() {
                if let Event::Text { delta, .. } = event {
                    text.push_str(&delta);
                }
            }
        }
        let command: i32 = text.trim().parse().unwrap();
        // SAFETY: signal 0 only asks whether the process is there.
        let is_there = || unsafe { libc::kill(command, 0) } == 0;
        assert!(is_there());
        session.send(Input::End(Ending::default())).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while is_there() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!is_there());
    }

    #[test]
    fn joins_a_burst_of_text_into_few_batches() {
        let (_session, events) = session(
            r#"read a; read b
            echo '{"type":"stream_event","event":{"type":"message_start","message":{"id":"m"}}}'
            for i in 1 2 3 4 5 6 7 8 9; do
              echo '{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"x"}}}'
            done
            echo '{"type":"result","is_error":false}'; read c; read d"#,
        );
        _session.send(turn()).unwrap();
        let all = until_end(&events);
        let texts: Vec<_> = all
            .iter()
            .filter_map(|event| match event {
                Event::Text { delta, .. } => Some(delta.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(texts.concat(), "xxxxxxxxx");
        assert!(texts.len() < 9);
    }

    #[test]
    fn a_crash_ends_the_turn_and_the_next_one_resumes() {
        let (session, events) = session(
            r#"read a; read b
            if [ "$1" = new ]; then
              echo '{"type":"system","subtype":"init","session_id":"s1"}'
              exec >&-; sleep 0.1; echo 'it broke' >&2; exit 1
            fi
            echo "{\"type\":\"result\",\"is_error\":true,\"result\":\"resumed $1\"}"; read c"#,
        );
        session.send(turn()).unwrap();
        let ended = |message: &str| Event::TurnEnded {
            outcome: Outcome::Failed,
            message: Some(message.into()),
        };
        assert_eq!(until_end(&events).last(), Some(&ended("it broke")));
        session.send(turn()).unwrap();
        let all = until_end(&events);
        assert_eq!(all.last(), Some(&ended("resumed s1")));
        // It failed before it said anything, so it isn't resumed once more.
        assert!(all.contains(&Event::Forgotten));
    }

    #[test]
    fn a_crash_after_the_reply_says_its_subagents_are_gone() {
        let (session, events) = session(
            r#"read a; read b
            echo '{"type":"assistant","message":{"id":"m","content":[{"type":"tool_use","id":"t","name":"Agent","input":{"description":"Look","prompt":"Look","run_in_background":true}}]}}'
            echo '{"type":"result","is_error":false}'; sleep 0.2; exit 1"#,
        );
        session.send(turn()).unwrap();
        let mut all = until_end(&events);
        while !all.contains(&Event::Closed) {
            all.extend(events.recv_timeout(Duration::from_secs(10)).unwrap());
        }
    }

    #[test]
    fn an_agent_that_closes_when_stopped_was_stopped() {
        let (session, events) = session("read a; read b; read c; exit 1");
        session.send(turn()).unwrap();
        session.send(Input::Interrupt).unwrap();
        assert_eq!(
            until_end(&events).last(),
            Some(&Event::TurnEnded {
                outcome: Outcome::Interrupted,
                message: None
            })
        );
    }

    #[test]
    fn an_agent_that_ignores_stop_is_ended() {
        let (session, events) = session("while :; do sleep 1; done");
        session.send(turn()).unwrap();
        session.send(Input::Interrupt).unwrap();
        let started = Instant::now();
        assert_eq!(
            until_end(&events).last(),
            Some(&Event::TurnEnded {
                outcome: Outcome::Interrupted,
                message: None
            })
        );
        assert!(started.elapsed() < STOP_GRACE * 2);
    }
}
