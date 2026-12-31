//! rcode's own tools for the agents it runs, over MCP (FR-OR-6).
//!
//! The window owns the chats, so it also owns the tools: it says which there
//! are, and answers each call. This only carries them to the CLIs, over HTTP on
//! this computer, and tells which chat is calling. T3 Code gives its agents
//! theirs the same way.
use super::sessions::event::Access;
use crate::app::{AppHandle, State};
use crate::{cli::environment, mcp};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    io::{Read, Write},
    sync::{
        Arc, Mutex, OnceLock, PoisonError, RwLock,
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};
use tiny_http::{Header, Method, Request, Response, Server};

/// What the CLIs know the server as, and call its tools after.
pub const SERVER: &str = "rcode";
/// Where a CLI finds the token of its chat.
pub const TOKEN_VARIABLE: &str = "RCODE_TOOLS_TOKEN";
/// Longest a call may take. Making a worktree is the slowest thing one does.
pub const CALL_TIMEOUT: Duration = Duration::from_secs(120);
/// The one tool that waits for the person, for up to an hour (FR-AG-7).
pub const PATIENT_TOOL: &str = "request_secret";
/// Longest it may take, and what the CLIs that can wait that long are told.
/// T3 Code gives its own the same.
pub const PATIENT_TIMEOUT: Duration = Duration::from_secs(65 * 60);
/// How often a call that waits says it's still there, so that no client takes
/// the quiet for a connection that went away.
const KEEP_ALIVE: Duration = Duration::from_secs(15);
/// How often a call looks whether its agent is still there.
const POLL: Duration = Duration::from_secs(1);
const TOOLS: &str = "/mcp";
/// The MCP servers of Settings, which the agent reaches here too.
const RELAY: &str = "/servers/";
const MAX_BODY: u64 = 1024 * 1024;
/// The versions of MCP this speaks, the latest first.
const PROTOCOLS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

/// Which of rcode's tools an agent gets.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolSet {
    /// Only the servers of Settings, as a session outside a chat.
    #[default]
    None,
    /// What a task from another computer may use: asking for a secret.
    Secrets,
    /// What a task handed to another agent may use: reading chats too.
    Task,
    /// Every tool, as a chat's own agent.
    All,
}

/// The tools a task from another computer gets. `awayTools` in tools.ts has the
/// same.
const AWAY_TOOLS: [&str; 1] = [PATIENT_TOOL];
/// The tools a task gets, since it controls nothing of rcode. `taskTools` in
/// tools.ts has the same.
const TASK_TOOLS: [&str; 4] = [PATIENT_TOOL, "list_chats", "search_chats", "read_chat"];

impl ToolSet {
    /// Whether an agent with these tools may see and call this one.
    fn has(self, tool: &str) -> bool {
        match self {
            Self::None => false,
            Self::Secrets => AWAY_TOOLS.contains(&tool),
            Self::Task => TASK_TOOLS.contains(&tool),
            Self::All => true,
        }
    }
}

/// What a chat's agent needs to reach the tools.
#[derive(Clone)]
pub struct ToolAccess {
    pub url: String,
    pub token: String,
    /// Every tool, and whether it changes nothing.
    tools: Arc<HashMap<String, bool>>,
}

impl ToolAccess {
    /// Where the MCP servers of Settings are, before their names.
    pub fn relay(&self) -> String {
        format!("{}{RELAY}", self.url.trim_end_matches(TOOLS))
    }

    /// The tools that change nothing.
    pub fn reading(&self) -> impl Iterator<Item = &str> {
        let reads = self.tools.iter().filter(|(_, reads)| **reads);
        reads.map(|(name, _)| name.as_str())
    }

    /// Whether a call can go ahead without asking, or `None` when it isn't one
    /// of these tools. Whatever an agent starts gets no more access than it
    /// has, and asks for the rest itself.
    pub fn allows(&self, access: Access, name: &str) -> Option<bool> {
        let reads = *self.tools.get(own_name(name)?)?;
        Some(reads || access != Access::Ask)
    }

    /// How rcode writes a call of one of these tools, whatever the CLI does.
    pub fn title(&self, name: &str) -> Option<String> {
        let name = own_name(name).filter(|name| self.tools.contains_key(*name))?;
        Some(format!("{SERVER} · {name}"))
    }
}

/// Reads the ways CLIs write a server and its tool: `mcp__rcode__list_chats`,
/// `rcode__list_chats` or `rcode · list_chats`.
fn own_name(name: &str) -> Option<&str> {
    let rest = name.strip_prefix("mcp__").unwrap_or(name);
    let rest = rest.strip_prefix(SERVER)?;
    let tool = rest.trim_start_matches(|ch: char| !ch.is_ascii_alphanumeric());
    (tool.len() < rest.len()).then_some(tool)
}

