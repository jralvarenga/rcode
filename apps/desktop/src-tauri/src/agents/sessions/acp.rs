//! The Agent Client Protocol, for Grok Build, Antigravity and Gemini.
use super::{
    super::{
        ProviderId,
        locate::Flavor,
        tools::{self, ToolAccess},
    },
    adapter::{Adapter, Output},
    diff::{Change, FileDiff},
    event::{
        Access, Answer, Event, Mode, Outcome, Permission, PlanStep, Segment, Settings, StepStatus,
        Tool, ToolKind, ToolStatus, Turn,
    },
    risk::{Guard, Reason},
    servers::{acp_servers, http_server},
    text::{clean, count, is_usage_limit, string, suggestion, with_input},
};
use crate::mcp::Launch;
use serde_json::{Value, json};
pub mod replay;

use std::{
    collections::HashMap,
    path::{Component, Path, PathBuf},
};

const INITIALIZE: u64 = 1;
const OPEN_SESSION: u64 = 2;
const AUTH_REQUIRED: i64 = -32000;

/// How a CLI is told which model to run.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ModelSwitch {
    /// Only when it starts, with `--model`.
    Launch,
    Method,
    ConfigOption,
}

pub struct Acp {
    /// Where it may work. It starts in the first.
    folders: Vec<String>,
    guard: Guard,
    switch: ModelSwitch,
    settings: Settings,
    applied: (Option<String>, Option<String>),
    /// The session's own modes, and the one it's in.
    modes: Vec<String>,
    native_mode: Option<String>,
    /// Calls whose plan was shown. A CLI can ask about one plan twice.
    plans: Vec<String>,
    session: Option<String>,
    resume: bool,
    open: bool,
    broken: bool,
    queued: Option<Turn>,
    prompt: Option<u64>,
    model_request: Option<u64>,
    next_id: u64,
    /// Text has no id here, so a change of kind starts a new part.
    part: (char, u64),
    tools: HashMap<String, Tool>,
    inputs: HashMap<String, Value>,
    /// Every file each call named.
    paths: HashMap<String, Vec<String>>,
    requests: HashMap<String, Value>,
    /// Subagents in sessions of their own, by session: the call that started
    /// each, and the message it is writing.
    subagents: HashMap<String, Subagent>,
    /// The call each subagent session belongs to, when a call named it.
    calls: HashMap<String, String>,
    subagent_texts: u64,
    /// Whether it offers what the person may write next.
    suggests: bool,
    /// A suggestion that came before the reply ended, shown once it has.
    suggestion: Option<String>,
    /// rcode's own tools, when it may use them.
    own_tools: Option<ToolAccess>,
    /// The MCP servers of Settings, and the token that reaches them.
    servers: (Vec<Launch>, String),
}

struct Subagent {
    tool: Tool,
    message: Option<(String, String)>,
}

/// How a CLI is given more folders than the one it starts in.
pub struct FolderFlag {
    pub name: &'static str,
    /// What prints the flag, if this version has it.
    pub help: &'static [&'static str],
    /// Whether it goes before the other arguments.
    pub goes_first: bool,
}

pub fn folder_flag(provider: ProviderId) -> FolderFlag {
    match provider {
        ProviderId::Antigravity => FolderFlag {
            name: "--add-dir",
            help: &["acp", "--help"],
            goes_first: false,
        },
        ProviderId::Gemini => FolderFlag {
            name: "--include-directories",
            help: &["--help"],
            goes_first: true,
        },
        _ => FolderFlag {
            name: "--add-dir",
            help: &["--help"],
            goes_first: true,
        },
    }
}

/// The CLI's arguments, with the model for the one that needs it up front.
pub fn arguments(flavor: Flavor, handshake: &[&str], settings: &Settings) -> Vec<String> {
    let mut args = Vec::new();
    if flavor == Flavor::LegacyAgent
        && let Some(model) = &settings.model
    {
        args.extend(["--model".into(), model.clone()]);
    }
    args.extend(handshake.iter().map(|arg| (*arg).to_owned()));
    args
}

impl Acp {
    pub fn new(
        provider: ProviderId,
        flavor: Flavor,
        folders: Vec<String>,
        settings: Settings,
        resume: Option<String>,
    ) -> Self {
        Self {
            guard: Guard::new(&folders),
            folders,
            switch: match (provider, flavor) {
                (_, Flavor::LegacyAgent) => ModelSwitch::Launch,
                (ProviderId::Antigravity, _) => ModelSwitch::ConfigOption,
                _ => ModelSwitch::Method,
            },
            settings,
            applied: (None, None),
            modes: Vec::new(),
            native_mode: None,
            plans: Vec::new(),
            resume: resume.is_some(),
            session: resume,
            open: false,
            broken: false,
            queued: None,
            prompt: None,
            model_request: None,
            next_id: OPEN_SESSION,
            part: (' ', 0),
            tools: HashMap::new(),
            inputs: HashMap::new(),
            paths: HashMap::new(),
            requests: HashMap::new(),
            subagents: HashMap::new(),
            calls: HashMap::new(),
            subagent_texts: 0,
            suggests: false,
            suggestion: None,
            own_tools: None,
            servers: Default::default(),
        }
    }

