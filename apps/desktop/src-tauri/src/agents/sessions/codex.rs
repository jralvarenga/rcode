//! Codex over its own `app-server` protocol.
use super::{
    super::{
        probe::codex_sign_in,
        tools::{self, ToolAccess},
    },
    adapter::{Adapter, Output},
    diff::{Change, FileDiff},
    event::{
        Access, Answer, Event, Integration, MentionKind, Mode, Outcome, Permission, PlanStep,
        Question, QuestionOption, Segment, Settings, StepStatus, Tool, ToolKind, ToolStatus, Turn,
    },
    risk::Guard,
    text::{SUGGESTION_PROMPT, clean, count, string, suggestion, with_input},
};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

pub mod replay;

const INITIALIZE: u64 = 1;
const OPEN_THREAD: u64 = 2;
/// Past any id a thread counts up to.
const SIGN_IN: u64 = 1_000_000_000;

enum Request {
    Approval,
    Permissions(Value),
    /// A tool of an MCP server.
    Tool,
    Questions,
}

pub struct Codex {
    /// Where it may work. It starts in the first.
    folders: Vec<String>,
    guard: Guard,
    /// What the turn that is running may do.
    access: Access,
    mode: Option<Mode>,
    /// The thread's own model, which a mode has to name.
    model: Option<String>,
    /// Whether the thread may still be planning. Codex keeps the mode of the
    /// turn before, one from before a restart too.
    may_plan: bool,
    /// What to work toward, set once the turn it came with has started.
    goal: Option<String>,
    goal_request: Option<u64>,
    compact_request: Option<u64>,
    /// Whether it goes on by itself toward a goal after each turn.
    has_goal: bool,
    thread: Option<String>,
    resume: bool,
    open: bool,
    queued: Option<Turn>,
    turn_request: Option<u64>,
    turn: Option<String>,
    interrupting: bool,
    /// The session couldn't open. Only a new process can try again.
    broken: bool,
    /// Whether that was only its key, not the conversation.
    refused_key: bool,
    next_id: u64,
    /// Messages that arrived piece by piece, so their end isn't shown twice.
    streamed: HashSet<String>,
    requests: HashMap<String, (Value, Request)>,
    /// The files of each edit, which its approval request doesn't repeat.
    edits: HashMap<String, Vec<FileDiff>>,
    /// The call that spawned each subagent, by the subagent's thread.
    agents: HashMap<String, Tool>,
    /// What subagents have written so far of the messages they are writing.
    subagent_texts: HashMap<String, String>,
    /// Whether it offers what the person may write next.
    suggests: bool,
    suggest_after_turn: bool,
    /// The request predicting the next message, while it runs.
    sample: Option<u64>,
    /// rcode's own tools, when it may use them.
    own_tools: Option<ToolAccess>,
    /// The MCP servers of Settings, as its config has them.
    servers: Map<String, Value>,
    /// An API key saved in rcode, to use instead of its own sign-in.
    key: Option<String>,
}

impl Codex {
    pub fn new(folders: Vec<String>, resume: Option<String>) -> Self {
        Self {
            guard: Guard::new(&folders),
            access: Access::default(),
            mode: None,
            model: None,
            may_plan: resume.is_some(),
            goal: None,
            goal_request: None,
            compact_request: None,
            has_goal: false,
            folders,
            resume: resume.is_some(),
            thread: resume,
            open: false,
            queued: None,
            turn_request: None,
            turn: None,
            interrupting: false,
            broken: false,
            refused_key: false,
            next_id: OPEN_THREAD,
            streamed: HashSet::new(),
            requests: HashMap::new(),
            edits: HashMap::new(),
            agents: HashMap::new(),
            subagent_texts: HashMap::new(),
            suggests: false,
            suggest_after_turn: false,
            sample: None,
            own_tools: None,
            servers: Map::new(),
            key: None,
        }
    }

    /// Connects its thread to rcode's own tools. The CLI reads their token from
    /// its environment.
    pub fn with_tools(mut self, tools: ToolAccess) -> Self {
        self.own_tools = Some(tools);
        self
    }

    /// Signs it in with a key, for this process only.
    pub fn with_key(mut self, key: String) -> Self {
        self.key = Some(key);
        self
    }

