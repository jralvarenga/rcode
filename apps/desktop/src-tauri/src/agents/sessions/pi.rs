//! Pi over its own RPC, in lines of JSON.
//!
//! Pi never asks before it acts, so rcode adds an extension that puts every
//! tool call to it first (`pi-extension.js`). It also gives Pi rcode's tools
//! and the MCP servers of Settings.
use super::{
    super::tools::{self, ToolAccess},
    acp::real_path,
    adapter::{Adapter, Output},
    diff::FileDiff,
    event::{
        Access, Answer, CommandOption, Event, Outcome, Permission, Question, QuestionOption,
        Segment, Settings, Tool, ToolKind, ToolStatus, Turn,
    },
    risk::{Guard, Reason},
    text::{clean, is_usage_limit, string, with_input},
};
use crate::mcp::Launch;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    io::{self, Write},
    path::Path,
};
use tempfile::NamedTempFile;

/// Where the extension finds the MCP servers. It takes them out of the
/// environment before Pi runs any command.
pub const SERVERS_VARIABLE: &str = "RCODE_PI_SERVERS";

const OPEN: &str = "open";
const COMMANDS: &str = "commands";
const CONTEXT: &str = "context";

/// The extension as a file, for as long as Pi may read it.
pub fn extension() -> io::Result<NamedTempFile> {
    let mut file = tempfile::Builder::new()
        .prefix("rcode-pi-")
        .suffix(".js")
        .tempfile()?;
    file.write_all(include_bytes!("pi-extension.js"))?;
    file.flush()?;
    Ok(file)
}

/// The MCP servers the way the extension registers them.
pub fn servers(launches: &[Launch], tools: Option<&ToolAccess>, token: Option<&String>) -> String {
    let headers = json!({
        "Authorization": format!("Bearer {}", token.map_or("", String::as_str)),
    });
    let own = tools.map(|tools| {
        // Called by name instead of from a script, which is one call less.
        let config = json!({"url": tools.url, "headers": headers, "exposure": "direct"});
        json!({"name": tools::SERVER, "config": config})
    });
    let given = launches.iter().map(|launch| match launch {
        Launch::Command {
            name,
            command,
            args,
            env,
        } => {
            let env: HashMap<_, _> = env.iter().cloned().collect();
            json!({"name": name, "config": {"command": command, "args": args, "env": env}})
        }
        Launch::Remote { name, url } => {
            json!({"name": name, "config": {"url": url, "headers": headers}})
        }
    });
    own.into_iter().chain(given).collect::<Value>().to_string()
}

/// What an open request of Pi's is about.
enum Asked {
    /// A tool call, by its id.
    Tool(String),
    Confirm,
    Text,
}

pub struct Pi {
    /// Where it may work. It starts in the first.
    folders: Vec<String>,
    /// Where it may read as well: what was attached to the chat.
    uploads: String,
    guard: Guard,
    settings: Settings,
    applied: (Option<String>, Option<String>),
    session: Option<String>,
    open: bool,
    broken: bool,
    /// The message to send, once the session is open and set up.
    waiting: Option<Turn>,
    /// Changes to make before it, one at a time, and the one that is out.
    steps: VecDeque<Value>,
    step: Option<String>,
    /// The request whose answer says the message was taken.
    prompt: Option<String>,
    is_working: bool,
    is_stopping: bool,
    /// Why its last reply ended badly, unless it recovers.
    error: Option<String>,
    next_id: u64,
    /// Text is known by its place in a message, so each message counts.
    message: u64,
    tools: HashMap<String, Tool>,
    requests: HashMap<String, Asked>,
    own_tools: Option<ToolAccess>,
    _extension: NamedTempFile,
}

impl Pi {
    pub fn new(
        folders: Vec<String>,
        uploads: &Path,
        settings: Settings,
        resume: Option<String>,
        extension: NamedTempFile,
    ) -> Self {
        Self {
            guard: Guard::new(&folders),
            folders,
            uploads: uploads.to_string_lossy().into_owned(),
            settings,
            applied: (None, None),
            session: resume,
            open: false,
            broken: false,
            waiting: None,
            steps: VecDeque::new(),
            step: None,
            prompt: None,
            is_working: false,
            is_stopping: false,
            error: None,
            next_id: 0,
            message: 0,
            tools: HashMap::new(),
            requests: HashMap::new(),
            own_tools: None,
            _extension: extension,
        }
    }

    /// Knows rcode's own tools, which the extension connects it to.
    pub fn with_tools(mut self, tools: ToolAccess) -> Self {
        self.own_tools = Some(tools);
        self
    }