    /// Connects its session to rcode's own tools, if it can reach a server
    /// over HTTP.
    pub fn with_tools(mut self, tools: ToolAccess) -> Self {
        self.own_tools = Some(tools);
        self
    }

    /// Connects its session to the MCP servers of Settings.
    pub fn with_servers(mut self, servers: Vec<Launch>, token: String) -> Self {
        self.servers = (servers, token);
        self
    }

    /// Says rcode shows the CLI's predictions of the next message, through
    /// ACP's unstable `session.promptSuggestions` capability.
    pub fn suggesting(mut self) -> Self {
        self.suggests = true;
        self
    }

    /// Each update replaces the list, so one with nothing to offer takes the
    /// last back. Accepting only writes text, so only text is offered.
    fn suggest(&mut self, suggestions: &Value, out: &mut Output) {
        let text = suggestions
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|item| {
                let blocks = item["prompt"].as_array()?;
                blocks
                    .iter()
                    .map(|block| {
                        (block["type"] == "text")
                            .then(|| block["text"].as_str())
                            .flatten()
                    })
                    .collect::<Option<String>>()
            })
            .find_map(|text| suggestion(&text))
            .unwrap_or_default();
        if self.prompt.is_some() {
            self.suggestion = Some(text);
        } else {
            out.emit(Event::Suggestion { text });
        }
    }

    fn request(&mut self, method: &str, params: Value, out: &mut Output) -> u64 {
        self.next_id += 1;
        out.send(json!({
            "jsonrpc": "2.0", "id": self.next_id, "method": method, "params": params,
        }));
        self.next_id
    }

    fn select_model(&mut self, settings: &Settings, out: &mut Output) {
        let wanted = (settings.model.clone(), settings.effort.clone());
        self.settings = settings.clone();
        let Some(model) = &settings.model else { return };
        if self.switch == ModelSwitch::Launch || wanted == self.applied {
            return;
        }
        let id = if self.switch == ModelSwitch::ConfigOption {
            let params = json!({"sessionId": self.session, "configId": "model", "value": model});
            self.request("session/set_config_option", params, out)
        } else {
            let mut params = json!({"sessionId": self.session, "modelId": model});
            if let Some(effort) = &settings.effort {
                params["_meta"] = json!({"reasoningEffort": effort});
            }
            self.request("session/set_model", params, out)
        };
        self.model_request = Some(id);
        self.applied = wanted;
    }

    /// Puts the session in the CLI's own mode for the message, when it has
    /// one, and back in its first for work.
    fn select_mode(&mut self, mode: Option<Mode>, out: &mut Output) {
        let wanted = match mode {
            Some(Mode::Plan) => self.modes.iter().find(|id| *id == "plan"),
            Some(Mode::Ask) => self.modes.iter().find(|id| *id == "ask"),
            None => None,
        };
        // Only what rcode changed is put back.
        let is_changed = matches!(self.native_mode.as_deref(), Some("plan" | "ask"));
        let wanted = wanted.or_else(|| {
            let is_work = |id: &&String| !matches!(id.as_str(), "plan" | "ask");
            self.modes.iter().find(is_work).filter(|_| is_changed)
        });
        let Some(wanted) = wanted
            .filter(|id| self.native_mode.as_ref() != Some(*id))
            .cloned()
        else {
            return;
        };
        let params = json!({"sessionId": self.session, "modeId": wanted});
        self.request("session/set_mode", params, out);
        self.native_mode = Some(wanted);
    }

    /// Shows the plan a CLI asks about. Refusing the request leaves the plan
    /// where it is and ends the turn, so the next message decides.
    fn plan(&mut self, params: &Value, out: &mut Output) {
        let text = string(params, "plan").or_else(|| {
            let text = string(params, "planContent")?;
            // Its properties are for the CLI.
            let body = text
                .strip_prefix("---\n")
                .and_then(|rest| rest.split_once("\n---\n"))
                .map(|(_, body)| body.trim_start().to_owned());
            body.or(Some(text))
        });
        let Some(delta) = text.filter(|text| !text.trim().is_empty()) else {
            return;
        };
        let id =
            string(params, "toolCallId").unwrap_or_else(|| format!("plan-{}", self.plans.len()));
        if !self.plans.contains(&id) {
            self.plans.push(id.clone());
            self.part.0 = ' ';
            out.emit(Event::PlanDocument { id, delta });
        }
    }

    fn start(&mut self, turn: &Turn, out: &mut Output) {
        self.select_model(&turn.settings, out);
        self.select_mode(turn.settings.mode, out);
        let mut prompt: Vec<_> = turn
            .attachments
            .iter()
            .filter_map(|file| {
                let (mime, data) = file.image.as_ref()?;
                Some(json!({"type": "image", "mimeType": mime, "data": data}))
            })
            .collect();
        let text = turn.command.as_ref().map_or_else(
            || turn.prompt(),
            |command| {
                let context = turn.prompt();
                if context.is_empty() {
                    command.clone()
                } else {
                    format!("{command}\n\n{context}")
                }
            },
        );
        prompt.push(json!({"type": "text", "text": text}));
        let params = json!({"sessionId": self.session, "prompt": prompt});
        self.suggestion = None;
        self.prompt = Some(self.request("session/prompt", params, out));
        out.emit(Event::TurnStarted);
    }

    fn end(&mut self, outcome: Outcome, message: Option<String>, out: &mut Output) {
        self.prompt = None;
        self.queued = None;
        self.requests.clear();
        self.tools.clear();
        self.inputs.clear();
        self.paths.clear();
        self.part = (' ', self.part.1);
        let suggestion = self.suggestion.take();
        let is_completed = outcome == Outcome::Completed;
        if outcome == Outcome::Failed && message.as_deref().is_some_and(is_usage_limit) {
            out.emit(Event::LimitReached {
                resets_at: None,
                window_minutes: None,
            });
        }
        out.emit(Event::TurnEnded { outcome, message });
        if let Some(text) = suggestion.filter(|_| is_completed) {
            out.emit(Event::Suggestion { text });
        }
    }

    fn response(&mut self, id: u64, message: &Value, out: &mut Output) {
        let error = message.get("error").map(|error| {
            if error["code"] == AUTH_REQUIRED {
                return "This CLI isn't signed in. Sign in from Settings, then try again.".into();
            }
            string(&error["data"], "message")
                .or_else(|| string(error, "message"))
                .unwrap_or_else(|| "The CLI refused the request.".into())
        });
        let result = &message["result"];
        match id {
            INITIALIZE if error.is_none() => {
                let has_http = result["agentCapabilities"]["mcpCapabilities"]["http"] == true;
                if !has_http {
                    self.own_tools = None;
                }
                let (launches, token) = &self.servers;
                let mut servers = acp_servers(launches, token, has_http);
                if let Some(ToolAccess { url, token, .. }) = &self.own_tools {
                    servers.push(http_server(tools::SERVER, url, token));
                }
                let mut params = json!({"cwd": self.folders[0], "mcpServers": servers});
                let method = if self.resume {
                    params["sessionId"] = json!(self.session);
                    "session/load"
                } else {
                    "session/new"
                };
                out.send(json!({
                    "jsonrpc": "2.0", "id": OPEN_SESSION, "method": method, "params": params,
                }));
            }
            OPEN_SESSION if error.is_none() => {
                self.open = true;
                if let Some(session) = string(result, "sessionId") {
                    self.session = Some(session);
                }
                let modes = &result["modes"];
                self.modes = modes["availableModes"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|mode| string(mode, "id"))
                    .collect();
                self.native_mode = string(modes, "currentModeId");
                if let Some(native_id) = self.session.clone() {
                    out.emit(Event::Ready { native_id });
                }
                match self.queued.take() {
                    Some(turn) => self.start(&turn, out),
                    None => self.select_model(&self.settings.clone(), out),
                }
            }
            INITIALIZE | OPEN_SESSION => {
                self.broken = true;
                if self.queued.is_some() {
                    self.end(Outcome::Failed, error, out);
                }
            }
            _ if Some(id) == self.prompt => match (error, result["stopReason"].as_str()) {
                (Some(error), _) => self.end(Outcome::Failed, Some(error), out),
                (None, Some("cancelled")) => self.end(Outcome::Interrupted, None, out),
                (None, Some("refusal")) => {
                    let message = "The model declined to answer.".to_owned();
                    self.end(Outcome::Failed, Some(message), out);
                }
                _ => self.end(Outcome::Completed, None, out),
            },
            _ if Some(id) == self.model_request => {
                if let Some(error) = error {
                    let model = self.applied.0.take().unwrap_or_default();
                    out.emit(Event::Notice {
                        message: format!(
                            "Couldn't switch to {model}, so it kept its model. {error}"
                        ),
                    });
                }
            }
            _ => {}
        }
    }

    /// A subagent started in a session of its own, or changed state: ACP's
    /// own `subagent_update`, or Cursor's `subagent_spawned` and
    /// `subagent_state_update`.
    /// `origin` is the subagent session it came from, for one a subagent
    /// started.
    fn spawned(&mut self, origin: Option<&str>, update: &Value, out: &mut Output) {
        let is_standard = update["sessionUpdate"] == "subagent_update";
        let session = if is_standard {
            string(update, "sessionId")
        } else {
            string(update, "subagentSessionId")
        };
        let Some(session) = session else {
            return;
        };
        // A subagent's calls are known by its session too.
        let call = string(&update["_meta"]["cursor"], "toolCallId")
            .or_else(|| string(update, "toolCallId"))
            .map(|id| origin.map_or_else(|| id.clone(), |origin| format!("{origin}/{id}")))
            .or_else(|| self.calls.get(&session).cloned());
        let parent_id = origin
            .and_then(|origin| self.subagents.get(origin))
            .map(|subagent| subagent.tool.id.clone());
        let is_new = !self.subagents.contains_key(&session);
        let subagent = self.subagents.entry(session.clone()).or_insert_with(|| {
            // The call that started it, when it was reported.
            let tool = call
                .as_ref()
                .and_then(|id| self.tools.get(id))
                .cloned()
                .unwrap_or_else(|| Tool {
                    id: call.clone().unwrap_or_else(|| session.clone()),
                    parent_id,
                    ..Tool::default()
                });
            Subagent {
                tool,
                message: None,
            }
        });
        let tool = &mut subagent.tool;
        tool.kind = ToolKind::Agent;
        let task = string(update, "task").or_else(|| string(update, "title"));
        if let Some(task) = task.filter(|_| tool.subject.is_empty()) {
            tool.subject = task;
        }
        if tool.prompt.is_none() {
            tool.prompt = string(update, "description");
        }
        if tool.agent.is_none() {
            tool.agent = string(update, "name").filter(|name| name != "general-purpose");
        }
        let state = &update["state"];
        tool.status = match (state.as_str(), state["state"].as_str()) {
            (Some("completed"), _) => ToolStatus::Done,
            (Some("failed" | "cancelled" | "disconnected"), _) => ToolStatus::Failed,
            // ACP's own: idle after a turn that ended well, or not.
            // No reason only means none was given.
            (_, Some("idle")) => match state["stopReason"].as_str() {
                Some("cancelled" | "refusal" | "error") => ToolStatus::Failed,
                _ => ToolStatus::Done,
            },
            (_, Some("running" | "requires_action")) => ToolStatus::Running,
            // Its updates are patches: no state, or an unknown one, keeps it.
            _ if is_new || !is_standard => ToolStatus::Running,
            _ => tool.status,
        };
        let tool = tool.clone();
        self.tools.insert(tool.id.clone(), tool.clone());
        out.emit(Event::Tool { tool });
    }

    /// What a subagent's own session reported, shown inside its call.
    fn subagent(&mut self, session: &str, update: &Value, out: &mut Output) {
        let Some(subagent) = self.subagents.get_mut(session) else {
            return;
        };
        let parent_id = subagent.tool.id.clone();
        match update["sessionUpdate"].as_str() {
            Some("agent_message_chunk") => {
                let delta = string(&update["content"], "text").unwrap_or_default();
                let (id, text) = subagent.message.get_or_insert_with(|| {
                    self.subagent_texts += 1;
                    (format!("s{}", self.subagent_texts), String::new())
                });
                text.push_str(&delta);
                out.emit(Event::SubagentText {
                    id: id.clone(),
                    parent_id,
                    text: text.clone(),
                });
            }
            Some("tool_call" | "tool_call_update") => {
                subagent.message = None;
                let Some(id) = string(update, "toolCallId") else {
                    return;
                };
                // Two subagents can number their calls the same.
                let id = format!("{session}/{id}");
                let contents = update["content"].as_array().map_or(&[][..], Vec::as_slice);
                for content in contents
                    .iter()
                    .filter(|content| content["type"] == "session")
                {
                    if let Some(child) = string(content, "sessionId") {
                        self.calls.insert(child, id.clone());
                    }
                }
                // Its permission requests are read the same as the agent's.
                self.note_paths(&id, update);
                if !update["rawInput"].is_null() {
                    self.inputs.insert(id.clone(), update["rawInput"].clone());
                }
                let tool = self.tools.entry(id.clone()).or_insert_with(|| Tool {
                    id,
                    parent_id: Some(parent_id),
                    ..Tool::default()
                });
                merge(tool, update);
                out.emit(Event::Tool { tool: tool.clone() });
            }
            Some("subagent_spawned" | "subagent_state_update" | "subagent_update") => {
                self.spawned(Some(session), update, out);
            }
            _ => subagent.message = None,
        }
    }

    /// Whether an update between prompts is about a subagent rcode follows.
    /// Before any, a session that loads replays what the UI already has.
    fn follows(&self, update: &Value) -> bool {
        let session = string(update, "subagentSessionId").or_else(|| {
            (update["sessionUpdate"] == "subagent_update")
                .then(|| string(update, "sessionId"))
                .flatten()
        });
        session.is_some_and(|session| self.subagents.contains_key(&session))
    }

    fn part(&mut self, kind: char) -> String {
        if self.part.0 != kind {
            self.part = (kind, self.part.1 + 1);
        }
        format!("{kind}{}", self.part.1)
    }

    fn update(&mut self, update: &Value, out: &mut Output) {
        let delta = || string(&update["content"], "text").unwrap_or_default();
        match update["sessionUpdate"].as_str() {
            Some("available_commands_update") => {
                let commands = update["availableCommands"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|command| {
                        Some(super::event::CommandOption {
                            name: string(command, "name")?,
                            description: string(command, "description").unwrap_or_default(),
                        })
                    })
                    .collect();
                out.emit(Event::Commands { commands });
            }
            Some("agent_message_chunk") => {
                let id = self.part('t');
                out.emit(Event::Text { id, delta: delta() });
            }
            Some("agent_thought_chunk") => {
                let id = self.part('r');
                out.emit(Event::Thinking { id, delta: delta() });
            }
            Some("tool_call" | "tool_call_update") => {
                self.part.0 = ' ';
                let Some(id) = string(update, "toolCallId") else {
                    return;
                };
                self.note_paths(&id, update);
                if !update["rawInput"].is_null() {
                    self.inputs.insert(id.clone(), update["rawInput"].clone());
                }
                // A call can name the subagent session it started.
                let contents = update["content"].as_array().map_or(&[][..], Vec::as_slice);
                for content in contents
                    .iter()
                    .filter(|content| content["type"] == "session")
                {
                    if let Some(session) = string(content, "sessionId") {
                        self.calls.insert(session, id.clone());
                    }
                }
                let tool = self.tools.entry(id.clone()).or_insert_with(|| Tool {
                    id: id.clone(),
                    ..Tool::default()
                });
                merge(tool, update);
                // The plan itself is shown instead.
                if tool.subject == "CreatePlan" {
                    return;
                }
                // The call ends before the subagent it started, which says
                // itself when it's done.
                let is_working = self.subagents.values().any(|subagent| {
                    subagent.tool.id == id && subagent.tool.status == ToolStatus::Running
                });
                if is_working {
                    tool.status = ToolStatus::Running;
                }
                let mut tool = tool.clone();
                self.title_mcp(&mut tool, self.inputs.get(&id).unwrap_or(&Value::Null));
                out.emit(Event::Tool { tool });
            }
            Some("subagent_spawned" | "subagent_state_update" | "subagent_update") => {
                self.spawned(None, update, out);
            }
            Some("current_mode_update") => {
                self.native_mode = string(update, "currentModeId");
            }
            Some("plan") => {
                let entries = update["entries"].as_array().map_or(&[][..], Vec::as_slice);
                out.emit(Event::Plan {
                    steps: entries
                        .iter()
                        .map(|entry| PlanStep {
                            text: string(entry, "content").unwrap_or_default(),
                            status: StepStatus::parse(entry["status"].as_str()),
                        })
                        .collect(),
                    explanation: None,
                });
            }
            Some("usage_update") => {
                let (used_tokens, max_tokens) = (count(&update["used"]), count(&update["size"]));
                if max_tokens > 0 {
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
            _ => {}
        }
    }

    fn ask(&mut self, message: &Value, out: &mut Output) {
        if message["method"] != "session/request_permission" {
            if matches!(
                message["method"].as_str(),
                Some("cursor/create_plan" | "_x.ai/exit_plan_mode")
            ) {
                self.plan(&message["params"], out);
            }
            out.send(json!({
                "jsonrpc": "2.0", "id": message["id"],
                "error": {"code": -32601, "message": "rcode doesn't support this request"},
            }));
            return;
        }
        let params = &message["params"];
        let call = &params["toolCall"];
        let tool_id = string(call, "toolCallId").map(|id| match params["sessionId"].as_str() {
            Some(session) if self.subagents.contains_key(session) => format!("{session}/{id}"),
            _ => id,
        });
        let mut tool = tool_id
            .as_ref()
            .and_then(|id| self.tools.get(id).cloned())
            .unwrap_or_default();
        merge(&mut tool, call);
        if let Some(id) = &tool_id {
            self.note_paths(id, call);
        }
        // Some CLIs send the command in a tool update and omit it from the
        // permission request. Use the structured input from that same call.
        let input = call
            .get("rawInput")
            .filter(|input| !input.is_null())
            .or_else(|| tool_id.as_ref().and_then(|id| self.inputs.get(id)))
            .unwrap_or(&Value::Null);
        if tool.kind == ToolKind::Command
            && let Some(command) = input["command"].as_str()
        {
            tool.subject = command.to_owned();
        }
        let in_folders = tool_id.as_ref().is_some_and(|id| self.stays_in_folders(id));
        let id = message["id"].to_string();
        self.requests.insert(id.clone(), message.clone());
        // Neither a plan nor an answer changes files.
        if self.settings.mode.is_some() && tool.kind == ToolKind::Edit {
            self.answer(&id, &["reject_once", "reject_always"], out);
            return;
        }
        let is_full = self.settings.access == Access::Full;
        let risk = is_full
            .then(|| self.risk(&tool, tool_id.as_deref(), input))
            .flatten();
        let own = self.own_tools.as_ref().and_then(|tools| {
            let name = mcp_name(&tool, input)?;
            tools.allows(self.settings.access, name)
        });
        self.title_mcp(&mut tool, input);
        // What rcode's own tools start is asked about on its own.
        let risk = risk.filter(|_| own.is_none());
        let allowed = match self.settings.access {
            _ if own == Some(true) => true,
            Access::Full => risk.is_none(),
            Access::Edits => tool.kind == ToolKind::Edit && in_folders,
            Access::Ask => false,
        };
        if allowed {
            let kinds: &[&str] = if is_full {
                &["allow_once"]
            } else {
                &["allow_once", "allow_always"]
            };
            self.answer(&id, kinds, out);
            return;
        }
        let subject = match tool.kind {
            ToolKind::Other => with_input(tool.subject, input),
            _ => tool.subject,
        };
        out.emit(Event::Permission {
            request: Permission {
                id,
                tool_id,
                kind: tool.kind,
                subject,
                reason: risk.map(str::to_owned),
                diffs: tool.diffs,
                can_always_allow: !is_full && option(params, "allow_always").is_some(),
            },
        });
    }

    /// Names a call of an MCP server's tool the way every CLI's shows.
    fn title_mcp(&self, tool: &mut Tool, input: &Value) {
        let Some(name) = mcp_name(tool, input) else {
            return;
        };
        let own = self.own_tools.as_ref().and_then(|tools| tools.title(name));
        let title = own.or_else(|| {
            let name = name.strip_prefix("mcp__").unwrap_or(name);
            let (server, action) = name.split_once("__")?;
            Some(format!("{server} · {action}"))
        });
        if let Some(title) = title {
            tool.subject = title;
        }
    }

    /// Why a call needs an answer even with full access.
    fn risk(&self, tool: &Tool, id: Option<&str>, input: &Value) -> Option<Reason> {
        let paths = id.and_then(|id| self.paths.get(id));
        let paths = paths.map_or(&[][..], Vec::as_slice);
        let deletes = ["Delete ", "Move "]
            .iter()
            .any(|verb| tool.subject.starts_with(verb));
        match tool.kind {
            ToolKind::Command => input["command"]
                .as_str()
                .filter(|command| !command.trim().is_empty())
                .map_or(
                    Some("rcode can't tell what this command does."),
                    |command| self.guard.command(command, input["cwd"].as_str()),
                ),
            ToolKind::Edit if paths.is_empty() => {
                Some("rcode can't tell which files this changes.")
            }
            ToolKind::Edit => tool
                .diffs
                .iter()
                .filter(|diff| diff.change == Change::Deleted)
                .find_map(|diff| self.guard.delete(&diff.path))
                .or_else(|| paths.iter().find_map(|path| self.guard.write(path))),
            ToolKind::Read | ToolKind::Search => {
                paths.iter().find_map(|path| self.guard.read(path))
            }
            ToolKind::Other if deletes && !paths.is_empty() => {
                paths.iter().find_map(|path| self.guard.delete(path))
            }
            // An address or a task says nothing about what is at risk.
            ToolKind::Web | ToolKind::Agent => None,
            ToolKind::Other => self.guard.tool(&tool.subject, input),
        }
    }

    fn note_paths(&mut self, id: &str, update: &Value) {
        let list = |key: &str| update[key].as_array().map_or(&[][..], Vec::as_slice);
        let paths = list("locations")
            .iter()
            .chain(list("content"))
            .chain([&update["rawInput"]])
            .filter_map(|value| string(value, "path"));
        self.paths.entry(id.to_owned()).or_default().extend(paths);
    }

    /// Whether a call names its files, and all of them are in its folders.
    fn stays_in_folders(&self, id: &str) -> bool {
        let Some(paths) = self.paths.get(id) else {
            return false;
        };
        let cwd = Path::new(&self.folders[0]);
        let folders = self.folders.iter().map(Path::new);
        let folders: Vec<_> = folders.filter_map(real_path).collect();
        !paths.is_empty()
            && paths.iter().all(|path| {
                real_path(&cwd.join(path))
                    .is_some_and(|path| folders.iter().any(|folder| path.starts_with(folder)))
            })
    }

    /// Picks the first of these kinds of option the CLI offers.
    fn answer(&mut self, id: &str, kinds: &[&str], out: &mut Output) {
        let Some(message) = self.requests.remove(id) else {
            return;
        };
        let choice = kinds
            .iter()
            .find_map(|kind| option(&message["params"], kind));
        let outcome = choice.map_or_else(
            || json!({"outcome": "cancelled"}),
            |id| json!({"outcome": "selected", "optionId": id}),
        );
        out.send(json!({
            "jsonrpc": "2.0", "id": message["id"], "result": {"outcome": outcome},
        }));
    }
}

/// Where a path leads once its links are followed, even if its end doesn't
/// exist yet. `None` when that can't be known.
pub(super) fn real_path(path: &Path) -> Option<PathBuf> {
    if path.components().any(|part| part == Component::ParentDir) {
        return None;
    }
    if let Ok(real) = path.canonicalize() {
        return Some(real);
    }
    // Something is there, such as a link to a file that doesn't exist.
    if path.symlink_metadata().is_ok() {
        return None;
    }
    Some(real_path(path.parent()?)?.join(path.file_name()?))
}

fn option(params: &Value, kind: &str) -> Option<String> {
    let options = params["options"].as_array()?;
    let option = options.iter().find(|option| option["kind"] == kind)?;
    string(option, "optionId")
}

impl Adapter for Acp {
    fn open(&mut self, out: &mut Output) {
        let mut capabilities = json!({"subagents": {}, "_meta": {"subagents": true}});
        if self.suggests {
            capabilities["session"] = json!({"promptSuggestions": {}});
        }
        out.send(json!({
            "jsonrpc": "2.0", "id": INITIALIZE, "method": "initialize", "params": {
                "protocolVersion": 1,
                "clientCapabilities": capabilities,
                "clientInfo": {"name": "rcode", "version": env!("CARGO_PKG_VERSION")},
            },
        }));
    }

    fn receive(&mut self, message: &Value, out: &mut Output) {
        match (message["method"].as_str(), message.get("id")) {
            (Some(_), Some(_)) => self.ask(message, out),
            // Loading a session replays it. The UI already has it.
            (Some("session/update"), None) => {
                let params = &message["params"];
                let update = &params["update"];
                match params["sessionId"].as_str() {
                    // It can come before or after the prompt's answer.
                    Some(session)
                        if update["sessionUpdate"] == "prompt_suggestions_update"
                            && self.session.as_deref() == Some(session) =>
                    {
                        if self.suggests {
                            self.suggest(&update["suggestions"], out);
                        }
                    }
                    Some(session)
                        if update["sessionUpdate"] == "available_commands_update"
                            && self.session.as_deref().is_none_or(|id| id == session) =>
                    {
                        self.update(update, out);
                    }
                    // A subagent can go on after the prompt that started it.
                    Some(session) if self.subagents.contains_key(session) => {
                        self.subagent(session, update, out);
                    }
                    _ if self.prompt.is_some() || self.follows(update) => self.update(update, out),
                    _ => {}
                }
            }
            (None, Some(id)) => self.response(id.as_u64().unwrap_or_default(), message, out),
            _ => {}
        }
    }

    fn send_turn(&mut self, turn: Turn, out: &mut Output) {
        if self.open {
            self.start(&turn, out);
        } else {
            self.queued = Some(turn);
        }
    }

    fn interrupt(&mut self, out: &mut Output) {
        if self.queued.is_some() {
            self.end(Outcome::Interrupted, None, out);
        } else if self.prompt.is_some() {
            out.send(json!({
                "jsonrpc": "2.0", "method": "session/cancel",
                "params": {"sessionId": self.session},
            }));
            // The protocol wants every open request answered as cancelled.
            for id in self.requests.keys().cloned().collect::<Vec<_>>() {
                self.answer(&id, &[], out);
                out.emit(Event::RequestClosed { id });
            }
        }
    }

    fn respond(&mut self, id: &str, answer: Answer, out: &mut Output) {
        let kinds: &[&str] = match answer {
            Answer::Allow | Answer::AlwaysAllow if self.settings.access == Access::Full => {
                &["allow_once"]
            }
            Answer::Allow => &["allow_once", "allow_always"],
            Answer::AlwaysAllow => &["allow_always", "allow_once"],
            _ => &["reject_once", "reject_always"],
        };
        self.answer(id, kinds, out);
        out.emit(Event::RequestClosed { id: id.to_owned() });
    }

    fn needs_restart(&self, settings: &Settings) -> bool {
        self.broken || (self.switch == ModelSwitch::Launch && settings.model != self.settings.model)
    }

    fn is_busy(&self) -> bool {
        self.prompt.is_some() || self.queued.is_some()
    }

    fn has_subagents_working(&self) -> bool {
        self.subagents
            .values()
            .any(|subagent| subagent.tool.status == ToolStatus::Running)
    }

    fn native_id(&self) -> Option<&str> {
        self.session.as_deref()
    }
}

/// Whether a call starts a subagent. ACP has no kind for it, so each CLI's
/// own name for the tool tells.
fn is_subagent_call(input: &Value, update: &Value) -> bool {
    let named = |name: &str| {
        matches!(
            name.to_ascii_lowercase().as_str(),
            "task" | "agent" | "spawn_subagent" | "delegate" | "delegate_to_agent"
        )
    };
    input["_toolName"].as_str().is_some_and(named)
        || input["subagent_type"].is_string()
        || input["subagentType"].is_string()
        || string(update, "title").is_some_and(|title| title.starts_with("Task: "))
}

/// The tool of an MCP server a call names. Grok Build runs them all through
/// `use_tool`, whose input says which. Nothing else is trusted to: another
/// server chooses its tools' titles, and the agent any input they take.
fn mcp_name<'a>(tool: &Tool, input: &'a Value) -> Option<&'a str> {
    let is_wrapper = tool.kind == ToolKind::Other
        && tool.subject == "use_tool"
        && input
            .as_object()?
            .keys()
            .all(|key| matches!(key.as_str(), "tool_name" | "tool_input" | "variant"));
    is_wrapper.then(|| input["tool_name"].as_str()).flatten()
}

