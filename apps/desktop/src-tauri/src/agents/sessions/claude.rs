//! Claude Code over its stream-json protocol.
use super::{
    super::tools::{self, ToolAccess},
    adapter::{Adapter, Output},
    diff::{Change, FileDiff},
    event::{
        Access, Answer, Event, Integration, Mode, Outcome, Permission, PlanStep, Question,
        QuestionOption, Segment, Settings, StepStatus, Tool, ToolKind, ToolStatus, Turn,
    },
    risk::{Guard, Reason},
    text::{clean, count, is_usage_limit, string, suggestion, with_input},
};
use reqwest::Url;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use tempfile::NamedTempFile;

pub mod replay;

/// The request that reads the context window, which has an answer to use.
const CONTEXT_REQUEST: &str = "context";
/// The hook that sees every tool before it runs.
const BEFORE_TOOL: &str = "before-tool";
/// Answers the tool that ends planning, so the turn ends with the plan and the
/// person's next message says what happens with it.
const PLAN_SHOWN: &str = "The user is reading the plan now and will answer in their next message. End your turn with at most one short sentence. Don't repeat the plan and don't start on it.";
const NO_EDITS: &str = "The user asked for no changes with this message. Don't edit files.";

pub struct Claude {
    guard: Guard,
    settings: Settings,
    session: Option<String>,
    busy: bool,
    interrupting: bool,
    next_id: u64,
    /// The message being streamed, and every one that was.
    message: String,
    streamed: HashSet<String>,
    tools: HashMap<String, Tool>,
    inputs: HashMap<String, Value>,
    requests: HashMap<String, Value>,
    /// The agent's task list, by its own ids.
    tasks: Vec<(String, PlanStep)>,
    /// Subagents that went on in the background after their call returned,
    /// until a task notification ends them.
    background: HashMap<String, Tool>,
    /// How many messages subagents wrote, so each has its own id.
    subagent_texts: u64,
    /// The plan limit that has no use left. The CLI only reports a change, so
    /// it's kept from one turn to the next.
    limit: Option<Value>,
    /// Whether it offers what the person may write next.
    suggests: bool,
    /// rcode's own tools, when it was started with them.
    own_tools: Option<ToolAccess>,
    /// The MCP servers it was started with, until it has read them. The file
    /// has their secrets, and would stay behind if rcode quit.
    servers: Option<NamedTempFile>,
}

/// Asks the CLI to predict the next message after each reply. Only versions
/// that list the flag know it, and an unknown flag would stop it starting.
pub const SUGGESTIONS_FLAG: &str = "--prompt-suggestions";

/// Connects the CLI to rcode's own tools. It fills in the token itself, from
/// the environment. One argument, since the flag takes any number of values.
/// Its own limit of a minute a call would end `request_secret` before the
/// person answers, so it gets rcode's.
pub fn tools_flag(url: &str) -> String {
    let config = json!({"mcpServers": {tools::SERVER: {
        "type": "http",
        "url": url,
        "headers": {"Authorization": format!("Bearer ${{{}}}", tools::TOKEN_VARIABLE)},
        "timeout": tools::PATIENT_TIMEOUT.as_millis(),
    }}});
    format!("--mcp-config={config}")
}

/// The flags of a new process. Everything else is set over the protocol.
pub fn arguments(settings: &Settings, resume: Option<&str>) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--thinking-display",
        "summarized",
        "--permission-prompt-tool",
        "stdio",
        "--permission-mode",
        mode(settings),
    ]
    .map(str::to_owned)
    .into();
    if let Some(model) = settings.model.as_ref().filter(|model| *model != "default") {
        args.extend(["--model".into(), model.clone()]);
    }
    if let Some(session) = resume {
        args.extend(["--resume".into(), session.to_owned()]);
    }
    args
}

fn mode(settings: &Settings) -> &'static str {
    if settings.mode == Some(Mode::Plan) {
        return "plan";
    }
    match settings.access {
        // With full access rcode answers itself, except for what is risky.
        Access::Ask | Access::Full => "default",
        Access::Edits => "acceptEdits",
    }
}

