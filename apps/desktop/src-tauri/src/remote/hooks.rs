//! Webhooks that start workflows (FR-OR-8), after T3 Code's hook route (MIT).
//! The page says which hooks there are, and a request's hook and token are
//! checked before its body is read, so one to an unknown hook never reaches
//! the page. Both the listener of remote access and T3 Connect's serve it.
use super::hub::{Asker, Hub, lock, now};
use axum::{
    Json, Router,
    body::to_bytes,
    extract::{Path, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    response::{IntoResponse, Response},
    routing::any,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    sync::Arc,
};

/// T3's relay holds requests to the same size.
pub const LARGEST_BODY: usize = 1024 * 1024;
/// Requests a minute that one hook takes, ten times the runs it may start, so
/// a flood stops here instead of in the page.
pub const MOST_REQUESTS_A_MINUTE: usize = 600;
const MINUTE_MS: i64 = 60_000;
/// The relay records how each request went.
const OUTCOME: &str = "x-t3-hook-outcome";
const METHODS: [Method; 4] = [Method::GET, Method::POST, Method::PUT, Method::PATCH];

/// A hook as the page says it. Its token is kept only as a hash.
#[derive(Deserialize)]
pub struct Hook {
    pub id: String,
    pub token: String,
}

/// What Rust knows about the hooks.
#[derive(Default)]
pub struct Hooks {
    /// `None` until the page says which there are.
    known: Option<HashMap<String, [u8; 32]>>,
    /// When each hook took its last requests.
    recent: HashMap<String, VecDeque<i64>>,
}

/// Whether a request may go on to the page.
#[derive(Debug, PartialEq, Eq)]
pub enum Check {
    /// The page hasn't said which hooks there are.
    NotReady,
    /// No such hook, or another token. Both read the same.
    Unknown,
    /// Too many requests this minute.
    Busy,
    Known,
}

fn digest(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

/// Compares every byte, so how long it takes says nothing about the token.
fn same(a: &[u8; 32], b: &[u8; 32]) -> bool {
    a.iter().zip(b).fold(0, |differ, (x, y)| differ | (x ^ y)) == 0
}

impl Hooks {
    pub fn set(&mut self, hooks: Vec<Hook>) {
        let known: HashMap<_, _> = hooks
            .into_iter()
            .map(|hook| (hook.id, digest(&hook.token)))
            .collect();
        self.recent.retain(|id, _| known.contains_key(id));
        self.known = Some(known);
    }

    pub fn check(&mut self, id: &str, token: &str, now: i64) -> Check {
        let Some(known) = &self.known else {
            return Check::NotReady;
        };
        let saved = known.get(id);
        // Compared even for an unknown hook, so both take as long.
        let matches = same(&saved.copied().unwrap_or_default(), &digest(token));
        if saved.is_none() || !matches {
            return Check::Unknown;
        }
        let recent = self.recent.entry(id.to_owned()).or_default();
        while recent.front().is_some_and(|at| now - at >= MINUTE_MS) {
            recent.pop_front();
        }
        if recent.len() >= MOST_REQUESTS_A_MINUTE {
            return Check::Busy;
        }
        recent.push_back(now);
        Check::Known
    }
}

impl Hub {
    /// The hooks there are now, as the page says.
    pub fn set_hooks(&self, hooks: Vec<Hook>) {
        lock(&self.hooks).set(hooks);
    }

    pub fn check_hook(&self, id: &str, token: &str) -> Check {
        lock(&self.hooks).check(id, token, now())
    }
}

pub fn router(hub: Arc<Hub>) -> Router {
    Router::new()
        .route("/api/hooks/{hook}/{token}", any(deliver))
        .with_state(hub)
}

fn answer(status: StatusCode, body: Value, outcome: &'static str) -> Response {
    let mut response = (status, Json(body)).into_response();
    let headers = response.headers_mut();
    headers.insert(OUTCOME, HeaderValue::from_static(outcome));
    if status == StatusCode::TOO_MANY_REQUESTS {
        headers.insert(header::RETRY_AFTER, HeaderValue::from_static("60"));
    }
    if status == StatusCode::SERVICE_UNAVAILABLE {
        // The relay holds it, and other senders try again.
        headers.insert(header::RETRY_AFTER, HeaderValue::from_static("30"));
    }
    response
}

fn not_found() -> Response {
    answer(
        StatusCode::NOT_FOUND,
        json!({ "error": "hook_not_found" }),
        "not_found",
    )
}

fn unavailable() -> Response {
    answer(
        StatusCode::SERVICE_UNAVAILABLE,
        json!({ "error": "unavailable" }),
        "unavailable",
    )
}

fn too_large() -> Response {
    answer(
        StatusCode::PAYLOAD_TOO_LARGE,
        json!({ "error": "body_too_large" }),
        "body_too_large",
    )
}

/// Header names are lower case already. Senders don't use cookies, so a run
/// never gets one.
fn read_headers(headers: &HeaderMap) -> Map<String, Value> {
    let mut read = Map::new();
    for (name, value) in headers {
        if name == header::COOKIE {
            continue;
        }
        let value = String::from_utf8_lossy(value.as_bytes()).into_owned();
        match read.get_mut(name.as_str()) {
            Some(Value::String(before)) => {
                before.push_str(", ");
                before.push_str(&value);
            }
            _ => {
                read.insert(name.as_str().to_owned(), Value::String(value));
            }
        }
    }
    read
}

async fn deliver(
    State(hub): State<Arc<Hub>>,
    Path((hook, token)): Path<(String, String)>,
    request: Request,
) -> Response {
    let method = request.method().clone();
    // Link checkers probe with HEAD, which would otherwise read as GET.
    if !METHODS.contains(&method) {
        let mut refused = answer(
            StatusCode::METHOD_NOT_ALLOWED,
            json!({ "error": "method_not_allowed" }),
            "method_not_allowed",
        );
        let allow = HeaderValue::from_static("GET, POST, PUT, PATCH");
        refused.headers_mut().insert(header::ALLOW, allow);
        return refused;
    }
    if !hub.is_ready() {
        return unavailable();
    }
    match hub.check_hook(&hook, &token) {
        Check::NotReady => return unavailable(),
        Check::Unknown => return not_found(),
        Check::Busy => {
            return answer(
                StatusCode::TOO_MANY_REQUESTS,
                json!({ "error": "rate_limited" }),
                "rate_limited",
            );
        }
        Check::Known => {}
    }
    let declared = request.headers().get(header::CONTENT_LENGTH).map(|value| {
        value
            .to_str()
            .ok()
            .and_then(|text| text.parse::<usize>().ok())
    });
    if declared.is_some_and(|length| length.is_none_or(|length| length > LARGEST_BODY)) {
        return too_large();
    }
    let (parts, body) = request.into_parts();
    // A chunked body says no length, so reading it stops at the limit too.
    let Ok(body) = to_bytes(body, LARGEST_BODY).await else {
        return too_large();
    };
    let payload = json!({
        "hookId": hook,
        "request": {
            "method": method.as_str(),
            "headers": read_headers(&parts.headers),
            "query": parts.uri.query().unwrap_or_default(),
            "body": String::from_utf8_lossy(&body),
        },
    });
    match hub.ask(Asker::Hook, "deliver".into(), payload).await {
        Ok(Ok(said)) => from_page(&said),
        // What went wrong can quote the request, so it stays in the page.
        Ok(Err(_)) => answer(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "error": "internal_error" }),
            "error",
        ),
        // It can have been saved, and a retry with the same key finds it.
        Err(_) => unavailable(),
    }
}