/// Adds what an update says to what is already known about a tool call.
fn merge(tool: &mut Tool, update: &Value) {
    if let Some(kind) = update["kind"].as_str() {
        tool.kind = match kind {
            "execute" => ToolKind::Command,
            // Deleting and moving aren't editing: they ask even when edits don't.
            "edit" => ToolKind::Edit,
            "read" => ToolKind::Read,
            "search" => ToolKind::Search,
            "fetch" => ToolKind::Web,
            _ => ToolKind::Other,
        };
    }
    let input = &update["rawInput"];
    if is_subagent_call(input, update) {
        tool.kind = ToolKind::Agent;
        tool.prompt = string(input, "prompt").or(tool.prompt.take());
        let agent = string(input, "subagentType").or_else(|| string(input, "subagent_type"));
        if let Some(agent) = agent.filter(|agent| agent != "general-purpose") {
            tool.agent = Some(agent);
        }
        if let Some(task) = string(input, "description") {
            tool.subject = task;
        }
    }
    tool.status = match update["status"].as_str() {
        Some("completed") => ToolStatus::Done,
        Some("failed") => ToolStatus::Failed,
        Some(_) => ToolStatus::Running,
        None => tool.status,
    };
    let known = ["command", "path", "pattern", "query", "url"];
    let subject = known
        .iter()
        .find_map(|key| string(input, key))
        .or_else(|| string(&update["locations"][0], "path"));
    let verb = match update["kind"].as_str() {
        Some("delete") => Some("Delete"),
        Some("move") => Some("Move"),
        _ => None,
    };
    let is_named = tool.kind == ToolKind::Other
        && ["Delete ", "Move "]
            .iter()
            .any(|verb| tool.subject.starts_with(verb));
    if let Some(verb) = verb {
        // The path alone wouldn't say what happens to it.
        let title = string(update, "title").map(|title| title.replace('`', ""));
        let target = if verb == "Move" {
            title.or(subject)
        } else {
            subject.or(title)
        };
        let target = target.unwrap_or_else(|| "a file".into());
        tool.subject = if target.starts_with(verb) {
            target
        } else {
            format!("{verb} {target}")
        };
    } else if let Some(subject) = subject
        && !is_named
        && tool.kind != ToolKind::Agent
    {
        tool.subject = subject;
    } else if tool.subject.is_empty()
        && let Some(title) = string(update, "title")
    {
        tool.subject = title.replace('`', "");
    }
    if crate::agents::tools::reads_device_screen(&tool.subject)
        || input["name"]
            .as_str()
            .is_some_and(crate::agents::tools::reads_device_screen)
    {
        tool.output = None;
        return;
    }
    let blocks = update["content"].as_array().map_or(&[][..], Vec::as_slice);
    let mut text = Vec::new();
    let mut diffs = Vec::new();
    for block in blocks {
        match block["type"].as_str() {
            Some("diff") => diffs.push(diff(block)),
            Some("content") => text.extend(string(&block["content"], "text")),
            _ => {}
        }
    }
    if !diffs.is_empty() {
        tool.diffs = diffs;
    }
    let raw = &update["rawOutput"];
    let streams: Vec<_> = ["stdout", "stderr"]
        .iter()
        .filter_map(|key| string(raw, key))
        .collect();
    if raw["exitCode"].as_i64().is_some_and(|code| code != 0) {
        tool.status = ToolStatus::Failed;
    }
    // A finished read repeats the whole file.
    if tool.kind != ToolKind::Read {
        if !streams.is_empty() {
            tool.output = Some(clean(&streams.join("\n")));
        } else if !text.is_empty() {
            tool.output = Some(clean(&text.join("\n")));
        }
    }
}