    /// Adds MCP servers to its thread's config.
    pub fn with_servers(mut self, servers: Map<String, Value>) -> Self {
        self.servers = servers;
        self
    }

    /// Predicts the next message after each reply that completed, with a
    /// throwaway sample of the thread that leaves its history alone.
    pub fn suggesting(mut self) -> Self {
        self.suggests = true;
        self
    }

    /// Asks for a prediction of what the person writes after `turn`. Codex
    /// refuses it once another turn starts, and versions without it refuse it
    /// too, which only means no suggestion.
    fn suggest(&mut self, turn: String, out: &mut Output) {
        let params = json!({
            "threadId": self.thread,
            "expectedTurnId": turn,
            "turnTrigger": "automation",
            "prompt": SUGGESTION_PROMPT,
            "effort": "low",
        });
        self.sample = Some(self.request("thread/sample", params, out));
    }

    fn request(&mut self, method: &str, params: Value, out: &mut Output) -> u64 {
        self.next_id += 1;
        out.send(json!({"id": self.next_id, "method": method, "params": params}));
        self.next_id
    }

    fn start(&mut self, turn: &Turn, out: &mut Output) {
        if turn.command.as_deref() == Some("/compact") {
            self.interrupting = false;
            self.compact_request = Some(self.request(
                "thread/compact/start",
                json!({"threadId": self.thread}),
                out,
            ));
            return;
        }
        let mut input = vec![json!({"type": "text", "text": turn.prompt()})];
        input.extend(turn.mentions.iter().map(|mention| {
            let kind = match mention.kind {
                MentionKind::Skill => "skill",
                MentionKind::Plugin => "mention",
            };
            json!({"type": kind, "name": mention.name, "path": mention.path})
        }));
        input.extend(
            turn.attachments
                .iter()
                .filter(|file| file.image.is_some())
                .map(|file| json!({"type": "localImage", "path": file.path})),
        );
        // In the sandbox, reading is free and Codex asks before leaving it.
        let (approval, sandbox) = match turn.settings.access {
            Access::Ask => ("on-request", "readOnly"),
            Access::Edits => ("on-request", "workspaceWrite"),
            // It asks about everything, and rcode only passes on what is risky.
            Access::Full => ("untrusted", "dangerFullAccess"),
        };
        self.access = turn.settings.access;
        self.mode = turn.settings.mode;
        self.goal.clone_from(&turn.goal);
        let mut params = json!({
            "threadId": self.thread,
            "input": input,
            "summary": "auto",
            "approvalPolicy": approval,
            "sandboxPolicy": {"type": sandbox},
        });
        if turn.settings.access == Access::Edits && self.folders.len() > 1 {
            params["sandboxPolicy"]["writableRoots"] = json!(self.folders[1..]);
        }
        if let Some(model) = &turn.settings.model {
            params["model"] = json!(model);
        }
        if let Some(effort) = &turn.settings.effort {
            params["effort"] = json!(effort);
        }
        let is_planning = self.mode == Some(Mode::Plan);
        if let Some(model) = turn.settings.model.as_ref().or(self.model.as_ref())
            && (is_planning || self.may_plan)
        {
            params["collaborationMode"] = json!({
                "mode": if is_planning { "plan" } else { "default" },
                "settings": {
                    "model": model,
                    "reasoning_effort": turn.settings.effort,
                    "developer_instructions": null,
                },
            });
            self.may_plan = is_planning;
        }
        self.interrupting = false;
        // A prediction about the turn before would come too late.
        if let Some(request_id) = self.sample.take() {
            self.request(
                "thread/sample/cancel",
                json!({"requestId": request_id}),
                out,
            );
        }
        self.suggest_after_turn = self.suggests && turn.suggest;
        self.turn_request = Some(self.request("turn/start", params, out));
    }