/// Screen content can go back to an agent without becoming a saved tool result.
/// CLIs also write it as `device_snapshot (rcode MCP Server)`.
pub fn reads_device_screen(name: &str) -> bool {
    let name = name.trim();
    let name = match name.split_once(" (") {
        Some((tool, server)) if server.starts_with(SERVER) => tool,
        Some(_) => return false,
        None => name,
    };
    matches!(
        own_name(name).unwrap_or(name),
        "device_snapshot" | "device_screenshot"
    )
}

struct Call {
    chat: String,
    tool: String,
    arguments: Value,
    /// Set once the agent no longer waits for it.
    gone: Arc<AtomicBool>,
}

/// How long a call of a tool may take.
fn timeout_of(tool: &str) -> Duration {
    if tool == PATIENT_TOOL {
        PATIENT_TIMEOUT
    } else {
        CALL_TIMEOUT
    }
}

/// What a call gets back: text, and a picture when the tool took one.
#[derive(Debug, PartialEq)]
struct Answer {
    text: String,
    image: Option<Image>,
}

#[derive(Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Image {
    /// Base64, as MCP sends it.
    data: String,
    mime_type: String,
}

type Handler = dyn Fn(Call) -> Result<Answer, String> + Send + Sync;
/// Passes a request on to the server with this name.
type Relay = dyn Fn(&str, Request) + Send + Sync;

/// Who a token belongs to.
#[derive(Clone)]
struct Caller {
    chat: String,
    /// Which of rcode's tools it may list and call.
    tools: ToolSet,
}

/// What the server and the window share.
#[derive(Default)]
struct Shared {
    /// The tools as the window describes them, and how to use them.
    offer: RwLock<Offer>,
    /// Which chat each token belongs to. They are never saved.
    callers: Mutex<HashMap<String, Caller>>,
}

#[derive(Default)]
struct Offer {
    instructions: String,
    /// What a task reads, about the only tool it gets.
    task_instructions: String,
    tools: Vec<Value>,
}

#[derive(Default)]
pub struct AgentTools {
    shared: Arc<Shared>,
    /// Where the server listens, once the first agent needed it.
    port: OnceLock<u16>,
    calls: Arc<Calls>,
}

/// The calls the window hasn't answered.
#[derive(Default)]
struct Calls {
    next: AtomicU64,
    open: Mutex<OpenCalls>,
}

#[derive(Default)]
struct OpenCalls {
    /// Whether there is a page that answers. Calls wait for one meanwhile.
    is_answered: bool,
    waiting: HashMap<u64, WaitingCall>,
}

struct WaitingCall {
    answer: mpsc::Sender<Result<Answer, String>>,
    chat: String,
    event: CallEvent,
    /// Whether a page got it.
    is_taken: bool,
}

/// What an agent reads when its session ended in the middle of its call.
const STOPPED: &str = "The agent stopped, so rcode stopped waiting for this.";

