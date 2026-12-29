//! What outside agents reach (FR-OR-9): OAuth's discovery, registration,
//! sign-in and tokens, and `/mcp` itself, after T3 Code's `mcpOAuthHttp.ts`
//! and `McpHttpServer.ts` (MIT).
//!
//! Every request must name this server's own address in `Host`, and a browser
//! request this server's own origin, so a web page that rebinds a name to this
//! computer gets nothing.
use super::{
    Store,
    oauth::{
        Authorize, Caller, Decision, Level, OPERATE_SCOPE, READ_SCOPE, TokenAsk,
        TokenError,
    },
};
use crate::remote::{
    connect::Connect,
    hub::{Asker, Hub, Unanswered, now},
};
use axum::{
    Extension, Form, Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{Html, IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    net::{IpAddr, Ipv6Addr},
    sync::Arc,
};

const LARGEST_BODY: usize = 256 * 1024;
/// The versions of MCP this speaks, the latest first.
const PROTOCOLS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/// The tools an agent that may only read can call. The page checks again.
pub const READ_TOOLS: [&str; 5] = [
    "list_projects",
    "list_models",
    "list_chats",
    "read_chat",
    "wait_for_chat",
];
const INSTRUCTIONS: &str = "These tools reach the person's rcode, a desktop app that runs their coding agents in chats. You aren't one of its chats.
- list_projects and list_models say what start_chat can use. Only use a project, provider or model they list. When one isn't there, say so instead of switching.
- start_chat starts a chat the person sees, with you as its sender. Give it everything it needs, since its agent knows nothing of your conversation. Pass the same clientRequestId when you retry, so it starts once.
- Follow a chat with wait_for_chat and read_chat. A chat that waits for the person is theirs to answer: tell them, and never try to answer it yourself.
- Only send to or stop a chat when the person asked you to.";
/// The sign-in page's only script. `PAGE_POLICY` allows it by its hash.
const WAIT_SCRIPT: &str = include_str!("wait.html");
const PAGE_POLICY: &str = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; \
                           script-src 'sha256-FCGbNqYjInmUHmcFKYn4tEF1aw8oMGWeMK2f3MfyHWY='; connect-src 'self'; frame-ancestors 'none'";

/// Which addresses a listener answers to, and how it's reached.
#[derive(Clone)]
pub enum Place {
    /// `127.0.0.1` or `localhost`, at this port, over http.
    Loopback(u16),
    /// T3 Connect's tunnel, over https, at the name `cloudflared` reports.
    Tunnel(Arc<Connect>),
}

#[derive(Clone)]
pub struct Shared {
    pub store: Arc<Store>,
    pub hub: Arc<Hub>,
    pub place: Place,
}

/// This server's own origin, as the request names it, when it's one.
async fn issuer(place: &Place, headers: &HeaderMap) -> Option<String> {
    let host = headers.get(header::HOST)?.to_str().ok()?.to_ascii_lowercase();
    match place {
        Place::Loopback(port) => {
            let known = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
            known.contains(&host).then(|| format!("http://{host}"))
        }
        Place::Tunnel(connect) => {
            // Cloudflare ends TLS, and `cloudflared` keeps the name asked for.
            let name = connect.public_host().await?.to_ascii_lowercase();
            (host == name).then(|| format!("https://{host}"))
        }
    }
}

/// Who starts a sign-in through the tunnel, by the address Cloudflare saw. An
/// IPv6 network counts as one, since whoever has one has all of its addresses.
fn who(place: &Place, headers: &HeaderMap) -> Option<String> {
    match place {
        Place::Loopback(_) => None,
        Place::Tunnel(_) => Some(caller_address(headers)),
    }
}

pub fn caller_address(headers: &HeaderMap) -> String {
    let address = headers
        .get("cf-connecting-ip")
        .and_then(|value| value.to_str().ok()?.parse::<IpAddr>().ok());
    match address {
        Some(IpAddr::V6(address)) if address.to_ipv4_mapped().is_none() => {
            let [a, b, c, d, ..] = address.segments();
            Ipv6Addr::new(a, b, c, d, 0, 0, 0, 0).to_string()
        }
        Some(address) => address.to_canonical().to_string(),
        None => "unknown".into(),
    }
}

/// The origin of a request, checked against `Host` and `Origin`.
#[derive(Clone)]
struct Origin(String);

impl Origin {
    fn resource(&self) -> String {
        format!("{}/mcp", self.0)
    }
}

pub fn router(shared: Shared) -> Router {
    Router::new()
        .route("/.well-known/oauth-protected-resource", get(protected_resource))
        .route("/.well-known/oauth-protected-resource/mcp", get(protected_resource))
        .route("/.well-known/oauth-authorization-server", get(authorization_server))
        .route("/.well-known/oauth-authorization-server/mcp", get(authorization_server))
        .route("/.well-known/openid-configuration", get(authorization_server))
        .route("/oauth/mcp/register", post(register))
        .route("/oauth/mcp/authorize", get(authorize))
        .route("/oauth/mcp/consent/{id}", get(consent).post(decide))
        .route("/oauth/mcp/consent/{id}/waiting", get(is_waiting))
        .route("/oauth/mcp/token", post(token))
        .route("/oauth/mcp/revoke", post(revoke))
        .route("/mcp", post(mcp).get(not_allowed).delete(not_allowed))
        .layer(DefaultBodyLimit::max(LARGEST_BODY))
        .layer(middleware::from_fn_with_state(shared.clone(), guard))
        .with_state(shared)
}

/// Turns away what doesn't name this server, and browsers of other sites.
async fn guard(State(shared): State<Shared>, mut request: Request, next: Next) -> Response {
    let is_on = shared.store.with(|outside| outside.saved.is_enabled);
    let origin = if is_on { issuer(&shared.place, request.headers()).await } else { None };
    let Some(origin) = origin else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let sent = request.headers().get(header::ORIGIN).and_then(|value| value.to_str().ok());
    if sent.is_some_and(|sent| sent != origin) {
        return StatusCode::FORBIDDEN.into_response();
    }
    request.extensions_mut().insert(Origin(origin));
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    response
}

async fn protected_resource(Extension(origin): Extension<Origin>) -> Json<Value> {
    Json(json!({
        "resource": origin.resource(),
        "authorization_servers": [origin.0],
        "scopes_supported": [READ_SCOPE, OPERATE_SCOPE],
        "bearer_methods_supported": ["header"],
        "resource_name": "rcode",
    }))
}

async fn authorization_server(Extension(Origin(issuer)): Extension<Origin>) -> Json<Value> {
    Json(json!({
        "issuer": issuer,
        "authorization_endpoint": format!("{issuer}/oauth/mcp/authorize"),
        "token_endpoint": format!("{issuer}/oauth/mcp/token"),
        "registration_endpoint": format!("{issuer}/oauth/mcp/register"),
        "revocation_endpoint": format!("{issuer}/oauth/mcp/revoke"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none"],
        "revocation_endpoint_auth_methods_supported": ["none"],
        "scopes_supported": [READ_SCOPE, OPERATE_SCOPE],
        "authorization_response_iss_parameter_supported": true,
    }))
}

#[derive(Deserialize)]
struct Registration {
    client_name: Option<String>,
    #[serde(default)]
    redirect_uris: Vec<String>,
}

async fn register(State(shared): State<Shared>, body: Bytes) -> Response {
    let Ok(asked) = serde_json::from_slice::<Registration>(&body) else {
        return oauth_error(StatusCode::BAD_REQUEST, "invalid_client_metadata", "Send the client's metadata as JSON.");
    };
    let made = shared
        .store
        .with(|outside| outside.register(asked.client_name.as_deref(), &asked.redirect_uris));
    match made {
        Ok(client_id) => {
            let name = shared.store.with(|outside| outside.client(&client_id)).map(|client| client.name);
            (
                StatusCode::CREATED,
                Json(json!({
                    "client_id": client_id,
                    "client_name": name,
                    "redirect_uris": asked.redirect_uris,
                    "grant_types": ["authorization_code", "refresh_token"],
                    "response_types": ["code"],
                    "token_endpoint_auth_method": "none",
                })),
            )
                .into_response()
        }
        Err(message) => oauth_error(StatusCode::BAD_REQUEST, "invalid_redirect_uri", &message),
    }
}

async fn authorize(
    State(shared): State<Shared>,
    Extension(origin): Extension<Origin>,
    headers: HeaderMap,
    Query(asked): Query<Authorize>,
) -> Response {
    let from = who(&shared.place, &headers);
    let made = shared
        .store
        .with(|outside| outside.authorize(&origin.0, &origin.resource(), &asked, from.as_deref(), now()));
    match made {
        Ok(started) => {
            shared.store.changed();
            Redirect::to(&format!("/oauth/mcp/consent/{}", started.id)).into_response()
        }
        Err(message) => page(
            StatusCode::BAD_REQUEST,
            "Can’t sign in",
            &format!("<main><h1>Can’t sign in</h1><p class=\"muted\">{}</p></main>", escape(message)),
            false,
        ),
    }
}

/// The sign-in page. It waits for the person, who approves in rcode or types a
/// code from rcode's Settings, and goes back to the app once they did.
async fn consent(State(shared): State<Shared>, Path(id): Path<String>) -> Response {
    let found = shared.store.with(|outside| outside.request(&id, now()));
    let Some(request) = found else {
        return over();
    };
    match &request.decision {
        Some(Decision::Approved(back) | Decision::Denied(back)) => return Redirect::to(back).into_response(),
        None => {}
    }
    let asks = if request.asks.can_operate() {
        "It asks to read your projects and chats, and to start, message and stop chats."
    } else {
        "It asks to read your projects and chats."
    };
    let body = format!(
        "<main>
          <h1>{name} wants to use rcode</h1>
          <p class=\"muted\">{asks}</p>
          {letters}
          <p>Approve it in rcode if the letters match.</p>
          <p class=\"waiting\" role=\"status\">Waiting for you in Settings → Other apps</p>
          <form class=\"foot\" method=\"post\">
            <input type=\"hidden\" name=\"form_token\" value=\"{token}\" />
            <details>
              <summary>Use a code instead</summary>
              <label for=\"code\">You make one in Settings → Other apps.</label>
              <div class=\"code\">
                <input id=\"code\" name=\"code\" autocomplete=\"one-time-code\" spellcheck=\"false\" placeholder=\"XXXXX-XXXXX\" maxlength=\"20\" />
                <button class=\"primary\" type=\"submit\" name=\"action\" value=\"code\">Approve</button>
              </div>
            </details>
            <button class=\"deny\" type=\"submit\" name=\"action\" value=\"deny\">Deny</button>
          </form>
        </main>
        <p class=\"returns muted\">Goes back to <b>{host}</b> once you answer</p>",
        name = escape(&request.name),
        host = escape(&request.redirect_host()),
        token = escape(&request.form_token),
        letters = letters(&request.check),
    );
    page(StatusCode::OK, &format!("Approve {}", request.name), &body, true)
}

/// The letters in cells, like the ones Settings shows for the same sign-in.
pub fn letters(check: &str) -> String {
    let cells: String = check
        .chars()
        .map(|letter| format!("<span aria-hidden=\"true\">{}</span>", escape(&letter.to_string())))
        .collect();
    let spoken: Vec<String> = check.chars().map(|letter| escape(&letter.to_string())).collect();
    format!("<div class=\"letters\" role=\"img\" aria-label=\"Letters {}\">{cells}</div>", spoken.join(" "))
}

/// Whether the person still has to answer, for the sign-in page to ask.
async fn is_waiting(State(shared): State<Shared>, Path(id): Path<String>) -> Json<bool> {
    let found = shared.store.with(|outside| outside.request(&id, now()));
    Json(found.is_some_and(|request| request.decision.is_none()))
}

#[derive(Deserialize)]
struct Choice {
    form_token: String,
    #[serde(default)]
    code: String,
    action: String,
}

async fn decide(
    State(shared): State<Shared>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Form(choice): Form<Choice>,
) -> Response {
    // A form of this page always says where it came from.
    if headers.get(header::ORIGIN).is_none() {
        return StatusCode::FORBIDDEN.into_response();
    }
    let known = shared.store.with(|outside| outside.form_token(&id));
    let Some(known) = known else {
        return over();
    };
    if !super::oauth::same(&known, &choice.form_token) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let decided = shared.store.with(|outside| {
        if choice.action == "deny" {
            outside.deny_on_page(&id, now())
        } else {
            outside
                .approve_with_code(&id, &choice.code, now())
                .map(|()| format!("/oauth/mcp/consent/{id}"))
        }
    });
    let is_over = shared.store.with(|outside| outside.form_token(&id).is_none());
    if decided.is_ok() || is_over {
        shared.store.changed();
    }
    match decided {
        Ok(next) => Redirect::to(&next).into_response(),
        Err(message) => {
            let body = format!(
                "<main><h1>That didn’t work</h1><p class=\"muted\" role=\"alert\">{}</p>
                <a class=\"primary\" href=\"/oauth/mcp/consent/{}\">Try again</a></main>",
                escape(message),
                escape(&id),
            );
            page(StatusCode::BAD_REQUEST, "Can’t sign in", &body, false)
        }
    }
}

fn over() -> Response {
    page(
        StatusCode::NOT_FOUND,
        "Sign-in over",
        "<main><h1>This sign-in is over</h1><p class=\"muted\">It ran out or rcode restarted. Start it again from the app.</p></main>",
        false,
    )
}

fn page(status: StatusCode, title: &str, body: &str, waits: bool) -> Response {
    // It asks instead of loading again, which would drop a code being typed.
    let refresh = if waits { WAIT_SCRIPT } else { "" };
    let html = include_str!("consent.html")
        .replace("__refresh__", refresh)
        .replace("__cat__", include_str!("cat.svg"))
        .replace("__title__", &escape(title))
        .replace("__body__", body);
    let mut response = (status, Html(html)).into_response();
    let headers = response.headers_mut();
    for (name, value) in [
        (header::CONTENT_SECURITY_POLICY, PAGE_POLICY),
        (header::X_FRAME_OPTIONS, "DENY"),
        // Not `no-referrer`: then browsers send `Origin: null`, which the guard refuses.
        (header::REFERRER_POLICY, "same-origin"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

pub fn escape(text: &str) -> String {
    text.chars()
        .map(|ch| match ch {
            '&' => "&amp;".into(),
            '<' => "&lt;".into(),
            '>' => "&gt;".into(),
            '"' => "&quot;".into(),
            '\'' => "&#39;".into(),
            other => other.to_string(),
        })
        .collect()
}

async fn token(
    State(shared): State<Shared>,
    Extension(origin): Extension<Origin>,
    Form(asked): Form<TokenAsk>,
) -> Response {
    // Anyone can send wrong tokens, so Settings only reads again for a change.
    let mut is_change = false;
    let given = shared.store.change(|outside| {
        let before = outside.saved.grants.len();
        let given = outside.token(&origin.resource(), &asked, now());
        is_change = given.is_ok() || outside.saved.grants.len() != before;
        Ok::<_, String>(given)
    });
    if is_change {
        shared.store.changed();
    }
    match given {
        Ok(Ok(tokens)) => Json(tokens).into_response(),
        Ok(Err(error)) => {
            let (status, code, description) = match error {
                TokenError::InvalidRequest(description) => (StatusCode::BAD_REQUEST, "invalid_request", description),
                TokenError::InvalidClient => (StatusCode::UNAUTHORIZED, "invalid_client", "The client is unknown."),
                TokenError::InvalidGrant => (StatusCode::BAD_REQUEST, "invalid_grant", "The grant is invalid or expired."),
                TokenError::UnsupportedGrantType => (
                    StatusCode::BAD_REQUEST,
                    "unsupported_grant_type",
                    "Use authorization_code or refresh_token.",
                ),
                TokenError::InvalidTarget => (StatusCode::BAD_REQUEST, "invalid_target", "This server only issues tokens for its own /mcp."),
            };
            oauth_error(status, code, description)
        }
        Err(message) => {
            eprintln!("rcode couldn't save an outside agent's sign-in: {message}");
            oauth_error(StatusCode::INTERNAL_SERVER_ERROR, "server_error", "rcode couldn’t save the sign-in.")
        }
    }
}

#[derive(Deserialize)]
struct Revocation {
    token: Option<String>,
}

async fn revoke(State(shared): State<Shared>, Form(asked): Form<Revocation>) -> StatusCode {
    if let Some(token) = asked.token {
        let mut is_change = false;
        let saved = shared.store.change(|outside| {
            let before = outside.saved.grants.len();
            outside.revoke_token(&token);
            is_change = outside.saved.grants.len() != before;
            Ok::<_, String>(())
        });
        if let Err(message) = saved {
            eprintln!("rcode couldn't save a revoked sign-in: {message}");
        }
        if is_change {
            shared.store.changed();
        }
    }
    StatusCode::OK
}

fn oauth_error(status: StatusCode, code: &str, description: &str) -> Response {
    (status, Json(json!({ "error": code, "error_description": description }))).into_response()
}

async fn not_allowed() -> Response {
    let mut response = StatusCode::METHOD_NOT_ALLOWED.into_response();
    response.headers_mut().insert(header::ALLOW, HeaderValue::from_static("POST"));
    response
}

/// Who calls, from the bearer token, or the answer that tells them to sign in.
fn authenticate(shared: &Shared, origin: &Origin, headers: &HeaderMap) -> Result<Caller, Response> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
        .map(|(_, token)| token.trim().to_owned());
    let found = token.as_deref().and_then(|token| {
        shared.store.with(|outside| outside.caller(token, &origin.resource(), now()))
    });
    match found {
        Some((caller, is_news)) => {
            if is_news {
                shared.store.save_quietly();
            }
            Ok(caller)
        }
        None => {
            let metadata = format!("{}/.well-known/oauth-protected-resource/mcp", origin.0);
            let mut challenge = format!("Bearer resource_metadata=\"{metadata}\"");
            if token.is_some() {
                challenge.push_str(", error=\"invalid_token\"");
            }
            let mut response = StatusCode::UNAUTHORIZED.into_response();
            if let Ok(value) = HeaderValue::from_str(&challenge) {
                response.headers_mut().insert(header::WWW_AUTHENTICATE, value);
            }
            Err(response)
        }
    }
}

async fn mcp(
    State(shared): State<Shared>,
    Extension(origin): Extension<Origin>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let caller = match authenticate(&shared, &origin, &headers) {
        Ok(caller) => caller,
        Err(response) => return response,
    };
    let Ok(message) = serde_json::from_slice::<Value>(&body) else {
        return Json(rpc_error(&Value::Null, -32700, "Send one JSON-RPC message.")).into_response();
    };
    let Some(id) = message.get("id").cloned() else {
        // Notifications and answers need nothing back.
        return StatusCode::ACCEPTED.into_response();
    };
    let method = message["method"].as_str().unwrap_or_default();
    let params = &message["params"];
    let result = match method {
        "initialize" => {
            let asked = params["protocolVersion"].as_str().unwrap_or_default();
            let version = PROTOCOLS.into_iter().find(|known| *known == asked).unwrap_or(PROTOCOLS[1]);
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "rcode", "version": env!("CARGO_PKG_VERSION") },
                "instructions": INSTRUCTIONS,
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => list_tools(&shared, &caller).await,
        "tools/call" => Ok(call_tool(&shared, &caller, params).await),
        _ => Err((-32601, "rcode has no such method.".to_owned())),
    };
    Json(match result {
        Ok(result) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Err((code, message)) => rpc_error(&id, code, &message),
    })
    .into_response()
}

fn rpc_error(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn caller_json(caller: &Caller) -> Value {
    json!({ "id": caller.id, "name": caller.name, "level": caller.level })
}

async fn list_tools(shared: &Shared, caller: &Caller) -> Result<Value, (i64, String)> {
    let said = shared
        .hub
        .ask(Asker::Outside, "tools".into(), json!({ "caller": caller_json(caller) }))
        .await;
    let Ok(Ok(said)) = said else {
        return Err((-32603, "rcode isn’t ready yet. Try again in a moment.".into()));
    };
    let tools: Vec<Value> = said["tools"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|tool| {
            caller.level.can_operate() || tool["name"].as_str().is_some_and(|name| READ_TOOLS.contains(&name))
        })
        .collect();
    Ok(json!({ "tools": tools }))
}

async fn call_tool(shared: &Shared, caller: &Caller, params: &Value) -> Value {
    let name = params["name"].as_str().unwrap_or_default();
    let refused = |text: &str| json!({ "content": [{ "type": "text", "text": text }], "isError": true });
    if caller.level == Level::Read && !READ_TOOLS.contains(&name) {
        return refused("The person let this app only read. Ask them to sign it in again with more access.");
    }
    let payload = json!({
        "caller": caller_json(caller),
        "tool": name,
        "arguments": params.get("arguments").cloned().unwrap_or_else(|| json!({})),
    });
    match shared.hub.ask(Asker::Outside, "call".into(), payload).await {
        Ok(Ok(said)) => json!({
            "content": [{ "type": "text", "text": said["text"].as_str().unwrap_or_default() }],
            "isError": said["isError"].as_bool().unwrap_or(false),
        }),
        Ok(Err(message)) => refused(&message),
        Err(Unanswered::Unasked) => refused("rcode isn’t ready yet, so nothing happened. Try again in a moment."),
        Err(Unanswered::Unknown) => refused(
            "rcode didn’t answer in time, so it may or may not have happened. Check before you try again.",
        ),
    }
}