    fn request(&mut self, mut command: Value, out: &mut Output) -> String {
        self.next_id += 1;
        let id = self.next_id.to_string();
        command["id"] = json!(id);
        out.send(command);
        id
    }

    /// The model and effort a message needs that Pi doesn't have yet.
    fn set_up(&mut self, settings: &Settings) {
        let wanted = (settings.model.clone(), settings.effort.clone());
        self.settings = settings.clone();
        if wanted == self.applied {
            return;
        }
        let changes_model = wanted.0 != self.applied.0;
        let model = wanted.0.as_deref().and_then(|model| model.split_once('/'));
        if let Some((provider, id)) = model.filter(|_| changes_model) {
            self.steps
                .push_back(json!({"type": "set_model", "provider": provider, "modelId": id}));
        }
        if let Some(effort) = &wanted.1 {
            self.steps
                .push_back(json!({"type": "set_thinking_level", "level": effort}));
        }
        self.applied = wanted;
    }

    /// Makes the next change, or sends the message when there is none left.
    fn advance(&mut self, out: &mut Output) {
        if !self.open || self.step.is_some() {
            return;
        }
        if let Some(step) = self.steps.pop_front() {
            self.step = Some(self.request(step, out));
            return;
        }
        let Some(turn) = self.waiting.take() else {
            return;
        };
        self.error = None;
        self.is_stopping = false;
        self.is_working = true;
        let command = if turn.command.as_deref() == Some("/compact") {
            json!({"type": "compact"})
        } else {
            let text = match (&turn.command, turn.prompt()) {
                (Some(command), text) if text.is_empty() => command.clone(),
                (Some(command), text) => format!("{command}\n\n{text}"),
                (None, text) => text,
            };
            let images: Vec<_> = turn
                .attachments
                .iter()
                .filter_map(|file| file.image.as_ref())
                .map(|(mime, data)| json!({"type": "image", "data": data, "mimeType": mime}))
                .collect();
            let mut command = json!({"type": "prompt", "message": text});
            if !images.is_empty() {
                command["images"] = json!(images);
            }
            command
        };
        self.prompt = Some(self.request(command, out));
        out.emit(Event::TurnStarted);
    }

    fn end(&mut self, outcome: Outcome, message: Option<String>, out: &mut Output) {
        self.is_working = false;
        self.is_stopping = false;
        self.prompt = None;
        self.waiting = None;
        self.error = None;
        self.tools.clear();
        for (id, _) in self.requests.drain() {
            out.emit(Event::RequestClosed { id });
        }
        if outcome == Outcome::Failed && message.as_deref().is_some_and(is_usage_limit) {
            out.emit(Event::LimitReached {
                resets_at: None,
                window_minutes: None,
            });
        }
        out.emit(Event::TurnEnded { outcome, message });
    }

    fn response(&mut self, message: &Value, out: &mut Output) {
        let id = message["id"].as_str().unwrap_or_default();
        let data = &message["data"];
        let error = (message["success"] != true)
            .then(|| string(message, "error").unwrap_or_else(|| "Pi refused the request.".into()));
        match id {
            OPEN => {
                if error.is_some() {
                    self.broken = true;
                    if self.waiting.is_some() {
                        self.end(Outcome::Failed, error, out);
                    }
                    return;
                }
                self.open = true;
                if let Some(native_id) = string(data, "sessionId") {
                    self.session = Some(native_id.clone());
                    out.emit(Event::Ready { native_id });
                }
                self.advance(out);
            }
            COMMANDS => {
                let commands = data["commands"].as_array().into_iter().flatten();
                let commands = commands.filter_map(|command| {
                    Some(CommandOption {
                        name: string(command, "name")?,
                        description: string(command, "description").unwrap_or_default(),
                    })
                });
                out.emit(Event::Commands {
                    commands: commands.collect(),
                });
            }
            CONTEXT => {
                let usage = &data["contextUsage"];
                let max_tokens = usage["contextWindow"].as_u64().unwrap_or_default();
                if let (Some(used_tokens), 1..) = (usage["tokens"].as_u64(), max_tokens) {
                    out.emit(Event::Context {
                        used_tokens,
                        max_tokens,
                        segments: vec![Segment {
                            label: "Conversation".into(),
                            tokens: used_tokens,
                        }],
                    });
                }
            }
            _ if self.step.as_deref() == Some(id) => {
                self.step = None;
                if let Some(error) = error {
                    let (what, applied) = match message["command"].as_str() {
                        Some("set_model") => ("model", &mut self.applied.0),
                        _ => ("effort", &mut self.applied.1),
                    };
                    let value = applied.take().unwrap_or_default();
                    out.emit(Event::Notice {
                        message: format!(
                            "Couldn't switch to {value}, so it kept its {what}. {error}"
                        ),
                    });
                }
                self.advance(out);
            }
            _ if self.prompt.as_deref() == Some(id) => {
                self.prompt = None;
                let is_compact = message["command"] == "compact";
                if self.is_stopping && (error.is_some() || is_compact) {
                    self.end(Outcome::Interrupted, None, out);
                } else if error.is_some() {
                    self.end(Outcome::Failed, error, out);
                } else if is_compact || data["disposition"] == "handled" {
                    // One of its commands did it, without the model.
                    self.end(Outcome::Completed, None, out);
                }
            }
            _ => {}
        }
    }

