//! The socket a page reaches rcode's commands through, and the few requests
//! the app and the command line make themselves.
use super::{
    PROTOCOL, Server,
    calls::{self, Call},
    is_busy, lock,
    place::Health,
    seat::{Candidate, Kind, Outgoing, frame, parts},
};
use crate::{
    app::{AppHandle, async_runtime},
    browser::BrowserState,
    remote::{
        self, CodeFor,
        connect::{self, ConnectStatus, SignIn},
    },
};
use axum::{
    Json, Router,
    extract::{
        Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, atomic::Ordering},
    time::Duration,
};
use tokio::{
    sync::mpsc::unbounded_channel,
    time::{Instant, sleep_until, timeout},
};

/// The largest file that can be added to a chat from another page.
const LARGEST_MESSAGE: usize = 256 * 1024 * 1024;
/// Pages say something every 15 seconds, so a silent one is gone.
const SILENCE: Duration = Duration::from_secs(if cfg!(test) { 3 } else { 90 });
const SLOWEST_WRITE: Duration = Duration::from_secs(30);

/// What only this computer reaches, with the server's own token.
pub fn router(app: AppHandle) -> Router {
    Router::new()
        .route("/rcode/host", get(own_page))
        .route("/rcode/status", get(status))
        .route("/rcode/stop", post(stop))
        .route("/rcode/pair", post(pair))
        .route("/rcode/ssh", post(ssh))
        .route("/rcode/connect", get(connect_status).post(turn_on_connect))
        .route("/rcode/connect/off", post(turn_off_connect))
        .with_state(app)
}

/// What paired computers reach, along with the rest of remote access.
pub fn device_router(app: AppHandle) -> Router {
    Router::new()
        .route("/rcode/host", get(device_page))
        .with_state(app)
}

/// Compares hashes, so the time it takes says nothing about the token.
fn is_own(app: &AppHandle, token: &str) -> bool {
    Sha256::digest(token.as_bytes()) == Sha256::digest(app.state::<Server>().token.as_bytes())
}

fn has_token(app: &AppHandle, headers: &HeaderMap) -> bool {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok()?.strip_prefix("Bearer "))
        .is_some_and(|token| is_own(app, token))
}