/// Whether an error says the plan ran out: "You've hit your 5-hour limit".
fn is_plan_limit(message: &str) -> bool {
    is_usage_limit(message) || (message.starts_with("You've hit your") && message.contains("limit"))
}

fn limit_reached(info: Option<&Value>) -> Event {
    let info = info.unwrap_or(&Value::Null);
    let window_minutes = match info["rateLimitType"].as_str() {
        Some("five_hour") => Some(5 * 60),
        Some(kind) if kind.starts_with("seven_day") => Some(7 * 24 * 60),
        _ => None,
    };
    Event::LimitReached {
        resets_at: info["resetsAt"].as_i64().map(|seconds| seconds * 1000),
        window_minutes,
    }
}

impl Claude {
    pub fn new(folders: Vec<String>, settings: Settings, resume: Option<String>) -> Self {
        Self {
            guard: Guard::new(&folders),
            // The effort isn't a flag here, so the first message still sets it.
            settings: Settings {
                effort: None,
                ..settings
            },
            session: resume,
            busy: false,
            interrupting: false,
            next_id: 0,
            message: String::new(),
            streamed: HashSet::new(),
            tools: HashMap::new(),
            inputs: HashMap::new(),
            requests: HashMap::new(),
            tasks: Vec::new(),
            background: HashMap::new(),
            subagent_texts: 0,
            limit: None,
            suggests: false,
            own_tools: None,
            servers: None,
        }
    }

    /// Says the CLI was started with [`tools_flag`], so `mcp__rcode__` names
    /// rcode's own tools and not a server of the project's.
    pub fn with_tools(mut self, tools: ToolAccess) -> Self {
        self.own_tools = Some(tools);
        self
    }

    /// Keeps the file of its MCP servers until the CLI has read it.
    pub fn with_servers(mut self, file: NamedTempFile) -> Self {
        self.servers = Some(file);
        self
    }

    /// Whether a call of one of rcode's own tools can go ahead, or `None` for
    /// any other tool.
    fn own_tool(&self, name: &str) -> Option<bool> {
        let tools = self.own_tools.as_ref()?;
        tools.allows(self.settings.access, name.strip_prefix("mcp__")?)
    }

    /// Offers a prediction of the next message after each reply. The CLI must
    /// have been started with [`SUGGESTIONS_FLAG`].
    pub fn suggesting(mut self) -> Self {
        self.suggests = true;
        self
    }

    fn control(&mut self, request: Value, out: &mut Output) {
        self.next_id += 1;
        out.send(json!({
            "type": "control_request",
            "request_id": self.next_id.to_string(),
            "request": request,
        }));
    }

    fn apply(&mut self, settings: &Settings, out: &mut Output) {
        if settings.model != self.settings.model {
            let model = settings.model.as_deref().unwrap_or("default");
            self.control(json!({"subtype": "set_model", "model": model}), out);
        }
        if settings.effort != self.settings.effort {
            // Without one, `null` brings back the model's own.
            let request = json!({
                "subtype": "apply_flag_settings",
                "settings": {"effortLevel": settings.effort},
            });
            self.control(request, out);
        }
        let mode = mode(settings);
        if mode != self::mode(&self.settings) {
            self.control(json!({"subtype": "set_permission_mode", "mode": mode}), out);
        }
        self.settings = settings.clone();
    }

    /// A finished background task can start a turn nobody asked for.
    fn work(&mut self, out: &mut Output) {
        if !self.busy {
            self.busy = true;
            out.emit(Event::TurnStarted);
        }
    }