    fn update(&mut self, update: &Value, out: &mut Output) {
        let place = update["contentIndex"].as_u64().unwrap_or_default();
        let delta = || string(update, "delta").unwrap_or_default();
        match update["type"].as_str() {
            Some("text_delta") => out.emit(Event::Text {
                id: format!("t{}-{place}", self.message),
                delta: delta(),
            }),
            Some("thinking_delta") => out.emit(Event::Thinking {
                id: format!("r{}-{place}", self.message),
                delta: delta(),
            }),
            _ => {}
        }
    }

    fn call(&mut self, message: &Value, out: &mut Output) {
        let (Some(id), Some(name)) = (string(message, "toolCallId"), string(message, "toolName"))
        else {
            return;
        };
        // An update repeats what it was given, and the end leaves it out. Some
        // models use the same id again for another call.
        let is_start = message["type"] == "tool_execution_start";
        let known = self.tools.remove(&id).filter(|_| !is_start);
        let mut tool = known.unwrap_or_else(|| self.tool(&id, &name, &message["args"]));
        let is_end = message["type"] == "tool_execution_end";
        let result = if is_end {
            &message["result"]
        } else {
            &message["partialResult"]
        };
        let text: Vec<_> = result["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|block| string(block, "text"))
            .collect();
        // A finished read repeats the whole file.
        if !text.is_empty() && tool.kind != ToolKind::Read {
            tool.output = Some(clean(&text.join("\n")));
        }
        if is_end && tool.status != ToolStatus::Declined {
            tool.status = if message["isError"] == true {
                ToolStatus::Failed
            } else {
                ToolStatus::Done
            };
        }
        self.tools.insert(id, tool.clone());
        out.emit(Event::Tool { tool });
    }

    fn tool(&self, id: &str, name: &str, input: &Value) -> Tool {
        let kind = match name {
            "bash" => ToolKind::Command,
            "edit" | "write" => ToolKind::Edit,
            "read" => ToolKind::Read,
            "grep" | "find" | "ls" => ToolKind::Search,
            _ => ToolKind::Other,
        };
        let subject = match kind {
            ToolKind::Command => string(input, "command"),
            ToolKind::Search => string(input, "pattern").or_else(|| string(input, "path")),
            ToolKind::Other => self.server_tool(name),
            _ => string(input, "path"),
        };
        Tool {
            id: id.to_owned(),
            kind,
            subject: subject.unwrap_or_else(|| name.to_owned()),
            diffs: edits(name, input),
            ..Tool::default()
        }
    }

    /// Names a call of an MCP server's tool the way every CLI's shows.
    fn server_tool(&self, name: &str) -> Option<String> {
        let own = self.own_tools.as_ref().and_then(|tools| tools.title(name));
        own.or_else(|| {
            let (server, tool) = name.strip_prefix("mcp__")?.split_once("__")?;
            Some(format!("{server} · {tool}"))
        })
    }

    /// Whether a path the agent named is in a folder it may work in, or in one
    /// it may only read.
    fn is_inside(&self, path: &str, to_read: bool) -> bool {
        if leads_elsewhere(path) {
            return false;
        }
        let uploads = to_read.then_some(&self.uploads);
        real_path(&Path::new(&self.folders[0]).join(path)).is_some_and(|path| {
            self.folders
                .iter()
                .chain(uploads)
                .filter_map(|folder| real_path(Path::new(folder)))
                .any(|folder| path.starts_with(folder))
        })
    }

    /// Why a call needs an answer even with full access.
    fn risk(&self, tool: &Tool, name: &str, input: &Value) -> Option<Reason> {
        let path = input["path"].as_str();
        // The guard knows the home folder, and nothing else that isn't plain.
        if path.is_some_and(|path| leads_elsewhere(path) && !path.starts_with('~')) {
            return Some("rcode can't tell which file this is.");
        }
        match tool.kind {
            ToolKind::Command => match input["command"].as_str() {
                Some(command) => self.guard.command(command, None),
                None => Some("rcode can't tell what this command does."),
            },
            ToolKind::Edit => match path {
                Some(path) => self.guard.write(path),
                None => Some("rcode can't tell which files this changes."),
            },
            ToolKind::Read | ToolKind::Search => path.and_then(|path| self.guard.read(path)),
            _ => self.guard.tool(name, input),
        }
    }

    /// Decides about a call, or passes it on to the person.
    fn ask(&mut self, id: String, call: &Value, out: &mut Output) {
        let name = call["name"].as_str().unwrap_or_default();
        let input = &call["input"];
        let tool_id = string(call, "id").unwrap_or_default();
        // Never what is known by its id, which can be an earlier call's.
        let tool = self.tool(&tool_id, name, input);
        self.requests
            .insert(id.clone(), Asked::Tool(tool_id.clone()));
        // Neither a plan nor an answer changes files.
        if self.settings.mode.is_some() && tool.kind == ToolKind::Edit {
            self.answer(&id, false, out);
            return;
        }
        let access = self.settings.access;
        let path = input["path"].as_str();
        let own = self
            .own_tools
            .as_ref()
            .filter(|_| name.starts_with("mcp__"))
            .and_then(|tools| tools.allows(access, name));
        let risk = (access == Access::Full && own.is_none())
            .then(|| self.risk(&tool, name, input))
            .flatten();
        let allowed = match tool.kind {
            _ if own == Some(true) => true,
            // Its script runs in a sandbox, and asks for every tool it calls.
            ToolKind::Other if name == "codemode" => true,
            _ if access == Access::Full => risk.is_none(),
            ToolKind::Read => path.is_some_and(|path| self.is_inside(path, true)),
            ToolKind::Search => path.is_none_or(|path| self.is_inside(path, true)),
            ToolKind::Edit if access == Access::Edits => {
                path.is_some_and(|path| self.is_inside(path, false))
            }
            _ => false,
        };
        if allowed {
            self.answer(&id, true, out);
            return;
        }
        let subject = match tool.kind {
            ToolKind::Other => with_input(tool.subject, input),
            _ => tool.subject,
        };
        out.emit(Event::Permission {
            request: Permission {
                id,
                tool_id: Some(tool_id),
                kind: tool.kind,
                subject,
                reason: risk.map(str::to_owned),
                diffs: tool.diffs,
                can_always_allow: false,
            },
        });
    }

    fn answer(&mut self, id: &str, allows: bool, out: &mut Output) {
        let Some(asked) = self.requests.remove(id) else {
            return;
        };
        if let Asked::Tool(tool) = &asked
            && !allows
            && let Some(tool) = self.tools.get_mut(tool)
        {
            tool.status = ToolStatus::Declined;
        }
        let value = if allows { "allow" } else { "deny" };
        out.send(json!({"type": "extension_ui_response", "id": id, "value": value}));
    }

    /// A dialog of an extension: a call to decide about, or a question of one
    /// the person has.
    fn dialog(&mut self, message: &Value, out: &mut Output) {
        let Some(id) = string(message, "id") else {
            return;
        };
        let title = string(message, "title").unwrap_or_default();
        let call = serde_json::from_str::<Value>(&title).ok();
        if let Some(call) = call.filter(|call| call["rcode"] == "tool_call") {
            self.ask(id, &call, out);
            return;
        }
        let option = |label: &str| QuestionOption {
            label: label.to_owned(),
            description: String::new(),
        };
        let (asked, options) = match message["method"].as_str() {
            Some("select") => {
                let options = message["options"].as_array().into_iter().flatten();
                let options = options.filter_map(Value::as_str).map(option);
                (Asked::Text, options.collect())
            }
            Some("confirm") => (Asked::Confirm, ["Yes", "No"].map(option).to_vec()),
            Some("input" | "editor") => (Asked::Text, Vec::new()),
            // The rest don't wait for an answer.
            _ => return,
        };
        self.requests.insert(id.clone(), asked);
        out.emit(Event::Question {
            questions: vec![Question {
                id: id.clone(),
                text: string(message, "message").unwrap_or_else(|| title.clone()),
                header: title,
                options,
                multiple: false,
            }],
            id,
        });
    }
}

/// Whether Pi reads a path as more than a place in its folder: it opens `~` as
/// the home folder and `file://` as an address, and some versions drop an `@`.
fn leads_elsewhere(path: &str) -> bool {
    path.starts_with(['~', '@']) || path.starts_with("file:")
}

/// What a call changes, for the ones that say. Whether a file written whole
/// was there before isn't known.
fn edits(name: &str, input: &Value) -> Vec<FileDiff> {
    let Some(path) = input["path"].as_str() else {
        return Vec::new();
    };
    if name == "write" {
        let content = input["content"].as_str().unwrap_or_default();
        return vec![FileDiff::between(path, "", content).without_starts()];
    }
    if name != "edit" {
        return Vec::new();
    }
    let edits = match input["edits"].as_array() {
        Some(edits) => edits.iter().collect(),
        None => vec![input],
    };
    let mut lines = Vec::new();
    for edit in edits {
        let [Some(old), Some(new)] = ["oldText", "newText"].map(|key| edit[key].as_str()) else {
            continue;
        };
        if !lines.is_empty() {
            lines.push("@@".to_owned());
        }
        lines.extend(FileDiff::between(path, old, new).lines);
    }
    if lines.is_empty() {
        return Vec::new();
    }
    vec![FileDiff::from_lines(path, lines)]
}

impl Adapter for Pi {
    fn open(&mut self, out: &mut Output) {
        out.send(json!({"id": OPEN, "type": "get_state"}));
        out.send(json!({"id": COMMANDS, "type": "get_commands"}));
        self.set_up(&self.settings.clone());
    }

