//! What the tunnel reaches, and nothing more: a listener of its own, only on
//! this computer. It has no pairing codes and none of what other computers
//! with rcode use, and it takes only sessions made through T3 Connect, whose
//! tokens don't work on the port that paired devices use.
use super::{
    dpop::request_url,
    link::{Connect, Unanswered},
    proofs::{HEALTH_REQUEST, MINT_REQUEST},
    sessions::{Asked, Refused, SESSION_MS, Session},
};
use crate::remote::server::{
    LARGEST_FORM, TokenRequest, accept, guard, invalid_request, iso, permissions, scopes,
    ticket_answer, token_answer, trace_id,
};
use crate::remote::{guests, hooks};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Form, Path, Query, State, ws::WebSocketUpgrade},
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::Arc;

pub fn router(connect: Arc<Connect>) -> Router {
    let outside = crate::remote::outside::tunnel_router(&connect);
    Router::new()
        .route("/.well-known/t3/environment", get(environment))
        .route("/oauth/token", post(token))
        .route("/api/auth/session", get(session))
        .route("/api/auth/websocket-ticket", post(ticket))
        .route("/api/auth/websocket-ticket/{use}", post(ticket_for))
        .route("/api/t3-connect/health", post(health))
        .route("/api/t3-connect/mint-credential", post(mint))
        .route("/ws", get(socket))
        .layer(DefaultBodyLimit::max(LARGEST_FORM))
        .layer(middleware::from_fn(guard))
        .with_state(connect.clone())
        .merge(hooks::router(connect.hub.clone()).layer(middleware::from_fn(guard)))
        .merge(outside)
        .merge(
            Router::new()
                .route(
                    "/api/assets/{token}/{name}",
                    get(crate::remote::assets::serve),
                )
                .layer(middleware::from_fn(guard))
                .with_state(connect.hub.clone()),
        )
        // A guest's browser comes through the tunnel over HTTPS.
        .merge(guests::router(connect.hub.clone()))
}

async fn environment(State(connect): State<Arc<Connect>>) -> Json<Value> {
    Json(connect.hub.descriptor())
}

/// The address the app asked for, which its proofs are about. TLS ends at
/// Cloudflare, and `cloudflared` says so.
fn address(headers: &HeaderMap, uri: &Uri) -> Option<String> {
    let text = |name: &str| headers.get(name)?.to_str().ok();
    let is_https = text("x-forwarded-proto").is_some_and(|scheme| scheme == "https");
    request_url(is_https, text("host")?, uri.path())
}

/// Checks a request's token and proof.
fn authorize(
    connect: &Connect,
    headers: &HeaderMap,
    method: &Method,
    uri: &Uri,
) -> Result<Session, Response> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("dpop"))
        .map(|(_, token)| token.trim())
        .ok_or_else(|| unauthorized("missing_credential", None))?;
    let url = address(headers, uri).unwrap_or_default();
    let asked = Asked {
        proof: headers.get("dpop").and_then(|proof| proof.to_str().ok()),
        method: method.as_str(),
        url: &url,
    };
    connect
        .sessions(|sessions| sessions.find(token, &asked, super::now_ms()))
        .map_err(refuse)
}

fn refuse(refused: Refused) -> Response {
    match refused {
        Refused::Invalid => unauthorized("invalid_credential", None),
        Refused::Proof(failure) => unauthorized("invalid_credential", Some(failure.reason())),
        Refused::Failed(message) => {
            eprintln!("rcode couldn't let an app in through T3 Connect: {message}");
            StatusCode::INTERNAL_SERVER_ERROR.into_response()
        }
    }
}

fn unauthorized(reason: &str, proof: Option<&str>) -> Response {
    let mut body = json!({
        "_tag": "EnvironmentAuthInvalidError",
        "code": "auth_invalid",
        "reason": reason,
        "traceId": trace_id(),
    });
    if let Some(proof) = proof {
        body["dpopFailureReason"] = proof.into();
    }
    let mut response = (StatusCode::UNAUTHORIZED, Json(body)).into_response();
    let headers = response.headers_mut();
    headers.insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("DPoP"));
    response
}