    fn stream(&mut self, event: &Value, out: &mut Output) {
        let part = |index: &Value| format!("{}:{index}", self.message);
        match event["type"].as_str() {
            Some("message_start") => {
                self.work(out);
                self.message = string(&event["message"], "id").unwrap_or_default();
                self.streamed.insert(self.message.clone());
            }
            Some("content_block_start") => {
                let block = &event["content_block"];
                match block["type"].as_str() {
                    Some("thinking") => out.emit(Event::Thinking {
                        id: part(&event["index"]),
                        delta: String::new(),
                    }),
                    Some("tool_use") => self.tool(block, None, None, out),
                    _ => {}
                }
            }
            Some("content_block_delta") => {
                let id = part(&event["index"]);
                let delta = &event["delta"];
                if let Some(delta) = string(delta, "text") {
                    out.emit(Event::Text { id, delta });
                } else if let Some(delta) = string(delta, "thinking") {
                    out.emit(Event::Thinking { id, delta });
                }
            }
            _ => {}
        }
    }

    fn tool(
        &mut self,
        block: &Value,
        parent_id: Option<String>,
        integration: Option<Integration>,
        out: &mut Output,
    ) {
        let (Some(id), Some(name)) = (string(block, "id"), string(block, "name")) else {
            return;
        };
        let input = &block["input"];
        if name == "TodoWrite" {
            if let Some(todos) = input["todos"].as_array() {
                out.emit(Event::Plan {
                    steps: todos
                        .iter()
                        .map(|todo| PlanStep {
                            text: string(todo, "content").unwrap_or_default(),
                            status: StepStatus::parse(todo["status"].as_str()),
                        })
                        .collect(),
                    explanation: None,
                });
            }
            return;
        }
        if name == "ExitPlanMode"
            && parent_id.is_none()
            && let Some(plan) = string(input, "plan").filter(|plan| !plan.trim().is_empty())
            && !self
                .inputs
                .get(&id)
                .is_some_and(|input| input["plan"].is_string())
        {
            out.emit(Event::PlanDocument {
                id: id.clone(),
                delta: plan,
            });
        }
        // These answer through a question or the plan instead of a row.
        if matches!(
            name.as_str(),
            "AskUserQuestion" | "TaskCreate" | "TaskUpdate" | "ExitPlanMode"
        ) {
            let mut input = input.clone();
            input["_tool"] = json!(name);
            self.inputs.insert(id, input);
            return;
        }
        let (mut kind, mut subject) = describe(&name, input);
        let mut diffs = diffs(&name, input);
        // Planning only writes the CLI's own copy of the plan, which isn't a
        // change to the project.
        if self.settings.mode == Some(Mode::Plan) && kind == ToolKind::Edit {
            (kind, subject) = (ToolKind::Other, "Plan file".into());
            diffs.clear();
        }
        let is_agent = kind == ToolKind::Agent;
        let tool = Tool {
            id: id.clone(),
            kind,
            subject,
            diffs,
            parent_id,
            prompt: string(input, "prompt").filter(|_| is_agent),
            agent: string(input, "subagent_type")
                .filter(|agent| is_agent && agent != "general-purpose"),
            integration,
            ..Tool::default()
        };
        if is_agent && input["run_in_background"] == true {
            self.background.insert(id.clone(), Tool::default());
        }
        self.tools.insert(id, tool.clone());
        out.emit(Event::Tool { tool });
    }

