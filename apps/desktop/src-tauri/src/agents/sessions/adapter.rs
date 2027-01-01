//! The contract every agent CLI's protocol implements (FR-AG-2, NFR-6).
use super::event::{Answer, Event, Settings, Turn};
use serde_json::Value;

/// What an adapter wants done: messages for the CLI and events for the UI.
#[derive(Default)]
pub struct Output {
    pub messages: Vec<Value>,
    pub events: Vec<Event>,
}

impl Output {
    pub fn send(&mut self, message: Value) {
        self.messages.push(message);
    }
    pub fn emit(&mut self, event: Event) {
        self.events.push(event);
    }
}

/// Translates one CLI's protocol. It does no I/O, so it can be tested with
/// lines recorded from the real CLI.
pub trait Adapter: Send {
    fn open(&mut self, out: &mut Output);
    fn receive(&mut self, message: &Value, out: &mut Output);
    /// Sends a message, or holds it until the session is open.
    fn send_turn(&mut self, turn: Turn, out: &mut Output);
    fn interrupt(&mut self, out: &mut Output);
    fn respond(&mut self, id: &str, answer: Answer, out: &mut Output);
    /// Whether these settings only apply to a new process.
    fn needs_restart(&self, _settings: &Settings) -> bool {
        false
    }
    /// Whether the last failure says nothing about the conversation it resumed,
    /// such as a CLI that is signed out.
    fn keeps_conversation(&self) -> bool {
        false
    }
    /// Whether the agent is working or about to.
    fn is_busy(&self) -> bool;
    /// Whether subagents still work after the turn that started them ended,
    /// so the session mustn't close for being idle.
    fn has_subagents_working(&self) -> bool {
        false
    }
    /// The id that resumes this conversation in a new process.
    fn native_id(&self) -> Option<&str>;
}