async fn status(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    if !has_token(&app, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let server = app.state::<Server>();
    let page = match *server.seat.changes().borrow() {
        Some((_, Kind::Window)) => Some("window".to_owned()),
        Some((_, Kind::Engine)) => Some("engine".to_owned()),
        None => None,
    };
    let work = *lock(&server.work);
    Json(Health {
        version: env!("CARGO_PKG_VERSION").into(),
        is_busy: is_busy(&app),
        page,
        working: work.working,
        waiting: work.waiting,
    })
    .into_response()
}

#[derive(Deserialize)]
struct StopQuery {
    #[serde(default)]
    replaced: bool,
}

async fn stop(
    State(app): State<AppHandle>,
    Query(query): Query<StopQuery>,
    headers: HeaderMap,
) -> StatusCode {
    if !has_token(&app, &headers) {
        return StatusCode::UNAUTHORIZED;
    }
    let server = app.state::<Server>();
    server.is_replaced.store(query.replaced, Ordering::Relaxed);
    server.stop.notify_one();
    StatusCode::ACCEPTED
}

#[derive(Deserialize)]
struct PairQuery {
    kind: CodeFor,
}

/// Turns remote access on and makes a code, for `rcode pair`.
async fn pair(
    State(app): State<AppHandle>,
    Query(query): Query<PairQuery>,
    headers: HeaderMap,
) -> Response {
    if !has_token(&app, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let made = async {
        remote::set_remote_enabled(app.clone(), app.state(), true).await?;
        remote::create_remote_pairing(app.clone(), app.state(), Some(query.kind)).await
    };
    match made.await {
        Ok(pairing) => Json(pairing).into_response(),
        Err(message) => (StatusCode::INTERNAL_SERVER_ERROR, message).into_response(),
    }
}

#[derive(Deserialize)]
struct SshQuery {
    #[serde(default)]
    pair: bool,
}

async fn ssh(
    State(app): State<AppHandle>,
    Query(query): Query<SshQuery>,
    headers: HeaderMap,
) -> Response {
    if !has_token(&app, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match remote::ssh_access(&app, query.pair).await {
        Ok(answer) => Json(answer).into_response(),
        Err(message) => (StatusCode::INTERNAL_SERVER_ERROR, message).into_response(),
    }
}

fn connect_answer(made: Result<ConnectStatus, String>) -> Response {
    match made {
        Ok(status) => Json(status).into_response(),
        Err(message) => (StatusCode::INTERNAL_SERVER_ERROR, message).into_response(),
    }
}

/// How T3 Connect is doing, for `rcode connect`.
async fn connect_status(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    if !has_token(&app, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    connect_answer(connect::connect_status(app.clone(), app.state()).await)
}

/// Signs in with a code, since the computer may have no browser.
async fn turn_on_connect(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    if !has_token(&app, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    connect_answer(connect::turn_on_connect(app.clone(), app.state(), SignIn::Code).await)
}

async fn turn_off_connect(State(app): State<AppHandle>, headers: HeaderMap) -> Response {
    if !has_token(&app, &headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    connect_answer(connect::turn_off_connect(app.clone(), app.state()).await)
}

#[derive(Deserialize)]
struct OwnQuery {
    #[serde(default)]
    token: String,
    #[serde(default)]
    engine: bool,
    #[serde(default)]
    preview: bool,
}

async fn own_page(
    State(app): State<AppHandle>,
    Query(query): Query<OwnQuery>,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !is_own(&app, &query.token) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if query.preview {
        return accept(app, upgrade, None, None);
    }
    let kind = if query.engine {
        Kind::Engine
    } else {
        Kind::Window
    };
    accept(app, upgrade, Some(kind), None)
}

#[derive(Deserialize)]
struct DeviceQuery {
    #[serde(default)]
    preview: bool,
    #[serde(rename = "wsTicket", default)]
    ticket: String,
}

/// The window of a paired computer or browser, which can do everything one here
/// can.
async fn device_page(
    State(app): State<AppHandle>,
    Query(query): Query<DeviceQuery>,
    upgrade: WebSocketUpgrade,
) -> Response {
    let device = remote::take_window_ticket(&app, &query.ticket).await;
    match device {
        Some(device) => {
            let kind = (!query.preview).then_some(Kind::Window);
            accept(app, upgrade, kind, Some(device))
        }
        None => StatusCode::UNAUTHORIZED.into_response(),
    }
}

fn accept(
    app: AppHandle,
    upgrade: WebSocketUpgrade,
    kind: Option<Kind>,
    device: Option<String>,
) -> Response {
    upgrade
        .max_message_size(LARGEST_MESSAGE)
        .max_frame_size(LARGEST_MESSAGE)
        .on_upgrade(move |socket| serve(app, socket, kind, device))
}

/// What a page asks for.
#[derive(Deserialize)]
struct Request {
    id: u64,
    command: String,
    #[serde(default)]
    arguments: Map<String, Value>,
    #[serde(default)]
    headers: HashMap<String, String>,
}

/// Gives each connection its own viewer names and releases them even if the
/// client closes without saying it left.
struct Viewers {
    app: AppHandle,
    prefix: String,
    active: HashSet<String>,
}

impl Viewers {
    fn scope(&self, command: &str, arguments: &mut Map<String, Value>) -> Result<String, String> {
        let viewer = arguments.get_mut("viewer").ok_or("A viewer is required.")?;
        let name = viewer
            .as_str()
            .filter(|name| !name.is_empty() && name.len() <= 100)
            .ok_or("The viewer name is invalid.")?;
        let name = format!("{}:{name}", self.prefix);
        if command == "watch_browser" {
            if self.active.len() >= 16 && !self.active.contains(&name) {
                return Err("Too many browser views are open.".into());
            }
            self.app.state::<BrowserState>().leave(&name);
        }
        *viewer = name.clone().into();
        Ok(name)
    }
}

impl Drop for Viewers {
    fn drop(&mut self) {
        let browser = self.app.state::<BrowserState>();
        for viewer in &self.active {
            browser.leave(viewer);
        }
    }
}

fn is_view_command(command: &str) -> bool {
    matches!(
        command,
        "watch_browser" | "drew_browser_frame" | "leave_browser"
    )
}

/// Runs a page's commands until it leaves or another one takes its place.
/// The local popout can watch frames without taking over the chats.
async fn serve(app: AppHandle, mut socket: WebSocket, kind: Option<Kind>, device: Option<String>) {
    let (outgoing, mut waiting) = unbounded_channel();
    let server = app.state::<Server>();
    let seat = if let Some(kind) = kind {
        let candidate = Candidate {
            kind,
            device: device.clone(),
            outgoing: outgoing.clone(),
        };
        match server.seat.take(candidate).await {
            Ok(id) => Some(id),
            Err(reason) => {
                let refusal = json!({"refused": reason}).to_string();
                let _ = timeout(SLOWEST_WRITE, socket.send(Message::Text(refusal.into()))).await;
                return;
            }
        }
    } else {
        None
    };
    // Its computer can be removed while it waits for the seat.
    if let Some(device) = &device
        && !remote::may_have_window(&app, device).await
    {
        if let Some(id) = seat {
            server.seat.remove(id);
        }
        return;
    }
    // A paired popout belongs to the window that opened it. Losing that
    // seat or revoking its device also ends the frame-only connection.
    let seat_changes = server.seat.changes();
    let mut seat_changed = seat_changes.clone();
    let owner = seat.or_else(|| seat_changes.borrow().map(|(id, _)| id));
    let may_show = || {
        if seat.is_none() && device.is_none() {
            return true;
        }
        owner.is_some_and(|id| seat_changes.borrow().is_some_and(|(now, _)| now == id))
            && device
                .as_ref()
                .is_none_or(|device| server.seat.device().as_ref() == Some(device))
    };
    if !may_show() {
        return;
    }
    let Ok(prefix) = super::place::random_token() else {
        if let Some(id) = seat {
            server.seat.remove(id);
        }
        return;
    };
    let mut viewers = Viewers {
        app: app.clone(),
        prefix,
        active: HashSet::new(),
    };
    let hello = json!({"ready": {"protocol": PROTOCOL, "version": env!("CARGO_PKG_VERSION")}});
    let _ = outgoing.send(Outgoing::Text(hello.to_string()));
    let pass: calls::Pass = {
        let outgoing = outgoing.clone();
        Arc::new(move |channel, body| {
            outgoing
                .send(frame(&format!("\"channel\":{channel}"), body))
                .map_err(|_| "The page is gone.".to_owned())
        })
    };
    // What is sent to a page doesn't say that it's still there.
    let mut heard = Instant::now();
    loop {
        tokio::select! {
            () = sleep_until(heard + SILENCE) => break,
            _ = seat_changed.changed() => {
                if !may_show() { break; }
            }
            message = waiting.recv() => {
                if !may_show() { break; }
                let message = match message {
                    Some(Outgoing::Text(text)) => Message::Text(text.into()),
                    Some(Outgoing::Bytes(bytes)) => Message::Binary(bytes.into()),
                    Some(Outgoing::Close) | None => break,
                };
                if !matches!(timeout(SLOWEST_WRITE, socket.send(message)).await, Ok(Ok(()))) {
                    break;
                }
            }
            message = socket.recv() => {
                let Some(Ok(message)) = message else { break };
                if !may_show() { break; }
                heard = Instant::now();
                let request = match &message {
                    Message::Text(text) if text.as_str() == "ping" => {
                        let _ = outgoing.send(Outgoing::Text("\"pong\"".into()));
                        continue;
                    }
                    Message::Text(text) => read(text.as_bytes(), None),
                    Message::Binary(bytes) => {
                        parts(bytes).and_then(|(header, bytes)| read(header, Some(bytes)))
                    }
                    Message::Close(_) => break,
                    Message::Ping(_) | Message::Pong(_) => continue,
                };
                let Some((id, mut call)) = request.map(|(request, bytes)| (request.id, Call {
                    app: app.clone(),
                    command: request.command,
                    arguments: request.arguments,
                    headers: request.headers,
                    bytes,
                    pass: Arc::clone(&pass),
                })) else {
                    eprintln!("rcode left out a request it can't read.");
                    continue;
                };
                if is_view_command(&call.command) {
                    // These commands are synchronous. Preserve their order and
                    // finish them before disconnect cleanup can run.
                    let watch = call.command == "watch_browser";
                    let leave = call.command == "leave_browser";
                    let result = match viewers.scope(&call.command, &mut call.arguments) {
                        Ok(viewer) => {
                            let result = calls::run(call).await;
                            if watch && result.is_ok() {
                                viewers.active.insert(viewer);
                            } else if watch || leave {
                                viewers.active.remove(&viewer);
                            }
                            result
                        }
                        Err(error) => Err(error),
                    };
                    let _ = outgoing.send(reply(id, result));
                } else if seat.is_some() {
                    let outgoing = outgoing.clone();
                    // It goes on when the page leaves, so what it saves is saved.
                    async_runtime::spawn(async move {
                        let _ = outgoing.send(reply(id, calls::run(call).await));
                    });
                } else {
                    let _ = outgoing.send(reply(id, Err("This connection only shows browser frames.".into())));
                }
            }
        }
    }
    drop(viewers);
    if let Some(id) = seat {
        server.seat.remove(id);
    }
    let _ = timeout(Duration::from_secs(1), socket.send(Message::Close(None))).await;
}

fn reply(id: u64, result: Result<crate::app::InvokeResponseBody, String>) -> Outgoing {
    match result {
        Ok(body) => frame(&format!("\"id\":{id}"), body),
        Err(error) => Outgoing::Text(json!({"id": id, "error": error}).to_string()),
    }
}

fn read(header: &[u8], bytes: Option<&[u8]>) -> Option<(Request, Option<Vec<u8>>)> {
    let request = serde_json::from_slice(header).ok()?;
    Some((request, bytes.map(<[u8]>::to_vec)))
}

#[cfg(test)]
mod tests {
    use super::super::seat::Seat;
    use super::*;
    use crate::app::{self, Paths};
    use futures_util::{SinkExt, StreamExt};
    use std::net::Ipv4Addr;
    use tokio::net::TcpListener;
    use tokio_tungstenite::{connect_async, tungstenite};

    const TOKEN: &str = "the-token-of-this-server";

    async fn listen() -> (AppHandle, String, tempfile::TempDir) {
        let folder = tempfile::tempdir().unwrap();
        let paths = Paths {
            data: folder.path().join("data"),
            home: folder.path().to_owned(),
            resources: folder.path().to_owned(),
        };
        let seat = Arc::new(Seat::default());
        let events = Arc::clone(&seat);
        let app = app::builder(paths)
            .manage(Server::new(seat, TOKEN.into()))
            .build(move |event, payload| events.emit(event, &payload));
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let host = listener.local_addr().unwrap().to_string();
        let router = router(app.clone());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        (app, host, folder)
    }

    #[tokio::test]
    async fn requests_without_the_servers_token_are_refused() {
        let (app, host, _folder) = listen().await;
        let client = reqwest::Client::new();
        let requests = [
            client.get(format!("http://{host}/rcode/status")),
            client.post(format!("http://{host}/rcode/stop")),
            client.post(format!("http://{host}/rcode/pair?kind=browser")),
            client.get(format!("http://{host}/rcode/connect")),
            client.post(format!("http://{host}/rcode/connect")),
            client.post(format!("http://{host}/rcode/connect/off")),
        ];
        for request in requests {
            let wrong = request.try_clone().unwrap().bearer_auth("another");
            for request in [request, wrong] {
                let answer = request.send().await.unwrap();
                assert_eq!(answer.status(), 401, "{}", answer.url());
            }
        }
        // Nothing asked the server to stop.
        let server = app.state::<Server>();
        let stopped = timeout(Duration::from_millis(50), server.stop.notified());
        assert!(stopped.await.is_err());
    }

    #[tokio::test]
    async fn the_servers_token_reads_how_it_is_and_stops_it() {
        let (app, host, _folder) = listen().await;
        let client = reqwest::Client::new();
        let status: Value = client
            .get(format!("http://{host}/rcode/status"))
            .bearer_auth(TOKEN)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(status["isBusy"], false);
        let connect: Value = client
            .get(format!("http://{host}/rcode/connect"))
            .bearer_auth(TOKEN)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(connect["phase"]["kind"], "off");
        let answer = client
            .post(format!("http://{host}/rcode/stop?replaced=true"))
            .bearer_auth(TOKEN)
            .send()
            .await
            .unwrap();
        assert_eq!(answer.status(), 202);
        let server = app.state::<Server>();
        let stopped = timeout(Duration::from_secs(5), server.stop.notified());
        assert!(stopped.await.is_ok());
        assert!(server.is_replaced.load(Ordering::Relaxed));
    }

    #[tokio::test]
    async fn a_page_needs_the_servers_token() {
        let (_app, host, _folder) = listen().await;
        for query in ["", "?token=another", "?engine=true"] {
            let refused = connect_async(format!("ws://{host}/rcode/host{query}")).await;
            let Err(tungstenite::Error::Http(answer)) = refused else {
                panic!("it was let in with {query:?}");
            };
            assert_eq!(answer.status(), 401);
        }
        let (mut page, _) = connect_async(format!("ws://{host}/rcode/host?token={TOKEN}"))
            .await
            .unwrap();
        let hello = page.next().await.unwrap().unwrap().into_text().unwrap();
        assert!(hello.contains("ready"), "{hello}");
    }

    type Client = tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >;

    async fn send(page: &mut Client, id: u64, command: &str, arguments: Value) {
        page.send(tungstenite::Message::Text(
            json!({ "id": id, "command": command, "arguments": arguments })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    }

    async fn answer(page: &mut Client, id: u64) -> Value {
        timeout(Duration::from_secs(10), async {
            loop {
                if let tungstenite::Message::Text(message) = page.next().await.unwrap().unwrap() {
                    let value: Value = serde_json::from_str(&message).unwrap();
                    if value["id"] == id {
                        return value;
                    }
                }
            }
        })
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn a_popout_can_only_watch_with_the_local_token() {
        let (app, host, _folder) = listen().await;
        let address = format!("ws://{host}/rcode/host");
        assert!(
            connect_async(format!("{address}?preview=true"))
                .await
                .is_err()
        );
        let (mut popout, _) = connect_async(format!("{address}?preview=true&token={TOKEN}"))
            .await
            .unwrap();
        send(
            &mut popout,
            1,
            "browser_call",
            json!({ "method": "Runtime.evaluate" }),
        )
        .await;
        assert_eq!(
            answer(&mut popout, 1).await["error"],
            "This connection only shows browser frames."
        );
        send(
            &mut popout,
            2,
            "watch_browser",
            json!({ "session": "missing", "viewer": "view", "frames": { "channel": 2 } }),
        )
        .await;
        assert_eq!(
            answer(&mut popout, 2).await["error"],
            "The browser isn't running."
        );
        assert!(app.state::<Server>().seat.changes().borrow().is_none());
    }

    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "requires RCODE_BROWSER to point to a headless shell"]
    async fn live_host_streams_frames_and_keeps_a_page_during_handover() {
        let (app, host, _folder) = listen().await;
        let program = std::env::var_os("RCODE_BROWSER").expect("set RCODE_BROWSER");
        crate::browser::start(app.clone(), Some(program.into()))
            .await
            .unwrap();
        let address = format!("ws://{host}/rcode/host?token={TOKEN}");
        let (mut main, _) = connect_async(&address).await.unwrap();
        send(&mut main, 1, "browser_call", json!({
            "method": "Target.createTarget",
            "params": { "url": "data:text/html,<h1>Page</h1><script>setInterval(()=>document.querySelector('h1').textContent=Date.now(),30)</script>" }
        })).await;
        let made = answer(&mut main, 1).await;
        let target = made["ok"]["targetId"].as_str().unwrap();
        send(&mut main, 2, "browser_call", json!({ "method": "Target.attachToTarget", "params": { "targetId": target, "flatten": true } })).await;
        let attached = answer(&mut main, 2).await;
        let session = attached["ok"]["sessionId"].as_str().unwrap();
        send(
            &mut main,
            3,
            "browser_bind_tab",
            json!({ "id": "tab", "binding": { "target": target, "session": session } }),
        )
        .await;
        assert_eq!(answer(&mut main, 3).await, json!({ "id": 3, "ok": null }));

        let (mut popout, _) = connect_async(format!("{address}&preview=true"))
            .await
            .unwrap();
        let watch =
            json!({ "session": session, "viewer": "same-name", "frames": { "channel": 99 } });
        send(&mut main, 4, "watch_browser", watch.clone()).await;
        send(&mut popout, 4, "watch_browser", watch).await;
        async fn picture(page: &mut Client) {
            timeout(Duration::from_secs(10), async {
                loop {
                    if let tungstenite::Message::Binary(bytes) = page.next().await.unwrap().unwrap()
                    {
                        let (header, image) = parts(&bytes).unwrap();
                        assert_eq!(
                            serde_json::from_slice::<Value>(header).unwrap(),
                            json!({ "channel": 99 })
                        );
                        assert_eq!(image[..2], [0xff, 0xd8]);
                        return;
                    }
                }
            })
            .await
            .unwrap();
        }
        picture(&mut main).await;
        picture(&mut popout).await;
        // The main view never acknowledges, but the second view still can.
        send(
            &mut popout,
            5,
            "drew_browser_frame",
            json!({ "viewer": "same-name" }),
        )
        .await;
        picture(&mut popout).await;
        assert!(
            timeout(Duration::from_millis(100), picture(&mut main))
                .await
                .is_err()
        );
        // A recording the page never stops is closed by the next one.
        send(
            &mut main,
            14,
            "start_browser_recording",
            json!({ "session": session }),
        )
        .await;
        let encoder = answer(&mut main, 14).await["ok"]["target"].clone();
        assert!(encoder.is_string());
        send(
            &mut main,
            10,
            "browser_call",
            json!({
                "session": session, "method": "Page.enable", "params": {}
            }),
        )
        .await;
        assert_eq!(answer(&mut main, 10).await["ok"], json!({}));
        send(
            &mut main,
            11,
            "browser_call",
            json!({
                "session": session, "method": "Runtime.evaluate",
                "params": { "expression": "confirm('Keep this open?')" }
            }),
        )
        .await;
        timeout(Duration::from_secs(2), async {
            loop {
                if let tungstenite::Message::Text(message) = main.next().await.unwrap().unwrap() {
                    let value: Value = serde_json::from_str(&message).unwrap();
                    if value["payload"]["method"] == "Page.javascriptDialogOpening" {
                        break;
                    }
                }
            }
        })
        .await
        .unwrap();
        main.close(None).await.unwrap();
        drop(main);
        let mut seat = app.state::<Server>().seat.changes();
        timeout(Duration::from_secs(2), seat.wait_for(Option::is_none))
            .await
            .unwrap()
            .unwrap();

        let (mut engine, _) = connect_async(format!("{address}&engine=true"))
            .await
            .unwrap();
        send(&mut engine, 6, "start_browser", json!({})).await;
        let tabs = answer(&mut engine, 6).await;
        assert_eq!(tabs["ok"]["tabs"]["tab"]["session"], session);
        send(
            &mut engine,
            15,
            "browser_call",
            json!({ "method": "Target.getTargets", "params": {} }),
        )
        .await;
        let targets = answer(&mut engine, 15).await["ok"]["targetInfos"].clone();
        assert!(
            targets
                .as_array()
                .unwrap()
                .iter()
                .all(|one| one["targetId"] != encoder)
        );
        send(
            &mut engine,
            12,
            "browser_call",
            json!({
                "session": session, "method": "Page.handleJavaScriptDialog",
                "params": { "accept": true }
            }),
        )
        .await;
        assert_eq!(answer(&mut engine, 12).await["ok"], json!({}));
        send(&mut engine, 13, "start_browser", json!({})).await;
        assert!(answer(&mut engine, 13).await["ok"]["tabs"]["tab"]["dialog"].is_null());
        send(&mut engine, 7, "browser_call", json!({
            "session": session, "method": "Runtime.evaluate",
            "params": { "expression": "document.querySelector('h1').textContent", "returnByValue": true }
        })).await;
        let document = answer(&mut engine, 7).await;
        assert!(
            document["ok"]["result"]["value"]
                .as_str()
                .unwrap()
                .parse::<u64>()
                .is_ok()
        );
        send(
            &mut engine,
            8,
            "browser_thumbnail",
            json!({ "session": session }),
        )
        .await;
        let thumb = answer(&mut engine, 8).await;
        assert!(thumb["ok"].as_str().unwrap().starts_with("/9j/"));
        popout.close(None).await.unwrap();
        engine.close(None).await.unwrap();
        crate::browser::shutdown(&app);
        assert_eq!(
            tabs["ok"]["tabs"]["tab"]["dialog"]["message"],
            "Keep this open?"
        );
    }

    #[tokio::test]
    async fn a_page_that_went_silent_loses_its_seat_however_much_it_is_sent() {
        let (app, host, _folder) = listen().await;
        let (mut page, _) = connect_async(format!("ws://{host}/rcode/host?token={TOKEN}"))
            .await
            .unwrap();
        page.next().await.unwrap().unwrap();
        let server = app.state::<Server>();
        let given_up = Instant::now() + SILENCE * 2;
        while server.seat.emit("news", &json!(1)).is_ok() {
            assert!(Instant::now() < given_up, "it still has the seat");
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}