fn diff(block: &Value) -> FileDiff {
    let path = block["path"].as_str().unwrap_or_default();
    let old = block["oldText"].as_str().unwrap_or_default();
    let new = block["newText"].as_str().unwrap_or_default();
    // cursor-agent leaves the headers of a patch in the text of a new file.
    let body = |text: &'static str, value: &str| {
        value
            .strip_prefix(text)
            .map(|rest| {
                rest.split_once('\n')
                    .map_or("", |(_, rest)| rest)
                    .to_owned()
            })
            .unwrap_or_else(|| value.to_owned())
    };
    let mut diff = FileDiff::between(path, &body("-- ", old), &body("++ ", new)).without_starts();
    if block["oldText"].is_null() || old.starts_with("-- /dev/null") {
        diff.change = Change::Created;
    } else if block.get("newText").is_some_and(Value::is_null) || new.starts_with("++ /dev/null") {
        diff.change = Change::Deleted;
    }
    diff
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_real_path_follows_links() {
        use std::{fs, os::unix::fs::symlink};
        let root = std::env::temp_dir().join(format!("rcode-links-{}", std::process::id()));
        let (folder, outside) = (root.join("folder"), root.join("outside"));
        fs::create_dir_all(&folder).unwrap();
        fs::create_dir_all(&outside).unwrap();
        symlink(&outside, folder.join("away")).unwrap();
        symlink(outside.join("missing"), folder.join("dangling")).unwrap();
        let real = folder.canonicalize().unwrap();
        let stays =
            |name: &str| real_path(&folder.join(name)).is_some_and(|path| path.starts_with(&real));

        assert!(stays("new/deep/a.txt"));
        assert!(!stays("away/a.txt"));
        assert!(!stays("dangling"));
        assert!(!stays("../outside/a.txt"));
        fs::remove_dir_all(root).unwrap();
    }
}
