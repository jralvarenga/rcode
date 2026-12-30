//! What the UI needs to know about a session, the same for every agent
//! (FR-AG-2). Adapters translate their CLI's protocol into these.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The CLI's own session is open. `native_id` resumes it later.
    Ready {
        native_id: String,
    },
    /// The CLI couldn't resume its conversation. The next message needs a new
    /// session, told what was said before.
    Forgotten,
    TurnStarted,
    Commands {
        commands: Vec<CommandOption>,
    },
    Text {
        id: String,
        delta: String,
    },
    Thinking {
        id: String,
        delta: String,
    },
    /// A whole message a subagent wrote, inside the `Agent` tool call
    /// `parent_id`. A later one with the same id replaces it.
    SubagentText {
        id: String,
        parent_id: String,
        text: String,
    },
    /// A tool call, whole. A later one with the same id replaces it.
    Tool {
        tool: Tool,
    },
    ToolOutput {
        id: String,
        delta: String,
    },
    Plan {
        steps: Vec<PlanStep>,
        /// Why the agent made this plan, when it says.
        #[serde(skip_serializing_if = "Option::is_none")]
        explanation: Option<String>,
    },
    /// A plan the agent wrote for the person to read before any work starts.
    /// It can come whole or in pieces.
    PlanDocument {
        id: String,
        delta: String,
    },
    Permission {
        request: Permission,
    },
    Question {
        id: String,
        questions: Vec<Question>,
    },
    /// The CLI no longer waits for an answer to this request.
    RequestClosed {
        id: String,
    },
    Context {
        used_tokens: u64,
        max_tokens: u64,
        segments: Vec<Segment>,
    },
    Notice {
        message: String,
    },
    /// Every file the turn changed, however it did, as one diff each. It comes
    /// before the end, and is missing when that can't be told.
    Changes {
        diffs: Vec<super::diff::FileDiff>,
    },
    TurnEnded {
        outcome: Outcome,
        message: Option<String>,
    },
    /// The plan has no use left, which is why the turn fails. It comes right
    /// before the end.
    LimitReached {
        /// When there is use again, in milliseconds, if the CLI says.
        resets_at: Option<i64>,
        /// How long the limit's window is, if the CLI says.
        window_minutes: Option<u64>,
    },
    /// The CLI is gone after its reply ended, along with the subagents that went
    /// on in the background and what they asked.
    Closed,
    /// What the person will likely write next, offered after a reply. Empty
    /// takes back the one before.
    Suggestion {
        text: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Completed,
    Interrupted,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolKind {
    Command,
    Edit,
    Read,
    Search,
    Web,
    Agent,
    #[default]
    Other,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolStatus {
    #[default]
    Running,
    Done,
    Failed,
    Declined,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub id: String,
    pub kind: ToolKind,
    /// What it works on: a command, a path, a query or the tool's own name.
    pub subject: String,
    pub status: ToolStatus,
    pub output: Option<String>,
    pub diffs: Vec<super::diff::FileDiff>,
    /// The subagent call this one belongs to.
    pub parent_id: Option<String>,
    /// What a subagent was asked to do, for `Agent` calls.
    pub prompt: Option<String>,
    /// The kind of subagent, when the agent picked one.
    pub agent: Option<String>,
    /// How the CLI presents the MCP server and tool a call is for.
    pub integration: Option<Integration>,
}

/// What a CLI says about an MCP call, to show it by its integration's name and
/// icon. The call's subject still names the real server and tool.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Integration {
    pub name: Option<String>,
    pub action: Option<String>,
    /// The site its icon is from, such as `https://vercel.com`.
    pub site: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanStep {
    pub text: String,
    pub status: StepStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StepStatus {
    Pending,
    Running,
    Done,
}

impl StepStatus {
    /// Reads the names the CLIs use, in either case style.
    pub fn parse(status: Option<&str>) -> Self {
        match status {
            Some("completed") => Self::Done,
            Some("in_progress" | "inProgress") => Self::Running,
            _ => Self::Pending,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Permission {
    pub id: String,
    pub tool_id: Option<String>,
    pub kind: ToolKind,
    pub subject: String,
    pub reason: Option<String>,
    pub diffs: Vec<super::diff::FileDiff>,
    /// Whether the CLI can remember the answer for this session.
    pub can_always_allow: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Question {
    pub id: String,
    pub header: String,
    pub text: String,
    pub options: Vec<QuestionOption>,
    pub multiple: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuestionOption {
    pub label: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub label: String,
    pub tokens: u64,
}

/// How much an agent may do without asking (FR-AG-4).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    #[default]
    Ask,
    Edits,
    Full,
}

/// What a message is for, when it isn't work. Neither changes any file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    /// Write a plan, and wait for the person.
    Plan,
    /// Answer a question.
    Ask,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub model: Option<String>,
    pub effort: Option<String>,
    #[serde(default)]
    pub access: Access,
    #[serde(default)]
    pub mode: Option<Mode>,
}

impl Settings {
    /// Planning and asking never get more than asking first.
    pub fn restricted(self) -> Self {
        Self {
            access: if self.mode.is_some() {
                Access::Ask
            } else {
                self.access
            },
            ..self
        }
    }
}

/// A skill or plugin the person picked, for the CLIs that take them apart
/// from the text.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mention {
    pub kind: MentionKind,
    pub name: String,
    /// The skill's file, or the plugin's `plugin://` address.
    pub path: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MentionKind {
    Skill,
    Plugin,
}

/// A file sent with a message, already saved where the agent can read it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attachment {
    pub path: String,
    /// The type and the base64 content, for images only.
    pub image: Option<(String, String)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CommandOption {
    pub name: String,
    pub description: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Turn {
    /// The page's id for the message, to know later whether its agent got it.
    pub id: String,
    pub text: String,
    pub attachments: Vec<Attachment>,
    pub settings: Settings,
    pub suggest: bool,
    pub mentions: Vec<Mention>,
    /// What the agent keeps working toward, turn after turn, until it's done.
    pub goal: Option<String>,
    pub command: Option<String>,
}

impl Turn {
    /// The message, naming the attached files the agent has to open itself.
    pub fn prompt(&self) -> String {
        let files: Vec<_> = self
            .attachments
            .iter()
            .filter(|file| file.image.is_none())
            .map(|file| format!("- {}", file.path))
            .collect();
        if files.is_empty() {
            return self.text.clone();
        }
        let files = format!("Attached files:\n{}", files.join("\n"));
        if self.text.trim().is_empty() {
            return files;
        }
        format!("{}\n\n{files}", self.text)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Answer {
    Allow,
    AlwaysAllow,
    Deny,
    /// The chosen labels or typed text, by question id.
    Answers {
        answers: std::collections::HashMap<String, Vec<String>>,
    },
}