    fn open_thread(&self, out: &mut Output) {
        let method = if self.resume {
            "thread/resume"
        } else {
            "thread/start"
        };
        let mut params = json!({"cwd": self.folders[0]});
        if self.resume {
            params["threadId"] = json!(self.thread);
            params["excludeTurns"] = json!(true);
        }
        let mut config = self.servers.clone();
        if let Some(ToolAccess { url, .. }) = &self.own_tools {
            let server = json!({
                "url": url,
                "bearer_token_env_var": tools::TOKEN_VARIABLE,
                // rcode ends every other call sooner itself.
                "tool_timeout_sec": tools::PATIENT_TIMEOUT.as_secs(),
            });
            config.insert(format!("mcp_servers.{}", tools::SERVER), server);
        }
        if !config.is_empty() {
            params["config"] = config.into();
        }
        out.send(json!({"id": OPEN_THREAD, "method": method, "params": params}));
    }

    fn stop_turn(&mut self, out: &mut Output) {
        // It would start the next turn toward its goal by itself.
        if std::mem::take(&mut self.has_goal) {
            let params = json!({"threadId": self.thread, "status": "paused"});
            self.request("thread/goal/set", params, out);
        }
        if let Some(turn) = self.turn.clone() {
            let params = json!({"threadId": self.thread, "turnId": turn});
            self.request("turn/interrupt", params, out);
        }
    }

    fn end(&mut self, outcome: Outcome, message: Option<String>, out: &mut Output) {
        self.turn = None;
        self.turn_request = None;
        self.compact_request = None;
        self.queued = None;
        self.goal = None;
        self.suggest_after_turn = false;
        self.interrupting = false;
        self.requests.clear();
        self.edits.clear();
        out.emit(Event::TurnEnded { outcome, message });
    }

    fn response(&mut self, id: u64, message: &Value, out: &mut Output) {
        let error = message["error"]["message"].as_str();
        match id {
            INITIALIZE if error.is_none() => {
                out.send(json!({"method": "initialized"}));
                match self.key.take() {
                    Some(key) => out.send(codex_sign_in(SIGN_IN, &key)),
                    None => self.open_thread(out),
                }
            }
            SIGN_IN if error.is_none() => self.open_thread(out),
            OPEN_THREAD if error.is_none() => {
                self.thread = string(&message["result"]["thread"], "id");
                self.model = string(&message["result"], "model");
                self.open = true;
                if let Some(native_id) = self.thread.clone() {
                    out.emit(Event::Ready { native_id });
                }
                if let Some(turn) = self.queued.take() {
                    self.start(&turn, out);
                }
            }
            INITIALIZE | SIGN_IN | OPEN_THREAD => {
                self.broken = true;
                self.refused_key = id == SIGN_IN;
                if self.queued.is_some() {
                    self.end(Outcome::Failed, error.map(str::to_owned), out);
                }
            }
            _ if Some(id) == self.sample => {
                self.sample = None;
                let text = message["result"]["text"].as_str().and_then(suggestion);
                if let Some(text) = text.filter(|_| !self.is_busy()) {
                    out.emit(Event::Suggestion { text });
                }
            }
            _ if Some(id) == self.compact_request => {
                if let Some(error) = error {
                    self.end(Outcome::Failed, Some(error.to_owned()), out);
                }
            }
            _ if Some(id) == self.goal_request => {
                self.goal_request = None;
                if let Some(error) = error {
                    self.has_goal = false;
                    out.emit(Event::Notice {
                        message: format!("Codex couldn't set the goal. {error}"),
                    });
                }
            }
            _ if Some(id) == self.turn_request => match error {
                Some(error) => self.end(Outcome::Failed, Some(error.to_owned()), out),
                None => {
                    self.turn = string(&message["result"]["turn"], "id");
                    if self.interrupting {
                        self.stop_turn(out);
                    } else if let Some(objective) = self.goal.take() {
                        let params = json!({
                            "threadId": self.thread,
                            "objective": objective,
                            "status": "active",
                            "origin": "user",
                        });
                        self.goal_request = Some(self.request("thread/goal/set", params, out));
                        self.has_goal = true;
                    }
                }
            },
            _ => {}
        }
    }

