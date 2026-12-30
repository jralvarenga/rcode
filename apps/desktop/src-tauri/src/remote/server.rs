//! The part of T3 Code's server protocol that needs no chats: who this computer
//! is, pairing, and the sockets. What goes through a socket is up to the page.
use super::{
    auth::{Device, Introduction, PairError},
    hooks,
    hub::{Asker, Closed, Hub, Powers, Unanswered, now},
    network::is_nearby,
};
use axum::{
    Json, Router,
    extract::{
        ConnectInfo, DefaultBodyLimit, Form, Path, Query, Request, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use chrono::{SecondsFormat, TimeZone, Utc};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{net::SocketAddr, sync::Arc, time::Duration};
use tokio::{sync::mpsc::Receiver, time::timeout};

/// Enough for a message with a few photos, which arrive as text.
const LARGEST_MESSAGE: usize = 48 * 1024 * 1024;
pub const LARGEST_FORM: usize = 16 * 1024;
/// Apps send a ping after five quiet seconds, so a silent one is gone.
const SILENCE: Duration = Duration::from_secs(60);
/// A connection that takes this long to accept a message is dropped.
const SLOWEST_WRITE: Duration = Duration::from_secs(30);

pub const TOKEN_EXCHANGE: &str = "urn:ietf:params:oauth:grant-type:token-exchange";
pub const PAIRING_CODE: &str = "urn:t3:params:oauth:token-type:environment-bootstrap";
const ACCESS_TOKEN: &str = "urn:ietf:params:oauth:token-type:access_token";
pub const READ: &str = "orchestration:read";
pub const OPERATE: &str = "orchestration:operate";
const READ_FILES: &str = "filesystem:read";
const WRITE_FILES: &str = "filesystem:write";
const CHANGE_GIT: &str = "source-control:write";
const READ_TERMINALS: &str = "terminal:read";
const USE_TERMINALS: &str = "terminal:operate";
/// All that another computer with rcode may do.
pub const COMPUTER_SCOPE: &str = "rcode:computer";
/// A chat with its files and the work that isn't pushed.
const LARGEST_ASK: usize = 128 * 1024 * 1024;

pub fn router(hub: Arc<Hub>) -> Router {
    routes(hub, false)
}

pub fn ssh_router(hub: Arc<Hub>) -> Router {
    routes(hub, true)
}

fn routes(hub: Arc<Hub>, ssh: bool) -> Router {
    Router::new()
        .route("/.well-known/t3/environment", get(environment))
        .route("/pair", get(pair_page))
        .route("/oauth/token", post(move |State(hub): State<Arc<Hub>>, Form(request)| async move { pair(hub, request, ssh) }))
        .route("/api/auth/session", get(session))
        .route("/api/auth/websocket-ticket", post(ticket))
        .route("/api/auth/websocket-ticket/{use}", post(ticket_for))
        .route("/ws", get(socket))
        .route("/api/assets/{token}/{name}", get(super::assets::serve))
        .layer(DefaultBodyLimit::max(LARGEST_FORM))
        .route(
            "/rcode/ask",
            // The token is checked before the body is read.
            post(ask).layer(middleware::from_fn_with_state(hub.clone(), only_computers)),
        )
        .layer(DefaultBodyLimit::max(LARGEST_ASK))
        .layer(middleware::from_fn(guard))
        .with_state(hub.clone())
        .merge(hooks::router(hub).layer(middleware::from_fn(guard)))
}

/// Turns away the open internet.
pub async fn only_nearby(
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
    next: Next,
) -> Response {
    if is_nearby(peer.ip()) {
        next.run(request).await
    } else {
        StatusCode::FORBIDDEN.into_response()
    }
}

/// Turns away the open internet, and lets apps that run in a web view read the
/// answers. Nothing behind this trusts cookies, so any origin
/// may ask.
pub async fn guard(
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
    next: Next,
) -> Response {
    if !is_nearby(peer.ip()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let mut response = if request.method() == Method::OPTIONS {
        StatusCode::NO_CONTENT.into_response()
    } else {
        next.run(request).await
    };
    let headers = response.headers_mut();
    for (name, value) in [
        (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"),
        (header::ACCESS_CONTROL_ALLOW_METHODS, "GET, POST, OPTIONS"),
        (
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            "*, Authorization, DPoP",
        ),
        (header::ACCESS_CONTROL_MAX_AGE, "600"),
        (header::CACHE_CONTROL, "no-store"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

pub fn iso(ms: i64) -> String {
    Utc.timestamp_millis_opt(ms)
        .single()
        .unwrap_or_default()
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub async fn environment(State(hub): State<Arc<Hub>>) -> Json<Value> {
    Json(hub.descriptor())
}

/// For a camera that opens the link in a browser instead of the app.
async fn pair_page() -> Html<&'static str> {
    Html(include_str!("pair.html"))
}

#[derive(Deserialize)]
pub struct TokenRequest {
    grant_type: String,
    pub subject_token: String,
    subject_token_type: String,
    requested_token_type: Option<String>,
    scope: Option<String>,
    client_label: Option<String>,
    client_device_type: Option<String>,
    client_os: Option<String>,
}

impl TokenRequest {
    /// The credential, and what the app says about itself. `None` when it asks
    /// for something rcode doesn't do.
    pub fn read(self) -> Option<(String, Introduction)> {
        if self.grant_type != TOKEN_EXCHANGE
            || self.subject_token_type != PAIRING_CODE
            || self
                .requested_token_type
                .is_some_and(|kind| kind != ACCESS_TOKEN)
        {
            return None;
        }
        let asked: Option<Vec<&str>> = self
            .scope
            .as_deref()
            .map(|scope| scope.split_whitespace().collect());
        // An app that names what it needs is refused here, not later one by one.
        let introduction = Introduction {
            label: self.client_label,
            device_type: self.client_device_type,
            os: self.client_os,
            can_operate: asked.as_ref().is_none_or(|asked| asked.contains(&OPERATE)),
            can_use_terminals: asked
                .as_ref()
                .is_none_or(|asked| asked.contains(&USE_TERMINALS)),
            is_computer: asked.is_some_and(|asked| asked.contains(&COMPUTER_SCOPE)),
            is_browser: false,
        };
        Some((self.subject_token, introduction))
    }
}

/// What a new session gets back.
pub fn token_answer(token: &str, kind: &str, seconds: i64, scopes: &[&str]) -> Response {
    Json(json!({
        "access_token": token,
        "issued_token_type": ACCESS_TOKEN,
        "token_type": kind,
        "expires_in": seconds,
        "scope": scopes.join(" "),
    }))
    .into_response()
}

fn pair(hub: Arc<Hub>, request: TokenRequest, ssh: bool) -> Response {
    let Some((code, introduction)) = request.read() else {
        return invalid_request("invalid_scope");
    };
    let paired = if ssh {
        if !introduction.is_computer || !introduction.can_operate {
            return invalid_request("invalid_scope");
        }
        hub.pair_ssh(&code, introduction)
    } else {
        hub.pair(&code, introduction)
    };
    match paired {
        Ok((token, device)) => token_answer(
            &token,
            "Bearer",
            super::auth::IDLE_MS / 1000,
            &scopes(powers(&device), device.is_computer),
        ),
        Err(PairError::Invalid) => unauthorized("invalid_credential"),
        Err(PairError::TooManyTries) => StatusCode::TOO_MANY_REQUESTS.into_response(),
        Err(PairError::Failed(message)) => {
            eprintln!("rcode couldn't pair a device: {message}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

fn powers(device: &Device) -> Powers {
    Powers {
        can_operate: device.can_operate,
        can_use_terminals: device.can_use_terminals,
    }
}

/// What a device may do, in the scopes every version of T3 Code's apps knows.
/// Older ones can't read an answer with another.
pub fn scopes(powers: Powers, is_computer: bool) -> Vec<&'static str> {
    let mut scopes = vec![READ];
    if powers.can_operate {
        scopes.push(OPERATE);
    }
    if is_computer {
        scopes.push(COMPUTER_SCOPE);
    }
    if powers.can_use_terminals {
        scopes.push(USE_TERMINALS);
    }
    scopes
}

/// The same with the finer ones, which apps look at to show diffs, git and
/// terminals. Once there is a list, an app takes what isn't in it as refused.
pub fn permissions(powers: Powers, is_computer: bool) -> Vec<&'static str> {
    let mut permissions = scopes(powers, is_computer);
    permissions.push(READ_FILES);
    if powers.can_operate {
        permissions.push(WRITE_FILES);
        permissions.push(CHANGE_GIT);
    }
    if powers.can_use_terminals {
        permissions.push(READ_TERMINALS);
    }
    permissions
}

/// How apps sign in, which they read along with the settings of the computer.
pub fn auth_descriptor() -> Value {
    json!({
        "policy": "remote-reachable",
        "bootstrapMethods": ["one-time-token"],
        "sessionMethods": ["bearer-access-token"],
        "sessionCookieName": "rcode_session",
    })
}

async fn session(State(hub): State<Arc<Hub>>, headers: HeaderMap) -> Response {
    let device = bearer(&headers).and_then(|token| hub.device(token));
    let Some(device) = device else {
        // A token that no longer works has to be told apart from none at all.
        if headers.contains_key(header::AUTHORIZATION) {
            return unauthorized("invalid_credential");
        }
        return Json(json!({ "authenticated": false, "auth": auth_descriptor() })).into_response();
    };
    Json(json!({
        "authenticated": true,
        "auth": auth_descriptor(),
        "scopes": scopes(powers(&device), device.is_computer),
        "permissions": permissions(powers(&device), device.is_computer),
        "sessionMethod": "bearer-access-token",
        "sessionId": device.id,
        "expiresAt": iso(device.expires_at()),
    }))
    .into_response()
}

async fn ticket_for(
    state: State<Arc<Hub>>,
    Path(purpose): Path<String>,
    headers: HeaderMap,
) -> Response {
    if purpose != "rpc" {
        return StatusCode::NOT_FOUND.into_response();
    }
    ticket(state, headers).await
}

async fn ticket(State(hub): State<Arc<Hub>>, headers: HeaderMap) -> Response {
    let Some(token) = bearer(&headers) else {
        return unauthorized("missing_credential");
    };
    let Some(device) = hub.device(token) else {
        return unauthorized("invalid_credential");
    };
    ticket_answer(hub.create_ticket(&device.id))
}

pub fn ticket_answer(made: Result<(String, i64), String>) -> Response {
    match made {
        Ok((ticket, expires_at)) => {
            Json(json!({ "ticket": ticket, "expiresAt": iso(expires_at) })).into_response()
        }
        Err(message) => {
            eprintln!("rcode couldn't let a device connect: {message}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let value = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    scheme.eq_ignore_ascii_case("bearer").then(|| token.trim())
}

pub fn trace_id() -> String {
    format!("{:x}", now())
}

pub fn unauthorized(reason: &str) -> Response {
    let body = json!({
        "_tag": "EnvironmentAuthInvalidError",
        "code": "auth_invalid",
        "reason": reason,
        "traceId": trace_id(),
    });
    (StatusCode::UNAUTHORIZED, Json(body)).into_response()
}

pub fn invalid_request(reason: &str) -> Response {
    let body = json!({
        "_tag": "EnvironmentRequestInvalidError",
        "code": "invalid_request",
        "reason": reason,
        "traceId": trace_id(),
    });
    (StatusCode::BAD_REQUEST, Json(body)).into_response()
}

async fn only_computers(State(hub): State<Arc<Hub>>, request: Request, next: Next) -> Response {
    let device = bearer(request.headers()).and_then(|token| hub.device(token));
    match device {
        Some(device) if device.is_computer => {}
        Some(_) => return StatusCode::FORBIDDEN.into_response(),
        None => return unauthorized("invalid_credential"),
    }
    if !hub.is_ready() {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    next.run(request).await
}

#[derive(Deserialize)]
struct Ask {
    method: String,
    #[serde(default)]
    payload: Value,
}

/// Another computer's rcode asks this one's page something.
async fn ask(State(hub): State<Arc<Hub>>, Json(ask): Json<Ask>) -> Response {
    match hub.ask(Asker::Computer, ask.method, ask.payload).await {
        Ok(Ok(answer)) => Json(json!({ "ok": answer })).into_response(),
        Ok(Err(error)) => Json(json!({ "error": error })).into_response(),
        Err(Unanswered::Unasked) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        Err(Unanswered::Unknown) => StatusCode::BAD_GATEWAY.into_response(),
    }
}

#[derive(Deserialize)]
struct SocketQuery {
    #[serde(rename = "wsTicket")]
    ticket: Option<String>,
}

async fn socket(
    State(hub): State<Arc<Hub>>,
    Query(query): Query<SocketQuery>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let device = match (&query.ticket, bearer(&headers)) {
        (Some(ticket), _) => hub.take_ticket(ticket),
        (None, Some(token)) => hub.device(token),
        (None, None) => return unauthorized("missing_credential"),
    };
    let Some(device) = device else {
        return unauthorized("invalid_credential");
    };
    accept(hub, upgrade, move |hub| hub.connect(&device))
}

/// Opens the socket, and lets it in with `connect` once it's open.
pub fn accept(
    hub: Arc<Hub>,
    upgrade: WebSocketUpgrade,
    connect: impl FnOnce(&Hub) -> Option<(u64, Receiver<String>)> + Send + 'static,
) -> Response {
    if !hub.is_ready() {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    upgrade
        .max_message_size(LARGEST_MESSAGE)
        .max_frame_size(LARGEST_MESSAGE)
        .on_upgrade(async move |socket| {
            if let Some((id, outgoing)) = connect(&hub) {
                serve(&hub, id, outgoing, socket).await;
            }
        })
}

/// Passes messages between a socket and the page until either is gone.
async fn serve(hub: &Hub, id: u64, mut outgoing: Receiver<String>, mut socket: WebSocket) {
    loop {
        tokio::select! {
            message = outgoing.recv() => {
                // The page or the person closed it.
                let Some(text) = message else { break };
                let sent = timeout(SLOWEST_WRITE, socket.send(Message::Text(text.into()))).await;
                if !matches!(sent, Ok(Ok(()))) {
                    break;
                }
            }
            message = timeout(SILENCE, socket.recv()) => {
                let Ok(Some(Ok(message))) = message else { break };
                match message {
                    // Answered here, so a busy page doesn't look like a lost connection.
                    Message::Text(text) if is_ping(&text) => {
                        let pong = Message::Text(r#"{"_tag":"Pong"}"#.into());
                        if !matches!(timeout(SLOWEST_WRITE, socket.send(pong)).await, Ok(Ok(()))) {
                            break;
                        }
                    }
                    Message::Text(text) => hub.receive(id, text.as_str()),
                    Message::Close(_) => break,
                    // Apps only send text, and answering pings is up to axum.
                    Message::Binary(_) | Message::Ping(_) | Message::Pong(_) => {}
                }
            }
        }
    }
    hub.disconnect(id, Closed::ByDevice);
    let _ = timeout(Duration::from_secs(1), socket.send(Message::Close(None))).await;
}

fn is_ping(text: &str) -> bool {
    text.len() < 64
        && serde_json::from_str::<Value>(text).is_ok_and(|message| message["_tag"] == "Ping")
}