    fn result(&mut self, block: &Value, details: &Value, out: &mut Output) {
        let Some(id) = string(block, "tool_use_id") else {
            return;
        };
        if let Some(input) = self.inputs.remove(&id) {
            self.task(&input, details, out);
            return;
        }
        let Some(mut tool) = self.tools.remove(&id) else {
            return;
        };
        let failed = block["is_error"] == true;
        let declined = details == "User rejected tool use"
            || content(&block["content"]).starts_with("The user doesn't want to");
        tool.status = match (declined, failed) {
            (true, _) => ToolStatus::Declined,
            (_, true) => ToolStatus::Failed,
            _ => ToolStatus::Done,
        };
        if tool.kind != ToolKind::Edit {
            // Only edits report files that changed.
        } else if let Some(diff) = exact_diff(&tool.subject, details) {
            tool.diffs = vec![diff];
        } else if let Some(hunks) = details["structuredPatch"]
            .as_array()
            .filter(|hunks| !hunks.is_empty())
        {
            let lines = hunks.iter().enumerate().flat_map(|(index, hunk)| {
                let lines = hunk["lines"].as_array().map_or(&[][..], Vec::as_slice);
                (index > 0)
                    .then(|| "@@".to_owned())
                    .into_iter()
                    .chain(lines.iter().filter_map(Value::as_str).map(str::to_owned))
            });
            tool.diffs = vec![FileDiff::from_lines(&tool.subject, lines)];
        }
        // `Write` also replaces files, and only its result tells which it was.
        for diff in &mut tool.diffs {
            diff.change = match details["type"].as_str() {
                Some("create") => Change::Created,
                _ => Change::Edited,
            };
        }
        // What it read or wrote is already named, and can be a whole file.
        let quiet = crate::agents::tools::reads_device_screen(&tool.subject)
            || (matches!(tool.kind, ToolKind::Read | ToolKind::Edit) && !failed);
        // A subagent in the background has only started.
        if tool.status == ToolStatus::Done && self.background.contains_key(&id) {
            tool.status = ToolStatus::Running;
            self.background.insert(id, tool.clone());
        } else {
            self.background.remove(&id);
            if !quiet && !declined {
                tool.output =
                    Some(clean(&content(&block["content"]))).filter(|text| !text.is_empty());
            }
        }
        out.emit(Event::Tool { tool });
    }

    /// A subagent in the background finished.
    fn notified(&mut self, message: &Value, out: &mut Output) {
        let Some(mut tool) =
            string(message, "tool_use_id").and_then(|id| self.background.remove(&id))
        else {
            return;
        };
        tool.status = match message["status"].as_str() {
            // One that was stopped didn't finish its work.
            Some("failed" | "stopped" | "killed") => ToolStatus::Failed,
            _ => ToolStatus::Done,
        };
        tool.output = string(message, "summary").or(tool.output);
        out.emit(Event::Tool { tool });
    }

    fn task(&mut self, input: &Value, details: &Value, out: &mut Output) {
        match input["_tool"].as_str() {
            Some("TaskCreate") => {
                let id = string(&details["task"], "id")
                    .unwrap_or_else(|| (self.tasks.len() + 1).to_string());
                let text = string(input, "subject").unwrap_or_default();
                let status = StepStatus::Pending;
                self.tasks.push((id, PlanStep { text, status }));
            }
            Some("TaskUpdate") => {
                let id = input["taskId"].as_str().unwrap_or_default();
                let status = input["status"].as_str();
                if status == Some("deleted") {
                    self.tasks.retain(|(task, _)| task != id);
                } else if let Some((_, step)) = self.tasks.iter_mut().find(|(task, _)| task == id) {
                    if status.is_some() {
                        step.status = StepStatus::parse(status);
                    }
                    if let Some(subject) = string(input, "subject") {
                        step.text = subject;
                    }
                }
            }
            _ => return,
        }
        out.emit(Event::Plan {
            steps: self.tasks.iter().map(|(_, step)| step.clone()).collect(),
            explanation: None,
        });
    }

    fn risk(&self, name: &str, input: &Value) -> Option<Reason> {
        // What they start is asked about on its own.
        if self.own_tool(name).is_some() {
            return None;
        }
        let path = || {
            input["file_path"]
                .as_str()
                .or(input["notebook_path"].as_str())
        };
        match name {
            "Edit" | "MultiEdit" | "Write" | "NotebookEdit" => self.guard.write(path()?),
            "Read" => self.guard.read(path()?),
            "Bash" => self.guard.command(input["command"].as_str()?, None),
            // Its own tools only act on the session, unless they take a command.
            _ if !name.starts_with("mcp__") => self.guard.tool("", input),
            _ => self.guard.tool(name, input),
        }
    }