    fn receive(&mut self, message: &Value, out: &mut Output) {
        match message["type"].as_str() {
            Some("response") => self.response(message, out),
            Some("extension_ui_request") => self.dialog(message, out),
            // Before a message it only replays, and an extension can start one.
            _ if !self.is_working => {}
            Some("message_start") if message["message"]["role"] == "assistant" => {
                self.message += 1;
            }
            Some("message_update") => self.update(&message["assistantMessageEvent"], out),
            Some("message_end") if message["message"]["role"] == "assistant" => {
                let reply = &message["message"];
                self.error = (reply["stopReason"] == "error").then(|| {
                    string(reply, "errorMessage").unwrap_or_else(|| "The model failed.".into())
                });
                out.send(json!({"id": CONTEXT, "type": "get_session_stats"}));
            }
            Some("tool_execution_start" | "tool_execution_update" | "tool_execution_end") => {
                self.call(message, out);
            }
            // It retries and compacts by itself, and only this ends the turn.
            Some("agent_settled") => {
                if message["aborted"] == true || self.is_stopping {
                    self.end(Outcome::Interrupted, None, out);
                } else if let Some(error) = self.error.take() {
                    self.end(Outcome::Failed, Some(error), out);
                } else {
                    self.end(Outcome::Completed, None, out);
                }
            }
            _ => {}
        }
    }