/// What the page said, as the sender reads it.
fn from_page(said: &Value) -> Response {
    let run = said["runId"].as_str();
    match said["status"].as_str() {
        Some("accepted") if run.is_some() => {
            answer(StatusCode::ACCEPTED, json!({ "runId": run }), "accepted")
        }
        Some("filtered") => answer(
            StatusCode::ACCEPTED,
            json!({ "filtered": true, "reason": said["reason"].as_str().unwrap_or_default() }),
            "filtered",
        ),
        Some("notFound") => not_found(),
        Some("paused") => answer(
            StatusCode::CONFLICT,
            json!({ "error": "hook_disabled" }),
            "disabled",
        ),
        Some("rateLimited") => answer(
            StatusCode::TOO_MANY_REQUESTS,
            json!({ "error": "rate_limited" }),
            "rate_limited",
        ),
        Some("tooManyRuns") => answer(
            StatusCode::TOO_MANY_REQUESTS,
            json!({ "error": "too_many_runs" }),
            "rate_limited",
        ),
        Some("notReady") => unavailable(),
        _ => answer(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "error": "internal_error" }),
            "error",
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hooks(pairs: &[(&str, &str)]) -> Hooks {
        let mut hooks = Hooks::default();
        hooks.set(
            pairs
                .iter()
                .map(|(id, token)| Hook {
                    id: (*id).into(),
                    token: (*token).into(),
                })
                .collect(),
        );
        hooks
    }

    #[test]
    fn knows_nothing_until_the_page_says() {
        let mut none = Hooks::default();
        assert_eq!(none.check("wf-a.b", "t", 0), Check::NotReady);
        let mut known = hooks(&[("wf-a.b", "right")]);
        assert_eq!(known.check("wf-a.b", "right", 0), Check::Known);
        assert_eq!(known.check("wf-a.b", "wrong", 0), Check::Unknown);
        assert_eq!(known.check("wf-a.c", "right", 0), Check::Unknown);
        known.set(Vec::new());
        assert_eq!(known.check("wf-a.b", "right", 0), Check::Unknown);
    }

    #[test]
    fn a_flood_stops_here_for_a_minute() {
        let mut known = hooks(&[("wf-a.b", "right")]);
        for _ in 0..MOST_REQUESTS_A_MINUTE {
            assert_eq!(known.check("wf-a.b", "right", 1), Check::Known);
        }
        assert_eq!(known.check("wf-a.b", "right", 2), Check::Busy);
        assert_eq!(known.check("wf-a.b", "right", MINUTE_MS + 1), Check::Known);
    }
}