/// What an agent reads when the page left in the middle of its call.
const CUT_OFF: &str = "rcode moved to another window while it did this, so it may or may not have \
                       happened. Check before you try again.";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CallEvent {
    id: u64,
    chat_id: String,
    tool: String,
    arguments: Value,
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl AgentTools {
    /// Lets a chat's agent use the servers of Settings, and the ones of
    /// rcode's own tools that `tools` says. The token it had stops working.
    pub fn admit(&self, app: &AppHandle, chat: &str, tools: ToolSet) -> Result<ToolAccess, String> {
        let port = match self.port.get() {
            Some(port) => *port,
            None => {
                let (app, calls) = (app.clone(), Arc::clone(&self.calls));
                let servers = app.clone();
                let handler = Arc::new(move |call| calls.ask_window(&app, call));
                let relay = Arc::new(move |name: &str, request| match mcp::store(&servers) {
                    Ok(store) => mcp::relay(&store, &environment::get(false), name, request),
                    Err(_) => refuse(request, 500),
                });
                let port = serve(Arc::clone(&self.shared), handler, relay)?;
                // Two agents can start at once. Either server will do.
                *self.port.get_or_init(|| port)
            }
        };
        self.shared.admit(port, chat, tools)
    }

    /// Stops a chat's agent from using the tools, and ends the calls it waits
    /// for, so none of them holds a thread for an hour.
    pub fn dismiss(&self, chat: &str) {
        lock(&self.shared.callers).retain(|_, caller| caller.chat != chat);
        self.calls.end_chat(chat);
    }

    /// The page that answers is gone. Calls wait for the next one.
    pub fn pause(&self) {
        lock(&self.calls.open).is_answered = false;
    }
}

impl Shared {
    fn admit(&self, port: u16, chat: &str, set: ToolSet) -> Result<ToolAccess, String> {
        let mut bytes = [0_u8; 32];
        getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
        let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        let mut callers = lock(&self.callers);
        callers.retain(|_, caller| caller.chat != chat);
        let caller = Caller {
            chat: chat.to_owned(),
            tools: set,
        };
        callers.insert(token.clone(), caller);
        let offer = self.offer.read().unwrap_or_else(PoisonError::into_inner);
        let tools = offer
            .tools
            .iter()
            .filter_map(|tool| {
                let reads = tool["annotations"]["readOnlyHint"] == true;
                let name = tool["name"].as_str().filter(|name| set.has(name))?;
                Some((name.to_owned(), reads))
            })
            .collect();
        Ok(ToolAccess {
            url: format!("http://127.0.0.1:{port}{TOOLS}"),
            token,
            tools: Arc::new(tools),
        })
    }
}

impl Calls {
    fn ask_window(&self, app: &AppHandle, call: Call) -> Result<Answer, String> {
        let send = |event: &CallEvent| app.emit("agent-tool-call", event).is_ok();
        self.ask(call, send, |id| {
            // The page stops waiting too, so the answer goes another way.
            let _ = app.emit("agent-tool-call-ended", json!({"id": id}));
        })
    }

    /// Hands a call to the page with `send`, and waits for its answer as long
    /// as its tool may take, or until the agent is gone, when `ended` says so.
    fn ask(
        &self,
        call: Call,
        send: impl Fn(&CallEvent) -> bool,
        ended: impl FnOnce(u64),
    ) -> Result<Answer, String> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (answer, answered) = mpsc::channel();
        let deadline = Instant::now() + timeout_of(&call.tool);
        let event = CallEvent {
            id,
            chat_id: call.chat.clone(),
            tool: call.tool,
            arguments: call.arguments,
        };
        {
            let mut open = lock(&self.open);
            let is_taken = open.is_answered && send(&event);
            open.waiting.insert(
                id,
                WaitingCall {
                    answer,
                    chat: call.chat,
                    event,
                    is_taken,
                },
            );
        }
        let result = loop {
            let left = deadline.saturating_duration_since(Instant::now());
            match answered.recv_timeout(left.min(POLL)) {
                Ok(result) => break result,
                Err(mpsc::RecvTimeoutError::Timeout) if left > POLL => {
                    if call.gone.load(Ordering::Relaxed) {
                        lock(&self.open).waiting.remove(&id);
                        ended(id);
                        return Err(STOPPED.to_owned());
                    }
                }
                Err(_) => break Err("rcode took too long to answer.".to_owned()),
            }
        };
        lock(&self.open).waiting.remove(&id);
        result
    }

    /// Ends the calls a chat's agent waits for.
    fn end_chat(&self, chat: &str) {
        lock(&self.open).waiting.retain(|_, call| {
            if call.chat != chat {
                return true;
            }
            let _ = call.answer.send(Err(STOPPED.into()));
            false
        });
    }

    /// Hands a page that starts the calls nobody answered. One the page before
    /// took is asked again only when `reads` says that it changes nothing.
    fn resume(&self, reads: impl Fn(&str) -> bool, send: impl Fn(&CallEvent) -> bool) {
        let mut open = lock(&self.open);
        open.is_answered = true;
        open.waiting.retain(|_, call| {
            if call.is_taken && !reads(&call.event.tool) {
                let _ = call.answer.send(Err(CUT_OFF.into()));
                return false;
            }
            call.is_taken = send(&call.event);
            true
        });
    }
}

/// Says which tools agents have, and that the page listens for their calls. The
/// window does it before it starts any.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn offer_agent_tools(
    app: AppHandle,
    state: State<'_, AgentTools>,
    instructions: String,
    task_instructions: Option<String>,
    tools: Vec<Value>,
) {
    let reading: HashSet<String> = tools
        .iter()
        .filter(|tool| tool["annotations"]["readOnlyHint"] == true)
        .filter_map(|tool| Some(tool["name"].as_str()?.to_owned()))
        .collect();
    *state
        .shared
        .offer
        .write()
        .unwrap_or_else(PoisonError::into_inner) = Offer {
        instructions,
        task_instructions: task_instructions.unwrap_or_default(),
        tools,
    };
    state.calls.resume(
        |tool| reading.contains(tool),
        |event| app.emit("agent-tool-call", event).is_ok(),
    );
}

/// Answers a call an agent made, with what it gets to read.
#[cfg_attr(feature = "desktop", tauri::command)]
pub fn answer_agent_tool(
    state: State<'_, AgentTools>,
    id: u64,
    text: String,
    is_error: bool,
    image: Option<Image>,
) {
    if let Some(call) = lock(&state.calls.open).waiting.remove(&id) {
        let _ = call.answer.send(if is_error {
            Err(text)
        } else {
            Ok(Answer { text, image })
        });
    }
}