    fn ask(&mut self, message: &Value, method: &str, out: &mut Output) {
        let params = &message["params"];
        let id = message["id"].to_string();
        let tool_id = string(params, "itemId");
        let mut permission = Permission {
            id: id.clone(),
            tool_id: tool_id.clone(),
            kind: ToolKind::Other,
            subject: String::new(),
            reason: string(params, "reason"),
            diffs: Vec::new(),
            can_always_allow: false,
        };
        let mut risk = None;
        let mut is_allowed = false;
        let request = match method {
            "item/commandExecution/requestApproval" => {
                permission.kind = ToolKind::Command;
                // The parsed actions are a best effort. What is approved has to
                // be what runs.
                permission.subject = string(params, "command")
                    .map(|command| without_shell(&command).to_owned())
                    .unwrap_or_default();
                if let Some(host) = string(&params["networkApprovalContext"], "host") {
                    permission.kind = ToolKind::Web;
                    permission.subject =
                        [host, permission.subject].join("\n").trim_end().to_owned();
                }
                risk = params["command"]
                    .as_str()
                    .filter(|command| !command.trim().is_empty())
                    .map_or_else(
                        || {
                            (permission.kind == ToolKind::Command)
                                .then_some("rcode can't tell what this command does.")
                        },
                        |command| self.guard.command(command, params["cwd"].as_str()),
                    );
                permission.can_always_allow =
                    params["availableDecisions"]
                        .as_array()
                        .is_none_or(|decisions| {
                            decisions
                                .iter()
                                .any(|decision| decision == "acceptForSession")
                        });
                Request::Approval
            }
            "item/fileChange/requestApproval" => {
                permission.kind = ToolKind::Edit;
                permission.diffs = tool_id
                    .and_then(|id| self.edits.get(&id).cloned())
                    .unwrap_or_default();
                permission.subject = paths(&permission.diffs);
                permission.can_always_allow = true;
                risk = permission.diffs.iter().find_map(|diff| match diff.change {
                    Change::Deleted => self.guard.delete(&diff.path),
                    _ => self.guard.write(&diff.path),
                });
                if permission.diffs.is_empty() {
                    risk = Some("rcode can't tell which files this changes.");
                }
                Request::Approval
            }
            "item/permissions/requestApproval" => {
                let wanted = serde_json::to_string_pretty(&params["permissions"]);
                permission.subject = format!(
                    "More access than its sandbox allows\n{}",
                    wanted.unwrap_or_default()
                );
                Request::Permissions(params["permissions"].clone())
            }
            "mcpServer/elicitation/request"
                if params["_meta"]["codex_approval_kind"] == "mcp_tool_call" =>
            {
                let meta = &params["_meta"];
                let name = string(params, "message")
                    .or_else(|| string(params, "serverName"))
                    .unwrap_or_default();
                // What rcode's own tools start is asked about on its own.
                let own = self.own_tools.as_ref().and_then(|tools| {
                    let tool = asked_tool(params)?;
                    tools.allows(self.access, &tool)
                });
                is_allowed = own == Some(true);
                if own.is_none() {
                    risk = self.guard.tool(&name, &meta["tool_params"]);
                }
                // Named the way every CLI's shows.
                let title = own
                    .and(self.own_tools.as_ref())
                    .and_then(|tools| tools.title(&asked_tool(params)?));
                permission.subject = with_input(title.unwrap_or(name), &meta["tool_params"]);
                Request::Tool
            }
            "item/tool/requestUserInput" => {
                let questions = params["questions"]
                    .as_array()
                    .map_or(&[][..], Vec::as_slice);
                let questions = questions
                    .iter()
                    .map(|question| Question {
                        id: string(question, "id").unwrap_or_default(),
                        header: string(question, "header").unwrap_or_default(),
                        text: string(question, "question").unwrap_or_default(),
                        options: options(&question["options"]),
                        multiple: false,
                    })
                    .collect();
                self.requests
                    .insert(id.clone(), (message["id"].clone(), Request::Questions));
                out.emit(Event::Question { id, questions });
                return;
            }
            _ => {
                out.send(json!({
                    "id": message["id"],
                    "error": {"code": -32601, "message": "rcode doesn't support this request"},
                }));
                return;
            }
        };
        self.requests
            .insert(id.clone(), (message["id"].clone(), request));
        // Neither a plan nor an answer changes files.
        if self.mode.is_some() && permission.kind == ToolKind::Edit {
            self.answer(&id, Answer::Deny, out);
            return;
        }
        if is_allowed {
            self.answer(&id, Answer::Allow, out);
            return;
        }
        if self.access == Access::Full {
            let Some(risk) = risk else {
                self.answer(&id, Answer::Allow, out);
                return;
            };
            permission.reason = Some(risk.to_owned());
            permission.can_always_allow = false;
        }
        out.emit(Event::Permission {
            request: permission,
        });
    }