    /// The user's own Claude Code rules can allow a tool without a request, so
    /// with full access a risky one is made to ask.
    fn before_tool(&self, call: &Value) -> Value {
        let name = call["tool_name"].as_str().unwrap_or_default();
        // The user's own rules can't let a question change files either. In
        // plan mode the CLI sees to it itself, except for its plan file.
        if self.settings.mode == Some(Mode::Ask) && is_edit(name) {
            return json!({"hookSpecificOutput": {
                "hookEventName": "PreToolUse",
                "permissionDecision": "deny",
                "permissionDecisionReason": NO_EDITS,
            }});
        }
        let risk = (self.settings.access == Access::Full)
            .then(|| self.risk(name, &call["tool_input"]))
            .flatten();
        risk.map_or_else(
            || json!({}),
            |reason| {
                json!({"hookSpecificOutput": {
                    "hookEventName": "PreToolUse",
                    "permissionDecision": "ask",
                    "permissionDecisionReason": reason,
                }})
            },
        )
    }

    fn ask(&mut self, message: &Value, out: &mut Output) {
        let request = &message["request"];
        let Some(id) = string(message, "request_id") else {
            return;
        };
        if request["subtype"] == "hook_callback" {
            let output = self.before_tool(&request["input"]);
            out.send(json!({"type": "control_response", "response": {
                "subtype": "success", "request_id": id, "response": output,
            }}));
            return;
        }
        if request["subtype"] != "can_use_tool" {
            out.send(json!({"type": "control_response", "response": {
                "subtype": "error",
                "request_id": id,
                "error": "rcode doesn't support this request",
            }}));
            return;
        }
        let name = request["tool_name"].as_str().unwrap_or_default();
        let input = &request["input"];
        let refusal = match self.settings.mode {
            Some(Mode::Plan) if name == "ExitPlanMode" => Some(PLAN_SHOWN),
            Some(_) if is_edit(name) => Some(NO_EDITS),
            _ => None,
        };
        if let Some(message) = refusal {
            out.send(json!({"type": "control_response", "response": {
                "subtype": "success", "request_id": id,
                "response": {"behavior": "deny", "message": message},
            }}));
            return;
        }
        self.requests.insert(id.clone(), request.clone());
        if name == "AskUserQuestion" {
            let questions = input["questions"].as_array().map_or(&[][..], Vec::as_slice);
            let questions = questions
                .iter()
                .map(|question| Question {
                    id: string(question, "question").unwrap_or_default(),
                    header: string(question, "header").unwrap_or_default(),
                    text: string(question, "question").unwrap_or_default(),
                    options: question["options"]
                        .as_array()
                        .map_or(&[][..], Vec::as_slice)
                        .iter()
                        .map(|option| QuestionOption {
                            label: string(option, "label").unwrap_or_default(),
                            description: string(option, "description").unwrap_or_default(),
                        })
                        .collect(),
                    multiple: question["multiSelect"] == true,
                })
                .collect();
            out.emit(Event::Question { id, questions });
            return;
        }
        let is_full = self.settings.access == Access::Full;
        let risk = is_full.then(|| self.risk(name, input)).flatten();
        if self.own_tool(name).unwrap_or(is_full && risk.is_none()) {
            self.requests.remove(&id);
            out.send(json!({"type": "control_response", "response": {
                "subtype": "success", "request_id": id,
                "response": {"behavior": "allow", "updatedInput": input},
            }}));
            return;
        }
        let (kind, mut subject) = describe(name, input);
        if name == "ExitPlanMode" {
            // It planned on its own, and the plan is already shown.
            subject = "Start on the plan".into();
        } else if kind == ToolKind::Other {
            subject = with_input(subject, input);
        }
        out.emit(Event::Permission {
            request: Permission {
                id,
                tool_id: string(request, "tool_use_id"),
                kind,
                subject,
                reason: risk
                    .map(str::to_owned)
                    .or_else(|| string(request, "decision_reason")),
                diffs: diffs(name, input),
                // Full access already covers the rest, so a risk is asked each time.
                can_always_allow: !is_full
                    && request["permission_suggestions"]
                        .as_array()
                        .is_some_and(|suggestions| !suggestions.is_empty()),
            },
        });
    }