/// Listens on a free port that only this computer reaches.
fn serve(shared: Arc<Shared>, handler: Arc<Handler>, relay: Arc<Relay>) -> Result<u16, String> {
    let server = Server::http("127.0.0.1:0").map_err(|error| error.to_string())?;
    let port = server
        .server_addr()
        .to_ip()
        .ok_or("The tools have no address.")?
        .port();
    thread::spawn(move || {
        for request in server.incoming_requests() {
            let (shared, handler) = (Arc::clone(&shared), Arc::clone(&handler));
            let relay = Arc::clone(&relay);
            // A call can wait for another agent, and others go on meanwhile.
            thread::spawn(move || respond(request, shared, handler, &*relay));
        }
    });
    Ok(port)
}

fn respond(mut request: Request, shared: Arc<Shared>, handler: Arc<Handler>, relay: &Relay) {
    let caller = match authenticate(&request, &shared) {
        Ok(caller) => caller,
        Err(status) => return refuse(request, status),
    };
    if let Some(name) = request.url().strip_prefix(RELAY).map(str::to_owned) {
        return relay(&name, request);
    }
    if request.url() != TOOLS || caller.tools == ToolSet::None {
        return refuse(request, 404);
    }
    let message = match read(&mut request) {
        Ok(message) => message,
        Err(status) => return refuse(request, status),
    };
    if is_patient(&message) && accepts_stream(&request) {
        return stream(request, message, caller, shared, handler, KEEP_ALIVE);
    }
    // Nobody notices a plain answer's connection going: it ends in time anyway.
    let gone = Arc::new(AtomicBool::new(false));
    let (status, body) = match reply(&message, &caller, &shared, &*handler, &gone) {
        Some(body) => (200, Some(body)),
        None => (202, None),
    };
    let text = body.map(|body| body.to_string()).unwrap_or_default();
    let mut response = Response::from_string(text).with_status_code(status);
    if let Ok(json) = Header::from_bytes("Content-Type", "application/json") {
        response.add_header(json);
    }
    let _ = request.respond(response);
}

/// Whether a message calls the tool that waits for the person.
fn is_patient(message: &Value) -> bool {
    message["method"] == "tools/call" && message["params"]["name"] == PATIENT_TOOL
}

fn accepts_stream(request: &Request) -> bool {
    request.headers().iter().any(|header| {
        header.field.equiv("Accept") && header.value.as_str().contains("text/event-stream")
    })
}

/// Answers a call as a stream of server-sent events, with a comment every
/// `every` until the answer comes. HTTP clients give up on a response that
/// stays quiet, Node's and Bun's after five minutes, and a write that fails
/// says that the agent is gone.
fn stream(
    request: Request,
    message: Value,
    caller: Caller,
    shared: Arc<Shared>,
    handler: Arc<Handler>,
    every: Duration,
) {
    let gone = Arc::new(AtomicBool::new(false));
    let (sender, answered) = mpsc::channel();
    let waits = Arc::clone(&gone);
    thread::spawn(move || {
        let _ = sender.send(reply(&message, &caller, &shared, &*handler, &waits));
    });
    // tiny_http holds chunks back until it has 8 KiB, so it's written here.
    let mut writer = request.into_writer();
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\
                Cache-Control: no-cache\r\nTransfer-Encoding: chunked\r\n\r\n";
    let mut is_open = writer
        .write_all(head.as_bytes())
        .and_then(|()| writer.flush())
        .is_ok();
    let mut chunk = |text: &str, is_last: bool| -> std::io::Result<()> {
        if !text.is_empty() {
            write!(writer, "{:x}\r\n{text}\r\n", text.len())?;
        }
        if is_last {
            // An empty chunk ends the body.
            writer.write_all(b"0\r\n\r\n")?;
        }
        writer.flush()
    };
    while is_open {
        match answered.recv_timeout(every) {
            Ok(body) => {
                let event = body.map(|body| format!("event: message\ndata: {body}\n\n"));
                let _ = chunk(&event.unwrap_or_default(), true);
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {
                is_open = chunk(": keep-alive\n\n", false).is_ok();
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                let _ = chunk("", true);
                break;
            }
        }
    }
    if !is_open {
        gone.store(true, Ordering::Relaxed);
    }
}

fn refuse(request: Request, status: u16) {
    let _ = request.respond(Response::empty(status));
}

/// Who is calling, or the status that refuses it.
fn authenticate(request: &Request, shared: &Shared) -> Result<Caller, u16> {
    let header = |name: &'static str| {
        request
            .headers()
            .iter()
            .find(|header| header.field.equiv(name))
            .map(|header| header.value.as_str().to_owned())
    };
    // Only pages send it, and no page has any business here.
    if header("Origin").is_some() {
        return Err(403);
    }
    header("Authorization")
        .and_then(|value| {
            let token = value.strip_prefix("Bearer ")?.to_owned();
            lock(&shared.callers).get(&token).cloned()
        })
        .ok_or(401)
}