async fn token(
    State(connect): State<Arc<Connect>>,
    uri: Uri,
    headers: HeaderMap,
    Form(request): Form<TokenRequest>,
) -> Response {
    let Some((credential, introduction)) = request.read() else {
        return invalid_request("invalid_scope");
    };
    let url = address(&headers, &uri).unwrap_or_default();
    let asked = Asked {
        proof: headers.get("dpop").and_then(|proof| proof.to_str().ok()),
        method: "POST",
        url: &url,
    };
    let made = connect
        .sessions(|sessions| sessions.exchange(&credential, &asked, introduction, super::now_ms()));
    match made {
        Ok((token, session)) => {
            connect.hub.changed();
            token_answer(
                &token,
                "DPoP",
                SESSION_MS / 1000,
                &scopes(session.powers, false),
            )
        }
        Err(refused) => refuse(refused),
    }
}

async fn session(
    State(connect): State<Arc<Connect>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let auth = json!({
        "policy": "remote-reachable",
        "bootstrapMethods": ["one-time-token"],
        "sessionMethods": ["dpop-access-token"],
        "sessionCookieName": "rcode_session",
    });
    if !headers.contains_key(header::AUTHORIZATION) {
        return Json(json!({ "authenticated": false, "auth": auth })).into_response();
    }
    match authorize(&connect, &headers, &method, &uri) {
        Ok(session) => Json(json!({
            "authenticated": true,
            "auth": auth,
            "scopes": scopes(session.powers, false),
            "permissions": permissions(session.powers, false),
            "sessionMethod": "dpop-access-token",
            "sessionId": session.id,
            "expiresAt": iso(session.expires_at),
        }))
        .into_response(),
        Err(refusal) => refusal,
    }
}

async fn ticket_for(
    state: State<Arc<Connect>>,
    Path(purpose): Path<String>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if purpose != "rpc" {
        return StatusCode::NOT_FOUND.into_response();
    }
    ticket(state, method, uri, headers).await
}

async fn ticket(
    State(connect): State<Arc<Connect>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    match authorize(&connect, &headers, &method, &uri) {
        Ok(session) => ticket_answer(
            connect.sessions(|sessions| sessions.create_ticket(&session.id, super::now_ms())),
        ),
        Err(refusal) => refusal,
    }
}

#[derive(Deserialize)]
struct SocketQuery {
    #[serde(rename = "wsTicket")]
    ticket: Option<String>,
    /// A socket can't send headers, so its proof comes here.
    dpop: Option<String>,
}

async fn socket(
    State(connect): State<Arc<Connect>>,
    Query(query): Query<SocketQuery>,
    uri: Uri,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let Some(ticket) = query.ticket else {
        return unauthorized("missing_credential", None);
    };
    let url = address(&headers, &uri).unwrap_or_default();
    let header = headers.get("dpop").and_then(|proof| proof.to_str().ok());
    let asked = Asked {
        proof: header.or(query.dpop.as_deref()),
        method: "GET",
        url: &url,
    };
    let taken = connect.sessions(|sessions| sessions.take_ticket(&ticket, &asked, super::now_ms()));
    match taken {
        Ok(session) => accept(connect.hub.clone(), upgrade, move |hub| {
            let connection = session.connection();
            hub.open(&connection, session.powers, || {
                connect.sessions(|sessions| sessions.allows(&connection, super::now_ms()))
            })
        }),
        Err(refused) => refuse(refused),
    }
}

#[derive(Deserialize)]
struct RelayRequest {
    proof: String,
}

async fn health(
    State(connect): State<Arc<Connect>>,
    Json(request): Json<RelayRequest>,
) -> Response {
    relay_answer(async {
        connect.answer_health(&connect.check(&request.proof, HEALTH_REQUEST).await?)
    })
    .await
}

async fn mint(State(connect): State<Arc<Connect>>, Json(request): Json<RelayRequest>) -> Response {
    relay_answer(async { connect.answer_mint(&connect.check(&request.proof, MINT_REQUEST).await?) })
        .await
}

/// `guard` already keeps every answer out of caches.
async fn relay_answer(work: impl Future<Output = Result<Value, Unanswered>>) -> Response {
    let (status, tag, message) = match work.await {
        Ok(answer) => return Json(answer).into_response(),
        Err(Unanswered::Refused) => (
            StatusCode::UNAUTHORIZED,
            "EnvironmentHttpUnauthorizedError",
            "Invalid cloud proof.",
        ),
        Err(Unanswered::Replayed) => (
            StatusCode::CONFLICT,
            "EnvironmentHttpConflictError",
            "This cloud proof was already used.",
        ),
        // Not a 401, since the proof may be fine.
        Err(Unanswered::NotNow) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            "EnvironmentHttpInternalServerError",
            "This computer can't check the cloud proof now.",
        ),
    };
    (status, Json(json!({ "_tag": tag, "message": message }))).into_response()
}