    fn send_turn(&mut self, turn: Turn, out: &mut Output) {
        self.set_up(&turn.settings);
        self.waiting = Some(turn);
        self.advance(out);
    }

    fn interrupt(&mut self, out: &mut Output) {
        if self.waiting.is_some() {
            self.end(Outcome::Interrupted, None, out);
        } else if self.is_working {
            self.is_stopping = true;
            out.send(json!({"type": "abort"}));
            for (id, _) in self.requests.drain() {
                out.send(json!({"type": "extension_ui_response", "id": id, "cancelled": true}));
                out.emit(Event::RequestClosed { id });
            }
        }
    }

    fn respond(&mut self, id: &str, answer: Answer, out: &mut Output) {
        let Some(asked) = self.requests.get(id) else {
            return;
        };
        if matches!(asked, Asked::Tool(_)) {
            let allows = matches!(answer, Answer::Allow | Answer::AlwaysAllow);
            self.answer(id, allows, out);
        } else {
            let given = match &answer {
                Answer::Answers { answers } => answers.get(id).and_then(|given| given.first()),
                _ => None,
            };
            let mut reply = json!({"type": "extension_ui_response", "id": id});
            match (given, asked) {
                (None, _) => reply["cancelled"] = json!(true),
                (Some(given), Asked::Confirm) => reply["confirmed"] = json!(given == "Yes"),
                (Some(given), _) => reply["value"] = json!(given),
            }
            out.send(reply);
            self.requests.remove(id);
        }
        out.emit(Event::RequestClosed { id: id.to_owned() });
    }

    fn needs_restart(&self, _settings: &Settings) -> bool {
        self.broken
    }

    /// Once it opened, a failure is about the message: a wrong key, or being
    /// offline.
    fn keeps_conversation(&self) -> bool {
        self.open
    }

    fn is_busy(&self) -> bool {
        self.is_working || self.waiting.is_some()
    }

    fn native_id(&self) -> Option<&str> {
        self.session.as_deref()
    }
}