    fn finish(&mut self, message: &Value, out: &mut Output) {
        let (outcome, text) = if self.interrupting {
            (Outcome::Interrupted, None)
        } else if message["is_error"] == true {
            let text = string(message, "result").or_else(|| {
                message["errors"][0]
                    .as_str()
                    .filter(|error| !error.starts_with('['))
                    .map(str::to_owned)
            });
            (Outcome::Failed, text)
        } else {
            (Outcome::Completed, None)
        };
        self.busy = false;
        self.interrupting = false;
        self.requests.clear();
        if outcome == Outcome::Failed && text.as_deref().is_some_and(is_plan_limit) {
            out.emit(limit_reached(self.limit.as_ref()));
        }
        out.emit(Event::TurnEnded {
            outcome,
            message: text,
        });
        out.send(json!({
            "type": "control_request",
            "request_id": CONTEXT_REQUEST,
            "request": {"subtype": "get_context_usage"},
        }));
    }

    fn context(response: &Value, out: &mut Output) {
        let max_tokens = count(&response["maxTokens"]);
        let categories = response["categories"]
            .as_array()
            .map_or(&[][..], Vec::as_slice);
        let mut segments: Vec<_> = categories
            .iter()
            .filter(|category| category["kind"] == "used" && category["isDeferred"] != true)
            .map(|category| Segment {
                label: string(category, "name").unwrap_or_default(),
                tokens: count(&category["tokens"]),
            })
            .collect();
        segments.sort_by_key(|segment| std::cmp::Reverse(segment.tokens));
        if max_tokens > 0 {
            out.emit(Event::Context {
                used_tokens: count(&response["totalTokens"]),
                max_tokens,
                segments,
            });
        }
    }
}

impl Adapter for Claude {
    fn open(&mut self, out: &mut Output) {
        let hooks = json!({"PreToolUse": [{"hookCallbackIds": [BEFORE_TOOL]}]});
        self.control(json!({"subtype": "initialize", "hooks": hooks}), out);
    }

    fn receive(&mut self, message: &Value, out: &mut Output) {
        if message["type"] == "control_response" {
            // It answers once it's started, with its servers read.
            self.servers = None;
        }
        let parent = string(message, "parent_tool_use_id");
        match message["type"].as_str() {
            Some("system") if message["subtype"] == "init" => {
                if let Some(native_id) = string(message, "session_id")
                    && self.session.as_ref() != Some(&native_id)
                {
                    self.session = Some(native_id.clone());
                    out.emit(Event::Ready { native_id });
                }
            }
            Some("system") if message["subtype"] == "task_notification" => {
                self.notified(message, out);
            }
            Some("stream_event") if parent.is_none() => self.stream(&message["event"], out),
            Some("assistant") => {
                let body = &message["message"];
                let id = string(body, "id").unwrap_or_default();
                let blocks = body["content"].as_array().map_or(&[][..], Vec::as_slice);
                for block in blocks {
                    match block["type"].as_str() {
                        Some("tool_use") => {
                            let shown = integration(&message["tool_use_meta"], &block["id"]);
                            self.tool(block, parent.clone(), shown, out);
                        }
                        // A subagent's messages only come whole.
                        Some("text") if parent.is_some() => {
                            let (Some(parent_id), Some(text)) = (
                                parent.clone(),
                                string(block, "text").filter(|text| !text.is_empty()),
                            ) else {
                                continue;
                            };
                            self.subagent_texts += 1;
                            out.emit(Event::SubagentText {
                                id: format!("{id}-{}", self.subagent_texts),
                                parent_id,
                                text,
                            });
                        }
                        // Errors come as messages too, and end the turn with it.
                        Some("text")
                            if parent.is_none()
                                && !self.streamed.contains(&id)
                                && body["model"] != "<synthetic>" =>
                        {
                            out.emit(Event::Text {
                                id: id.clone(),
                                delta: string(block, "text").unwrap_or_default(),
                            });
                        }
                        _ => {}
                    }
                }
            }
            Some("user") => {
                let blocks = message["message"]["content"]
                    .as_array()
                    .map_or(&[][..], Vec::as_slice);
                for block in blocks.iter().filter(|block| block["type"] == "tool_result") {
                    self.result(block, &message["tool_use_result"], out);
                }
            }
            Some("control_request") => self.ask(message, out),
            Some("control_cancel_request") => {
                if let Some(id) = string(message, "request_id")
                    && self.requests.remove(&id).is_some()
                {
                    out.emit(Event::RequestClosed { id });
                }
            }
            Some("control_response") => {
                let response = &message["response"];
                if response["request_id"] == CONTEXT_REQUEST {
                    Self::context(&response["response"], out);
                } else if response["subtype"] == "error"
                    && let Some(error) = string(response, "error")
                {
                    out.emit(Event::Notice { message: error });
                }
            }
            Some("rate_limit_event") => {
                let info = &message["rate_limit_info"];
                self.limit = (info["status"] == "rejected").then(|| info.clone());
            }
            Some("result") => self.finish(message, out),
            // It comes after the result, and is stale once another turn began.
            Some("prompt_suggestion") if self.suggests && !self.busy => {
                if let Some(text) = message["suggestion"].as_str().and_then(suggestion) {
                    out.emit(Event::Suggestion { text });
                }
            }
            _ => {}
        }
    }