    /// Answers a request, if it's still open.
    fn answer(&mut self, id: &str, answer: Answer, out: &mut Output) -> bool {
        let Some((request_id, request)) = self.requests.remove(id) else {
            return false;
        };
        let result = match (request, answer) {
            (Request::Approval, Answer::AlwaysAllow) if self.access != Access::Full => {
                json!({"decision": "acceptForSession"})
            }
            (Request::Approval, Answer::Allow | Answer::AlwaysAllow) => {
                json!({"decision": "accept"})
            }
            (Request::Approval, _) => json!({"decision": "decline"}),
            (Request::Permissions(permissions), Answer::Allow | Answer::AlwaysAllow) => {
                json!({"permissions": permissions, "scope": "turn"})
            }
            (Request::Permissions(_), _) => json!({"permissions": {}, "scope": "turn"}),
            (Request::Tool, Answer::Allow | Answer::AlwaysAllow) => {
                json!({"action": "accept", "content": {}})
            }
            (Request::Tool, _) => json!({"action": "decline"}),
            (Request::Questions, Answer::Answers { answers }) => {
                let answers: HashMap<_, _> = answers
                    .into_iter()
                    .map(|(id, answers)| (id, json!({"answers": answers})))
                    .collect();
                json!({"answers": answers})
            }
            (Request::Questions, _) => json!({"answers": {}}),
        };
        out.send(json!({"id": request_id, "result": result}));
        true
    }

    fn item(&mut self, item: &Value, finished: bool, out: &mut Output) {
        let Some(id) = string(item, "id") else { return };
        let kind = item["type"].as_str().unwrap_or_default();
        match kind {
            "agentMessage" | "plan" => {
                if finished
                    && !self.streamed.contains(&id)
                    && let Some(delta) = string(item, "text")
                {
                    out.emit(if kind == "plan" {
                        Event::PlanDocument { id, delta }
                    } else {
                        Event::Text { id, delta }
                    });
                }
            }
            "reasoning" => {
                // An empty piece shows that it is thinking before it says so.
                if !finished {
                    out.emit(Event::Thinking {
                        id,
                        delta: String::new(),
                    });
                }
            }
            "userMessage" | "hookPrompt" => {}
            _ => {
                let Some(tool) = tool(id, kind, item, finished) else {
                    return;
                };
                if tool.kind == ToolKind::Edit {
                    self.edits.insert(tool.id.clone(), tool.diffs.clone());
                }
                let tool = self.follow_agents(item, tool);
                out.emit(Event::Tool { tool });
            }
        }
    }

    /// A spawned subagent works until its own thread ends, not its call.
    fn follow_agents(&mut self, item: &Value, mut tool: Tool) -> Tool {
        if tool.kind != ToolKind::Agent {
            return tool;
        }
        let threads = item["receiverThreadIds"]
            .as_array()
            .map_or(&[][..], Vec::as_slice);
        for thread in threads.iter().filter_map(Value::as_str) {
            let known = self.agents.get(thread).map(|agent| agent.status);
            if tool.status == ToolStatus::Done {
                tool.status = known.unwrap_or(ToolStatus::Running);
            }
            self.agents.insert(thread.to_owned(), tool.clone());
        }
        tool
    }