/// The message of a call, or the status that refuses it.
fn read(request: &mut Request) -> Result<Value, u16> {
    // There is nothing to stream or to end: every answer comes with its call.
    if *request.method() != Method::Post {
        return Err(405);
    }
    let mut body = Vec::new();
    request
        .as_reader()
        .take(MAX_BODY + 1)
        .read_to_end(&mut body)
        .map_err(|_| 400_u16)?;
    if body.len() as u64 > MAX_BODY {
        return Err(413);
    }
    serde_json::from_slice(&body).map_err(|_| 400)
}

/// Answers a message of the protocol, or `None` for one that needs no answer.
fn reply(
    message: &Value,
    caller: &Caller,
    shared: &Shared,
    handler: &Handler,
    gone: &Arc<AtomicBool>,
) -> Option<Value> {
    let id = message.get("id").filter(|id| !id.is_null())?;
    let params = &message["params"];
    let offer = || shared.offer.read().unwrap_or_else(PoisonError::into_inner);
    let result = match message["method"].as_str()? {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            let version = PROTOCOLS
                .into_iter()
                .find(|version| *version == asked)
                .unwrap_or(PROTOCOLS[0]);
            Ok(json!({
                "protocolVersion": version,
                "capabilities": {"tools": {}},
                "serverInfo": {"name": SERVER, "version": env!("CARGO_PKG_VERSION")},
                "instructions": match caller.tools {
                    ToolSet::All => offer().instructions.clone(),
                    _ => offer().task_instructions.clone(),
                },
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => {
            let offer = offer();
            let tools: Vec<&Value> = (offer.tools.iter())
                .filter(|tool| caller.tools.has(tool["name"].as_str().unwrap_or_default()))
                .collect();
            Ok(json!({ "tools": tools }))
        }
        "tools/call" => {
            let tool = params["name"].as_str().unwrap_or_default().to_owned();
            // A task can't call a tool it wasn't shown, even by its name.
            let is_known =
                caller.tools.has(&tool) && offer().tools.iter().any(|known| known["name"] == *tool);
            if is_known {
                let answer = handler(Call {
                    chat: caller.chat.clone(),
                    tool,
                    arguments: params.get("arguments").cloned().unwrap_or(json!({})),
                    gone: Arc::clone(gone),
                });
                let is_error = answer.is_err();
                let Answer { text, image } =
                    answer.unwrap_or_else(|text| Answer { text, image: None });
                let mut content = vec![json!({"type": "text", "text": text})];
                if let Some(Image { data, mime_type }) = image {
                    content.push(json!({"type": "image", "data": data, "mimeType": mime_type}));
                }
                Ok(json!({"content": content, "isError": is_error}))
            } else {
                Err((-32602, "rcode has no tool with that name"))
            }
        }
        _ => Err((-32601, "rcode doesn't support this request")),
    };
    Some(match result {
        Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
        Err((code, message)) => {
            json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}})
        }
    })
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// A server with one tool that reads and one that acts, and the calls that
    /// reach it.
    pub fn sample(chat: &str) -> (ToolAccess, mpsc::Receiver<(String, String, Value)>) {
        let shared = Arc::new(Shared::default());
        *shared.offer.write().unwrap() = Offer {
            instructions: "Use them.".into(),
            task_instructions: "Ask for secrets.".into(),
            tools: ["list_chats", "delegate_task"]
                .map(|name| {
                    json!({
                        "name": name,
                        "description": format!("Test tool {name}. Call it when asked."),
                        "inputSchema": {"type": "object", "properties": {"task": {"type": "string"}}},
                        "annotations": {"readOnlyHint": name == "list_chats"},
                    })
                })
                .into(),
        };
        let (sender, calls) = mpsc::channel();
        let sender = Mutex::new(sender);
        let handler = Arc::new(move |call: Call| {
            let _ = lock(&sender).send((call.chat, call.tool, call.arguments));
            Ok(Answer {
                text: "The secret word is marmalade.".to_owned(),
                image: Some(Image {
                    data: "AAAA".to_owned(),
                    mime_type: "image/jpeg".to_owned(),
                }),
            })
        });
        let relay = Arc::new(|name: &str, request: Request| {
            let _ = request.respond(Response::from_string(json!({"relayed": name}).to_string()));
        });
        let port = serve(Arc::clone(&shared), handler, relay).unwrap();
        (shared.admit(port, chat, ToolSet::All).unwrap(), calls)
    }

    /// A server with only `request_secret`, which answers after `wait`.
    pub fn patient(chat: &str, wait: Duration) -> ToolAccess {
        let shared = Arc::new(Shared::default());
        *shared.offer.write().unwrap() = Offer {
            instructions: "Use them.".into(),
            task_instructions: "Ask for secrets.".into(),
            tools: vec![json!({
                "name": PATIENT_TOOL,
                "description": "Asks the person for a secret. It can take a long time.",
                "inputSchema": {"type": "object", "properties": {"label": {"type": "string"}}},
                "annotations": {"readOnlyHint": true},
            })],
        };
        let handler = Arc::new(move |call: Call| {
            let started = Instant::now();
            while started.elapsed() < wait && !call.gone.load(Ordering::Relaxed) {
                thread::sleep(POLL);
            }
            println!("  answered after {:?}", started.elapsed());
            Ok(Answer {
                text: "The secret word is marmalade.".to_owned(),
                image: None,
            })
        });
        let relay = Arc::new(|_: &str, request| refuse(request, 404));
        let port = serve(Arc::clone(&shared), handler, relay).unwrap();
        shared.admit(port, chat, ToolSet::All).unwrap()
    }

    fn post(tools: &ToolAccess, token: &str, body: &Value) -> (u16, Value) {
        let response = reqwest::blocking::Client::new()
            .post(&tools.url)
            .bearer_auth(token)
            .json(body)
            .send()
            .unwrap();
        let status = response.status().as_u16();
        (status, response.json().unwrap_or(Value::Null))
    }

    #[test]
    fn answers_the_chat_a_token_belongs_to() {
        let (tools, calls) = sample("chat-1");
        let start = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2025-03-26"}});
        let (status, answer) = post(&tools, &tools.token, &start);
        assert_eq!(status, 200);
        assert_eq!(answer["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(answer["result"]["instructions"], "Use them.");
        let started = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
        assert_eq!(post(&tools, &tools.token, &started).0, 202);
        let call = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": "delegate_task", "arguments": {"task": "x"}}});
        let (_, answer) = post(&tools, &tools.token, &call);
        assert_eq!(answer["result"]["isError"], false);
        assert_eq!(
            answer["result"]["content"][1],
            json!({"type": "image", "data": "AAAA", "mimeType": "image/jpeg"})
        );
        assert_eq!(
            calls.try_recv().unwrap(),
            (
                "chat-1".into(),
                "delegate_task".into(),
                json!({"task": "x"})
            )
        );
    }

    #[test]
    fn refuses_anyone_else() {
        let (tools, calls) = sample("chat-1");
        let call = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": "delegate_task", "arguments": {}}});
        assert_eq!(post(&tools, "0000", &call).0, 401);
        let client = reqwest::blocking::Client::new();
        let page = client
            .post(&tools.url)
            .bearer_auth(&tools.token)
            .header("Origin", "http://localhost:3000")
            .json(&call)
            .send()
            .unwrap();
        assert_eq!(page.status(), 403);
        let stream = client.get(&tools.url).bearer_auth(&tools.token).send();
        assert_eq!(stream.unwrap().status(), 405);
        let unknown = json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
            "params": {"name": "rm", "arguments": {}}});
        assert_eq!(
            post(&tools, &tools.token, &unknown).1["error"]["code"],
            -32602
        );
        assert!(calls.try_recv().is_err());
    }

    #[test]
    fn the_servers_of_settings_take_the_same_token() {
        let (mut tools, _calls) = sample("chat-1");
        let token = tools.token.clone();
        tools.url = format!("{}linear", tools.relay());
        assert_eq!(post(&tools, "0000", &json!({})).0, 401);
        let answer = post(&tools, &token, &json!({}));
        assert_eq!(answer, (200, json!({"relayed": "linear"})));
    }

    #[test]
    fn a_task_gets_the_servers_but_not_the_tools() {
        let shared = Arc::new(Shared::default());
        let relay = Arc::new(|_: &str, request| refuse(request, 204));
        let handler = Arc::new(|_: Call| {
            Ok(Answer {
                text: String::new(),
                image: None,
            })
        });
        let port = serve(Arc::clone(&shared), handler, relay).unwrap();
        let mut access = shared.admit(port, "task", ToolSet::None).unwrap();
        let token = access.token.clone();
        let ping = json!({"jsonrpc": "2.0", "id": 1, "method": "ping"});
        assert_eq!(post(&access, &token, &ping).0, 404);
        access.url = format!("{}linear", access.relay());
        assert_eq!(post(&access, &token, &ping).0, 204);
    }

    #[test]
    fn a_task_only_lists_and_calls_its_own_tools() {
        let shared = Arc::new(Shared::default());
        *shared.offer.write().unwrap() = Offer {
            instructions: "Hand out tasks.".into(),
            task_instructions: "Ask for secrets.".into(),
            tools: ["delegate_task", "send_to_chat", "read_chat", PATIENT_TOOL]
                .map(|name| json!({"name": name}))
                .into(),
        };
        let (sender, called) = mpsc::channel();
        let sender = Mutex::new(sender);
        let handler = Arc::new(move |call: Call| {
            let _ = lock(&sender).send(call.tool);
            Ok(Answer {
                text: "saved".to_owned(),
                image: None,
            })
        });
        let relay = Arc::new(|_: &str, request| refuse(request, 404));
        let port = serve(Arc::clone(&shared), handler, relay).unwrap();
        let access = shared.admit(port, "task", ToolSet::Task).unwrap();
        let token = access.token.clone();

        let start = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}});
        let (_, started) = post(&access, &token, &start);
        assert_eq!(started["result"]["instructions"], "Ask for secrets.");
        let list = json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"});
        let (_, listed) = post(&access, &token, &list);
        assert_eq!(
            listed["result"]["tools"],
            json!([{"name": "read_chat"}, {"name": PATIENT_TOOL}])
        );

        let call = |name: &str| {
            json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {"name": name, "arguments": {}}})
        };
        for name in ["delegate_task", "send_to_chat"] {
            let (_, refused) = post(&access, &token, &call(name));
            assert_eq!(refused["error"]["code"], -32602);
        }
        let (_, asked) = post(&access, &token, &call(PATIENT_TOOL));
        assert_eq!(asked["result"]["content"][0]["text"], "saved");
        let away = shared.admit(port, "away", ToolSet::Secrets).unwrap();
        let (_, listed) = post(&away, &away.token, &list);
        assert_eq!(listed["result"]["tools"], json!([{"name": PATIENT_TOOL}]));
        let (_, refused) = post(&away, &away.token, &call("read_chat"));
        assert_eq!(refused["error"]["code"], -32602);
        assert_eq!(called.try_iter().collect::<Vec<_>>(), [PATIENT_TOOL]);
        assert_eq!(
            access.allows(Access::Ask, "mcp__rcode__delegate_task"),
            None
        );
        assert!(
            access
                .allows(Access::Ask, "mcp__rcode__request_secret")
                .is_some()
        );
    }

    #[test]
    fn a_new_agent_ends_the_token_of_the_one_before() {
        let state = AgentTools::default();
        let first = state.shared.admit(1, "a", ToolSet::All).unwrap();
        let other = state.shared.admit(1, "b", ToolSet::All).unwrap();
        let second = state.shared.admit(1, "a", ToolSet::All).unwrap();
        let known = |access: &ToolAccess| lock(&state.shared.callers).contains_key(&access.token);
        assert_eq!([&first, &other, &second].map(known), [false, true, true]);
        state.dismiss("a");
        assert_eq!([&other, &second].map(known), [true, false]);
    }

    #[test]
    fn calls_wait_for_a_page_and_never_act_twice() {
        let calls = Calls::default();
        let ask = |id, tool: &str, is_taken| {
            let (answer, answered) = mpsc::channel();
            let event = CallEvent {
                id,
                chat_id: "a".into(),
                tool: tool.into(),
                arguments: json!({}),
            };
            lock(&calls.open).waiting.insert(
                id,
                WaitingCall {
                    answer,
                    chat: "a".into(),
                    event,
                    is_taken,
                },
            );
            answered
        };
        let new = ask(1, "delegate_task", false);
        let acting = ask(2, "delegate_task", true);
        let reading = ask(3, "list_chats", true);
        let sent = Mutex::new(Vec::new());
        calls.resume(
            |tool| tool == "list_chats",
            |event| {
                lock(&sent).push(event.id);
                true
            },
        );
        let mut sent = sent.into_inner().unwrap();
        sent.sort_unstable();
        assert_eq!(sent, [1, 3]);
        assert_eq!(acting.try_recv().unwrap(), Err(CUT_OFF.into()));
        assert!(new.try_recv().is_err());
        assert!(reading.try_recv().is_err());
    }

    fn call(tool: &str, gone: &Arc<AtomicBool>) -> Call {
        Call {
            chat: "a".into(),
            tool: tool.into(),
            arguments: json!({}),
            gone: Arc::clone(gone),
        }
    }

    #[test]
    fn only_a_secret_waits_longer_than_a_call() {
        assert_eq!(timeout_of("request_secret"), PATIENT_TIMEOUT);
        assert_eq!(timeout_of("delegate_task"), CALL_TIMEOUT);
        assert!(PATIENT_TIMEOUT > Duration::from_secs(60 * 60));
    }

    #[test]
    fn a_call_ends_when_its_agent_goes() {
        let calls = Arc::new(Calls::default());
        lock(&calls.open).is_answered = true;
        let gone = Arc::new(AtomicBool::new(false));
        let (ended, told) = mpsc::channel();
        let waiting = {
            let (calls, call) = (Arc::clone(&calls), call("request_secret", &gone));
            thread::spawn(move || calls.ask(call, |_| true, move |id| ended.send(id).unwrap()))
        };
        thread::sleep(Duration::from_millis(50));
        gone.store(true, Ordering::Relaxed);
        assert_eq!(waiting.join().unwrap(), Err(STOPPED.into()));
        assert_eq!(told.recv().unwrap(), 0);
        assert!(lock(&calls.open).waiting.is_empty());
    }

    #[test]
    fn a_stopped_agent_ends_its_calls_only() {
        let calls = Arc::new(Calls::default());
        let gone = Arc::new(AtomicBool::new(false));
        let ask = |chat: &str| {
            let calls = Arc::clone(&calls);
            let mut call = call("request_secret", &gone);
            call.chat = chat.into();
            thread::spawn(move || calls.ask(call, |_| false, |_| ()))
        };
        let (mine, other) = (ask("a"), ask("b"));
        while lock(&calls.open).waiting.len() < 2 {
            thread::yield_now();
        }
        calls.end_chat("a");
        assert_eq!(mine.join().unwrap(), Err(STOPPED.into()));
        assert_eq!(lock(&calls.open).waiting.len(), 1);
        calls.end_chat("b");
        assert!(other.join().unwrap().is_err());
    }

    /// A server that answers its one request with [`stream`], every 20 ms.
    fn streaming(handler: Arc<Handler>) -> u16 {
        let server = Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        thread::spawn(move || {
            let request = server.recv().unwrap();
            let message = json!({"jsonrpc": "2.0", "id": 7, "method": "tools/call",
                "params": {"name": PATIENT_TOOL, "arguments": {}}});
            let shared = Arc::new(Shared::default());
            *shared.offer.write().unwrap() = Offer {
                instructions: String::new(),
                task_instructions: String::new(),
                tools: vec![json!({"name": PATIENT_TOOL})],
            };
            let caller = Caller {
                chat: "a".into(),
                tools: ToolSet::All,
            };
            stream(
                request,
                message,
                caller,
                shared,
                handler,
                Duration::from_millis(20),
            );
        });
        port
    }

    #[test]
    fn a_secret_is_answered_as_events_with_comments_until_then() {
        let handler = Arc::new(|_: Call| {
            thread::sleep(Duration::from_millis(150));
            Ok(Answer {
                text: "saved".to_owned(),
                image: None,
            })
        });
        let port = streaming(handler);
        let response = reqwest::blocking::Client::new()
            .post(format!("http://127.0.0.1:{port}/mcp"))
            .header("Accept", "application/json, text/event-stream")
            .body("{}")
            .send()
            .unwrap();
        assert_eq!(response.headers()["content-type"], "text/event-stream");
        let body = response.text().unwrap();
        assert!(body.starts_with(": keep-alive\n\n"), "{body}");
        let data = body.rsplit_once("event: message\ndata: ").unwrap().1;
        let answer: Value = serde_json::from_str(data.trim()).unwrap();
        assert_eq!(answer["id"], 7);
        assert_eq!(answer["result"]["content"][0]["text"], "saved");
    }

    #[test]
    fn a_stream_says_when_its_agent_went_away() {
        let (told, gone) = mpsc::channel();
        let told = Mutex::new(told);
        let handler = Arc::new(move |call: Call| {
            while !call.gone.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(5));
            }
            let _ = lock(&told).send(());
            Err(STOPPED.to_owned())
        });
        let port = streaming(handler);
        let mut client = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        let request = "POST /mcp HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\n{}";
        client.write_all(request.as_bytes()).unwrap();
        let mut head = [0_u8; 16];
        client.read_exact(&mut head).unwrap();
        assert!(head.starts_with(b"HTTP/1.1 200"));
        drop(client);
        assert!(gone.recv_timeout(Duration::from_secs(5)).is_ok());
    }

    #[test]
    fn only_asks_about_what_acts() {
        let (tools, _calls) = sample("a");
        let ask = |name| tools.allows(Access::Ask, name);
        assert_eq!(ask("mcp__rcode__list_chats"), Some(true));
        assert_eq!(ask("rcode__list_chats"), Some(true));
        assert_eq!(ask("rcode · delegate_task"), Some(false));
        assert_eq!(
            tools.allows(Access::Edits, "rcode__delegate_task"),
            Some(true)
        );
        for other in [
            "mcp__rcode__rm",
            "rcodelist_chats",
            "mcp__github__list_chats",
        ] {
            assert_eq!(ask(other), None);
        }
    }
}