    fn send_turn(&mut self, turn: Turn, out: &mut Output) {
        self.apply(&turn.settings, out);
        let images = turn.attachments.iter().filter_map(|file| {
            let (media_type, data) = file.image.as_ref()?;
            Some(json!({
                "type": "image",
                "source": {"type": "base64", "media_type": media_type, "data": data},
            }))
        });
        let mut content: Vec<_> = images.collect();
        let prompt = turn.prompt();
        if !prompt.is_empty() {
            content.push(json!({"type": "text", "text": prompt}));
        }
        // The CLI reads a command from the last block, and the rest as context.
        if let Some(goal) = &turn.goal {
            content.push(json!({"type": "text", "text": format!("/goal {goal}")}));
        } else if let Some(command) = &turn.command {
            content.push(json!({"type": "text", "text": command}));
        }
        self.work(out);
        out.send(json!({
            "type": "user",
            "message": {"role": "user", "content": content},
            "parent_tool_use_id": null,
        }));
    }

    fn interrupt(&mut self, out: &mut Output) {
        if self.busy {
            self.interrupting = true;
            self.control(json!({"subtype": "interrupt"}), out);
        }
    }

    fn respond(&mut self, id: &str, answer: Answer, out: &mut Output) {
        let Some(request) = self.requests.remove(id) else {
            return;
        };
        let mut input = request["input"].clone();
        let response = match answer {
            Answer::AlwaysAllow if self.settings.access != Access::Full => {
                // For this session only, never written to the user's settings.
                let mut rules = request["permission_suggestions"].clone();
                for rule in rules.as_array_mut().into_iter().flatten() {
                    rule["destination"] = json!("session");
                }
                json!({"behavior": "allow", "updatedInput": input, "updatedPermissions": rules})
            }
            Answer::Allow | Answer::AlwaysAllow => {
                json!({"behavior": "allow", "updatedInput": input})
            }
            Answer::Answers { answers } => {
                let answers: HashMap<_, _> = answers
                    .into_iter()
                    .map(|(question, answers)| (question, answers.join(", ")))
                    .collect();
                input["answers"] = json!(answers);
                json!({"behavior": "allow", "updatedInput": input})
            }
            Answer::Deny => json!({
                "behavior": "deny",
                "message": "The user doesn't want to do this. Continue without it, or ask what to do instead.",
            }),
        };
        out.send(json!({"type": "control_response", "response": {
            "subtype": "success", "request_id": id, "response": response,
        }}));
        out.emit(Event::RequestClosed { id: id.to_owned() });
    }

    fn is_busy(&self) -> bool {
        self.busy
    }

    fn has_subagents_working(&self) -> bool {
        !self.background.is_empty()
    }