    /// What a subagent's own thread reported, shown inside its call.
    fn subagent(&mut self, thread: &str, method: &str, params: &Value, out: &mut Output) {
        let item = &params["item"];
        // Their edits are asked about here all the same.
        if method == "item/started"
            && item["type"] == "fileChange"
            && let Some(edit) =
                string(item, "id").and_then(|id| tool(id, "fileChange", item, false))
        {
            self.edits.insert(edit.id, edit.diffs);
        }
        let Some(agent) = self.agents.get_mut(thread) else {
            return;
        };
        let parent_id = agent.id.clone();
        match method {
            "turn/started" if agent.status != ToolStatus::Running => {
                agent.status = ToolStatus::Running;
                out.emit(Event::Tool {
                    tool: agent.clone(),
                });
            }
            "turn/completed" => {
                // A stopped subagent didn't finish its work.
                agent.status = match params["turn"]["status"].as_str() {
                    Some("failed" | "interrupted") => ToolStatus::Failed,
                    _ => ToolStatus::Done,
                };
                out.emit(Event::Tool {
                    tool: agent.clone(),
                });
            }
            "item/agentMessage/delta" => {
                let Some(id) = string(params, "itemId") else {
                    return;
                };
                let text = self.subagent_texts.entry(id.clone()).or_default();
                text.push_str(&string(params, "delta").unwrap_or_default());
                out.emit(Event::SubagentText {
                    id,
                    parent_id,
                    text: text.clone(),
                });
            }
            "item/started" | "item/completed" => {
                let finished = method == "item/completed";
                let Some(id) = string(item, "id") else { return };
                let kind = item["type"].as_str().unwrap_or_default();
                if kind == "agentMessage" {
                    if let Some(text) = string(item, "text").filter(|_| finished) {
                        self.subagent_texts.remove(&id);
                        out.emit(Event::SubagentText {
                            id,
                            parent_id,
                            text,
                        });
                    }
                } else if let Some(mut tool) = tool(id, kind, item, finished) {
                    tool.parent_id = Some(parent_id);
                    // A subagent can start subagents of its own.
                    let tool = self.follow_agents(item, tool);
                    out.emit(Event::Tool { tool });
                }
            }
            "item/commandExecution/outputDelta" => {
                let Some(id) = string(params, "itemId") else {
                    return;
                };
                let delta = clean(&string(params, "delta").unwrap_or_default());
                out.emit(Event::ToolOutput { id, delta });
            }
            _ => {}
        }
    }

    fn notification(&mut self, method: &str, params: &Value, out: &mut Output) {
        // Subagents run in threads of their own.
        if let Some(thread) = params["threadId"].as_str()
            && self.thread.as_deref() != Some(thread)
        {
            self.subagent(thread, method, params, out);
            return;
        }
        let id = || string(params, "itemId").unwrap_or_default();
        let delta = || string(params, "delta").unwrap_or_default();
        match method {
            "turn/started" => {
                self.turn = string(&params["turn"], "id");
                out.emit(Event::TurnStarted);
                if self.interrupting {
                    self.stop_turn(out);
                }
            }
            "item/agentMessage/delta" => {
                self.streamed.insert(id());
                out.emit(Event::Text {
                    id: id(),
                    delta: delta(),
                });
            }
            "item/plan/delta" => {
                self.streamed.insert(id());
                out.emit(Event::PlanDocument {
                    id: id(),
                    delta: delta(),
                });
            }
            "thread/goal/updated" => {
                self.has_goal = params["goal"]["status"] == "active";
            }
            "thread/goal/cleared" => self.has_goal = false,
            "item/reasoning/summaryTextDelta" | "item/reasoning/textDelta" => {
                out.emit(Event::Thinking {
                    id: id(),
                    delta: delta(),
                });
            }
            "item/reasoning/summaryPartAdded" if params["summaryIndex"] != 0 => {
                out.emit(Event::Thinking {
                    id: id(),
                    delta: "\n\n".into(),
                });
            }
            "item/commandExecution/outputDelta" => out.emit(Event::ToolOutput {
                id: id(),
                delta: clean(&delta()),
            }),
            "item/started" => self.item(&params["item"], false, out),
            "item/completed" => self.item(&params["item"], true, out),
            "turn/plan/updated" => {
                let steps = params["plan"].as_array().map_or(&[][..], Vec::as_slice);
                out.emit(Event::Plan {
                    steps: steps
                        .iter()
                        .map(|step| PlanStep {
                            text: string(step, "step").unwrap_or_default(),
                            status: StepStatus::parse(step["status"].as_str()),
                        })
                        .collect(),
                    explanation: string(params, "explanation")
                        .filter(|text| !text.trim().is_empty()),
                });
            }
            "thread/tokenUsage/updated" => {
                let usage = &params["tokenUsage"];
                let used_tokens = count(&usage["last"]["totalTokens"]);
                let max_tokens = count(&usage["modelContextWindow"]);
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
            "serverRequest/resolved" => {
                let id = params["requestId"].to_string();
                if self.requests.remove(&id).is_some() {
                    out.emit(Event::RequestClosed { id });
                }
            }
            "turn/completed" => {
                let turn = &params["turn"];
                let outcome = match turn["status"].as_str() {
                    Some("interrupted") => Outcome::Interrupted,
                    Some("failed") => Outcome::Failed,
                    _ => Outcome::Completed,
                };
                let suggest = self.suggest_after_turn;
                // It names neither the limit nor when it resets.
                if outcome == Outcome::Failed
                    && turn["error"]["codexErrorInfo"] == "usageLimitExceeded"
                {
                    out.emit(Event::LimitReached {
                        resets_at: None,
                        window_minutes: None,
                    });
                }
                self.end(outcome, string(&turn["error"], "message"), out);
                if suggest
                    && outcome == Outcome::Completed
                    && let Some(id) = string(turn, "id")
                {
                    self.suggest(id, out);
                }
            }
            _ => {}
        }
    }
}

impl Adapter for Codex {
    fn open(&mut self, out: &mut Output) {
        // `thread/sample` and planning are still experimental.
        let params = json!({
            "clientInfo": {"name": "rcode", "title": "rcode", "version": env!("CARGO_PKG_VERSION")},
            "capabilities": {"experimentalApi": true},
        });
        out.send(json!({"id": INITIALIZE, "method": "initialize", "params": params}));
    }

