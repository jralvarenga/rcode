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
    collections::HashMap,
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
}

async fn own_page(
    State(app): State<AppHandle>,
    Query(query): Query<OwnQuery>,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !is_own(&app, &query.token) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let kind = if query.engine {
        Kind::Engine
    } else {
        Kind::Window
    };
    accept(app, upgrade, kind, None)
}

#[derive(Deserialize)]
struct DeviceQuery {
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
        Some(device) => accept(app, upgrade, Kind::Window, Some(device)),
        None => StatusCode::UNAUTHORIZED.into_response(),
    }
}

fn accept(
    app: AppHandle,
    upgrade: WebSocketUpgrade,
    kind: Kind,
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

/// Runs a page's commands until it leaves or another one takes its place.
async fn serve(app: AppHandle, mut socket: WebSocket, kind: Kind, device: Option<String>) {
    let (outgoing, mut waiting) = unbounded_channel();
    let candidate = Candidate {
        kind,
        device: device.clone(),
        outgoing: outgoing.clone(),
    };
    let server = app.state::<Server>();
    let id = match server.seat.take(candidate).await {
        Ok(id) => id,
        Err(reason) => {
            let refusal = json!({"refused": reason}).to_string();
            let _ = timeout(SLOWEST_WRITE, socket.send(Message::Text(refusal.into()))).await;
            return;
        }
    };
    // Its computer can be removed while it waits for the seat.
    if let Some(device) = &device
        && !remote::may_have_window(&app, device).await
    {
        server.seat.remove(id);
        return;
    }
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
            message = waiting.recv() => {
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
                let Some((id, call)) = request.map(|(request, bytes)| (request.id, Call {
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
                let outgoing = outgoing.clone();
                // It goes on when the page leaves, so what it saves is saved.
                async_runtime::spawn(async move {
                    let answer = match calls::run(call).await {
                        Ok(body) => frame(&format!("\"id\":{id}"), body),
                        Err(error) => Outgoing::Text(json!({"id": id, "error": error}).to_string()),
                    };
                    let _ = outgoing.send(answer);
                });
            }
        }
    }
    server.seat.remove(id);
    let _ = timeout(Duration::from_secs(1), socket.send(Message::Close(None))).await;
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
    use futures_util::StreamExt;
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
        let app = app::builder(paths)
            .manage(Server::new(Arc::new(Seat::default()), TOKEN.into()))
            .build(|_, _| Ok(()));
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