    fn native_id(&self) -> Option<&str> {
        self.session.as_deref()
    }
}

/// What a message says about the MCP server and tool of one of its calls.
fn integration(meta: &Value, id: &Value) -> Option<Integration> {
    let shown = meta.as_array()?.iter().find(|shown| shown["id"] == *id)?;
    Some(Integration {
        name: string(shown, "server_display_name"),
        action: string(shown, "display_name"),
        site: shown["icon_url"].as_str().and_then(icon_site),
    })
}

/// The site an icon is of. Claude links to an icon service, which rcode doesn't
/// ask: it only takes the domain from the link.
fn icon_site(address: &str) -> Option<String> {
    let url = Url::parse(address).ok()?;
    if url.host_str() != Some("www.google.com") || url.path() != "/s2/favicons" {
        return None;
    }
    let (_, domain) = url.query_pairs().find(|(key, _)| key == "domain")?;
    let site = Url::parse(&format!("https://{domain}")).ok()?;
    let host = site.domain().filter(|host| host.contains('.'))?;
    Some(format!("https://{host}"))
}

fn is_edit(name: &str) -> bool {
    matches!(name, "Edit" | "MultiEdit" | "Write" | "NotebookEdit")
}

fn describe(name: &str, input: &Value) -> (ToolKind, String) {
    let first = |keys: &[&str]| keys.iter().find_map(|key| string(input, key));
    let (kind, subject) = match name {
        "Bash" => (ToolKind::Command, first(&["command"])),
        "Edit" | "MultiEdit" | "Write" | "NotebookEdit" => {
            (ToolKind::Edit, first(&["file_path", "notebook_path"]))
        }
        "Read" => (ToolKind::Read, first(&["file_path"])),
        "Grep" | "Glob" => (ToolKind::Search, first(&["pattern"])),
        "WebSearch" | "WebFetch" => (ToolKind::Web, first(&["query", "url"])),
        "Task" | "Agent" => (ToolKind::Agent, first(&["description"])),
        "Skill" => (
            ToolKind::Other,
            first(&["skill"]).map(|skill| format!("{skill} skill")),
        ),
        _ => (
            ToolKind::Other,
            Some(
                name.strip_prefix("mcp__")
                    .map_or_else(|| name.to_owned(), |name| name.replacen("__", " · ", 1)),
            ),
        ),
    };
    (kind, subject.unwrap_or_default())
}

fn diffs(name: &str, input: &Value) -> Vec<FileDiff> {
    let Some(path) = string(input, "file_path") else {
        return Vec::new();
    };
    let field = |value: &Value, key: &str| value[key].as_str().unwrap_or_default().to_owned();
    match name {
        "Write" => vec![FileDiff::created(&path, &field(input, "content"))],
        "Edit" => vec![
            FileDiff::between(
                &path,
                &field(input, "old_string"),
                &field(input, "new_string"),
            )
            .without_starts(),
        ],
        _ => Vec::new(),
    }
}

/// The diff of a finished edit, from the whole file it reports. Its own patch
/// turns tabs into spaces, so it wouldn't match the file.
fn exact_diff(path: &str, details: &Value) -> Option<FileDiff> {
    let old = details["originalFile"].as_str()?;
    let new = if let Some(content) = details["content"].as_str() {
        content.to_owned()
    } else {
        let from = details["oldString"].as_str()?;
        let to = details["newString"].as_str()?;
        if from.is_empty() || !old.contains(from) {
            return None;
        }
        let count = if details["replaceAll"] == true {
            usize::MAX
        } else {
            1
        };
        old.replacen(from, to, count)
    };
    Some(FileDiff::between(path, old, &new))
}

/// A tool's result is either text or a list of blocks.
fn content(value: &Value) -> String {
    if let Some(text) = value.as_str() {
        return text.to_owned();
    }
    let blocks = value.as_array().map_or(&[][..], Vec::as_slice);
    blocks
        .iter()
        .filter_map(|block| block["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}