    fn receive(&mut self, message: &Value, out: &mut Output) {
        match (message["method"].as_str(), message.get("id")) {
            (Some(method), Some(_)) => self.ask(message, method, out),
            (Some(method), None) => self.notification(method, &message["params"], out),
            (None, Some(id)) => self.response(id.as_u64().unwrap_or_default(), message, out),
            (None, None) => {}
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
        } else if self.is_busy() {
            self.interrupting = true;
            self.stop_turn(out);
        }
    }

    fn respond(&mut self, id: &str, answer: Answer, out: &mut Output) {
        if self.answer(id, answer, out) {
            out.emit(Event::RequestClosed { id: id.to_owned() });
        }
    }

    fn needs_restart(&self, _settings: &Settings) -> bool {
        self.broken
    }

    fn keeps_conversation(&self) -> bool {
        self.refused_key
    }

    fn is_busy(&self) -> bool {
        self.turn.is_some()
            || self.turn_request.is_some()
            || self.compact_request.is_some()
            || self.queued.is_some()
    }

    fn has_subagents_working(&self) -> bool {
        self.agents
            .values()
            .any(|agent| agent.status == ToolStatus::Running)
    }

    fn native_id(&self) -> Option<&str> {
        self.thread.as_deref()
    }
}

/// Takes away the `zsh -lc '…'` around a command, only when what is inside
/// reads the same without it.
fn without_shell(command: &str) -> &str {
    let inner = command.split_once(" -lc ").and_then(|(shell, script)| {
        let name = shell.rsplit('/').next()?;
        let script = script.strip_prefix('\'')?.strip_suffix('\'')?;
        (matches!(name, "zsh" | "bash" | "sh") && !shell.contains(' ') && !script.contains('\''))
            .then_some(script)
    });
    inner.unwrap_or(command)
}

/// The command as the agent wrote it, without the shell Codex wraps it in.
fn command_text(value: &Value) -> String {
    let actions = value["commandActions"]
        .as_array()
        .map_or(&[][..], Vec::as_slice);
    let commands: Vec<_> = actions
        .iter()
        .filter_map(|action| action["command"].as_str())
        .collect();
    if commands.is_empty() {
        return string(value, "command").unwrap_or_default();
    }
    commands.join(" && ")
}

fn options(value: &Value) -> Vec<QuestionOption> {
    let options = value.as_array().map_or(&[][..], Vec::as_slice);
    options
        .iter()
        .map(|option| QuestionOption {
            label: string(option, "label").unwrap_or_default(),
            description: string(option, "description").unwrap_or_default(),
        })
        .collect()
}

fn paths(diffs: &[FileDiff]) -> String {
    let paths: Vec<_> = diffs.iter().map(|diff| diff.path.as_str()).collect();
    paths.join(", ")
}

/// The server and tool a request is about. It only names the tool in its
/// message: `Allow the rcode MCP server to run tool "list_chats"?`.
fn asked_tool(params: &Value) -> Option<String> {
    let server = params["serverName"].as_str()?;
    let tool = params["message"].as_str()?.split('"').nth(1)?;
    Some(format!("{server}__{tool}"))
}

fn tool(id: String, kind: &str, item: &Value, finished: bool) -> Option<Tool> {
    let status = match item["status"].as_str() {
        Some("failed") => ToolStatus::Failed,
        Some("declined") => ToolStatus::Declined,
        _ if finished => ToolStatus::Done,
        _ => ToolStatus::Running,
    };
    let mut tool = Tool {
        id,
        status,
        ..Tool::default()
    };
    match kind {
        "commandExecution" => {
            tool.kind = ToolKind::Command;
            tool.subject = command_text(item);
            // One plain read or search says more as what it did.
            if let Some([action]) = item["commandActions"].as_array().map(Vec::as_slice) {
                match action["type"].as_str() {
                    Some("read") => {
                        tool.kind = ToolKind::Read;
                        tool.subject =
                            string(action, "path").unwrap_or_else(|| tool.subject.clone());
                    }
                    Some("search") if action["query"].is_string() => {
                        tool.kind = ToolKind::Search;
                        tool.subject = string(action, "query")?;
                    }
                    _ => {}
                }
            }
            tool.output = item["aggregatedOutput"].as_str().map(clean);
        }
        "fileChange" => {
            tool.kind = ToolKind::Edit;
            let changes = item["changes"].as_array().map_or(&[][..], Vec::as_slice);
            tool.diffs = changes
                .iter()
                .map(|change| {
                    let path = change["path"].as_str().unwrap_or_default();
                    let diff = change["diff"].as_str().unwrap_or_default();
                    match change["kind"]["type"].as_str() {
                        Some("add") => FileDiff::created(path, diff),
                        Some("delete") => FileDiff::deleted(path, diff),
                        _ => FileDiff::from_patch(path, diff),
                    }
                })
                .collect();
            tool.subject = paths(&tool.diffs);
        }
        "webSearch" => {
            tool.kind = ToolKind::Web;
            tool.subject = string(item, "query").unwrap_or_default();
        }
        "mcpToolCall" => {
            tool.subject = [string(item, "server"), string(item, "tool")]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" · ");
            tool.output = string(&item["error"], "message");
            // Its apps all go through one server, so only this names them.
            let app = &item["appContext"];
            tool.integration = string(app, "appName").map(|name| Integration {
                name: Some(name),
                action: string(app, "actionName"),
                site: None,
            });
        }
        "dynamicToolCall" => tool.subject = string(item, "tool")?,
        "collabAgentToolCall" => {
            let prompt = string(item, "prompt");
            let count = item["receiverThreadIds"].as_array().map_or(0, Vec::len);
            let agents = if count == 1 { "agent" } else { "agents" };
            tool.subject = match item["tool"].as_str()? {
                "spawnAgent" => {
                    tool.kind = ToolKind::Agent;
                    tool.prompt = prompt.clone();
                    tool.agent = string(item, "model");
                    // The task's first line names it best.
                    prompt
                        .as_deref()
                        .and_then(|prompt| prompt.lines().find(|line| !line.trim().is_empty()))
                        .map_or_else(|| "Subagent".into(), |line| line.trim().to_owned())
                }
                "wait" => format!("Waiting for {count} {agents}"),
                "sendInput" | "sendMessage" | "followupTask" => format!("Message to {agents}"),
                "resumeAgent" => format!("Resume {agents}"),
                "closeAgent" => format!("Close {agents}"),
                "interruptAgent" => format!("Interrupt {agents}"),
                "listAgents" => "List agents".into(),
                other => other.to_owned(),
            };
        }
        "imageView" => {
            tool.kind = ToolKind::Read;
            tool.subject = string(item, "path")?;
        }
        "imageGeneration" => tool.subject = "Image generation".into(),
        "contextCompaction" => tool.subject = "Context compaction".into(),
        _ => return None,
    }
    Some(tool)
}
