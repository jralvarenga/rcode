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
    io::Read,
    sync::{
        Arc, Mutex, OnceLock, PoisonError, RwLock,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    thread,
    time::Duration,
};
use tiny_http::{Header, Method, Request, Response, Server};

/// What the CLIs know the server as, and call its tools after.
pub const SERVER: &str = "rcode";
/// Where a CLI finds the token of its chat.
pub const TOKEN_VARIABLE: &str = "RCODE_TOOLS_TOKEN";
/// Longest a call may take. Making a worktree is the slowest thing one does.
pub const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const TOOLS: &str = "/mcp";
/// The MCP servers of Settings, which the agent reaches here too.
const RELAY: &str = "/servers/";
const MAX_BODY: u64 = 1024 * 1024;
/// The versions of MCP this speaks, the latest first.
const PROTOCOLS: [&str; 3] = ["2025-06-18", "2025-03-26", "2024-11-05"];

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

struct Call {
    chat: String,
    tool: String,
    arguments: Value,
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
    /// A task only gets the servers of Settings, not rcode's own tools.
    has_tools: bool,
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
    event: CallEvent,
    /// Whether a page got it.
    is_taken: bool,
}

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
    /// Lets a chat's agent use the servers of Settings, and with `has_tools`
    /// rcode's own tools. The token it had stops working.
    pub fn admit(
        &self,
        app: &AppHandle,
        chat: &str,
        has_tools: bool,
    ) -> Result<ToolAccess, String> {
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
        self.shared.admit(port, chat, has_tools)
    }

    /// Stops a chat's agent from using the tools.
    pub fn dismiss(&self, chat: &str) {
        lock(&self.shared.callers).retain(|_, caller| caller.chat != chat);
    }

    /// The page that answers is gone. Calls wait for the next one.
    pub fn pause(&self) {
        lock(&self.calls.open).is_answered = false;
    }
}

impl Shared {
    fn admit(&self, port: u16, chat: &str, has_tools: bool) -> Result<ToolAccess, String> {
        let mut bytes = [0_u8; 32];
        getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
        let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        let mut callers = lock(&self.callers);
        callers.retain(|_, caller| caller.chat != chat);
        let caller = Caller {
            chat: chat.to_owned(),
            has_tools,
        };
        callers.insert(token.clone(), caller);
        let offer = self.offer.read().unwrap_or_else(PoisonError::into_inner);
        let tools = offer
            .tools
            .iter()
            .filter_map(|tool| {
                let reads = tool["annotations"]["readOnlyHint"] == true;
                Some((tool["name"].as_str()?.to_owned(), reads))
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
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (answer, answered) = mpsc::channel();
        let event = CallEvent {
            id,
            chat_id: call.chat,
            tool: call.tool,
            arguments: call.arguments,
        };
        {
            let mut open = lock(&self.open);
            let is_taken = open.is_answered && app.emit("agent-tool-call", event.clone()).is_ok();
            open.waiting.insert(
                id,
                WaitingCall {
                    answer,
                    event,
                    is_taken,
                },
            );
        }
        let result = answered
            .recv_timeout(CALL_TIMEOUT)
            .unwrap_or_else(|_| Err("rcode took too long to answer.".to_owned()));
        lock(&self.open).waiting.remove(&id);
        result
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
            thread::spawn(move || respond(request, &shared, &*handler, &*relay));
        }
    });
    Ok(port)
}

fn respond(mut request: Request, shared: &Shared, handler: &Handler, relay: &Relay) {
    let caller = match authenticate(&request, shared) {
        Ok(caller) => caller,
        Err(status) => return refuse(request, status),
    };
    if let Some(name) = request.url().strip_prefix(RELAY).map(str::to_owned) {
        return relay(&name, request);
    }
    if request.url() != TOOLS || !caller.has_tools {
        return refuse(request, 404);
    }
    let message = match read(&mut request) {
        Ok(message) => message,
        Err(status) => return refuse(request, status),
    };
    let (status, body) = match reply(&message, &caller.chat, shared, handler) {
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
fn reply(message: &Value, chat: &str, shared: &Shared, handler: &Handler) -> Option<Value> {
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
                "instructions": offer().instructions,
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({"tools": offer().tools})),
        "tools/call" => {
            let tool = params["name"].as_str().unwrap_or_default().to_owned();
            let is_known = offer().tools.iter().any(|known| known["name"] == *tool);
            if is_known {
                let answer = handler(Call {
                    chat: chat.to_owned(),
                    tool,
                    arguments: params.get("arguments").cloned().unwrap_or(json!({})),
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
        (shared.admit(port, chat, true).unwrap(), calls)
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
        let mut access = shared.admit(port, "task", false).unwrap();
        let token = access.token.clone();
        let ping = json!({"jsonrpc": "2.0", "id": 1, "method": "ping"});
        assert_eq!(post(&access, &token, &ping).0, 404);
        access.url = format!("{}linear", access.relay());
        assert_eq!(post(&access, &token, &ping).0, 204);
    }

    #[test]
    fn a_new_agent_ends_the_token_of_the_one_before() {
        let state = AgentTools::default();
        let first = state.shared.admit(1, "a", true).unwrap();
        let other = state.shared.admit(1, "b", true).unwrap();
        let second = state.shared.admit(1, "a", true).unwrap();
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
