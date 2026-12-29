//! What a guest's browser reaches, and nothing more: the guest page and
//! `/api/guest/*`. Anyone who has the address can ask, so every route checks
//! the share's session before it reads a body, and none trusts what the page
//! says about who it is. The session is in an `HttpOnly` cookie bound to one
//! share, which the page's scripts never see.
use super::{
    Frame,
    book::{MOST_MESSAGE_BYTES, Refusal, Upload, image_type},
};
use crate::remote::hub::Hub;
use axum::{
    Json, Router,
    body::{Body, to_bytes},
    extract::{Path, Query, Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{
        IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::json;
use std::{convert::Infallible, sync::Arc, time::Duration};

/// What a JSON request of a guest may hold: a name, or one message.
const LARGEST_JSON: usize = 64 * 1024;
/// Tries to join one share with its own link, a minute.
const MOST_REDEEMS: usize = 30;
/// Messages and uploads of one share, a minute.
const MOST_POSTS: usize = 40;
/// Only the page's own files, with Vite's hashed names.
const LARGEST_ASSET_NAME: usize = 120;
/// The guest page runs only its own scripts and styles, and asks nothing of
/// any other address.
const PAGE_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/// A file never runs as a page here, whatever its bytes.
const FILE_POLICY: &str = "default-src 'none'; sandbox";

pub fn router(hub: Arc<Hub>) -> Router {
    Router::new()
        .route("/guest", get(page))
        .route("/guest/", get(page))
        .route("/guest/assets/{name}", get(asset))
        .route("/api/guest/redeem", post(redeem))
        .route("/api/guest/session", get(session_route))
        .route("/api/guest/stream", get(stream))
        .route("/api/guest/uploads", post(upload))
        .route("/api/guest/messages", post(submit))
        .route("/api/guest/files/{id}", get(file))
        .layer(middleware::from_fn(fence))
        .with_state(hub)
}

/// Headers every answer to a guest has.
async fn fence(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    for (name, value) in [
        (header::CACHE_CONTROL, "no-store"),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::X_FRAME_OPTIONS, "DENY"),
        (
            HeaderName::from_static("cross-origin-resource-policy"),
            "same-origin",
        ),
        (
            HeaderName::from_static("cross-origin-opener-policy"),
            "same-origin",
        ),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

fn refuse(refusal: Refusal) -> Response {
    let status = match refusal {
        Refusal::Invalid => StatusCode::FORBIDDEN,
        Refusal::Used | Refusal::Busy => StatusCode::CONFLICT,
        Refusal::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
        Refusal::TooFast => StatusCode::TOO_MANY_REQUESTS,
        Refusal::BadName
        | Refusal::Empty
        | Refusal::TooLong
        | Refusal::TooManyFiles
        | Refusal::Unsupported => StatusCode::BAD_REQUEST,
    };
    (status, Json(json!({ "reason": refusal.reason() }))).into_response()
}

fn text(headers: &HeaderMap, name: impl header::AsHeaderName) -> Option<&str> {
    headers.get(name)?.to_str().ok()
}

/// Whether a request that changes something came from the guest page here.
/// Cookies go along with requests from every port of a computer, and
/// `SameSite` doesn't tell ports apart, so they aren't enough.
fn is_own_origin(headers: &HeaderMap) -> bool {
    let Some((_, origin)) =
        text(headers, header::ORIGIN).and_then(|origin| origin.split_once("://"))
    else {
        return false;
    };
    ["host", "x-forwarded-host"]
        .iter()
        .filter_map(|name| text(headers, *name))
        .any(|host| host.eq_ignore_ascii_case(origin))
}

fn cookie_name(share: &str) -> String {
    format!("rcode_guest_{share}")
}

/// The session of the share a request names, from its cookie.
fn session<'a>(headers: &'a HeaderMap, share: &str) -> Option<&'a str> {
    let name = cookie_name(share);
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|cookies| cookies.split(';'))
        .filter_map(|cookie| cookie.trim().split_once('='))
        .find_map(|(key, value)| (key == name).then_some(value))
}

#[derive(Deserialize)]
struct Asked {
    share: String,
}

/// Checks the session of `?share=` and returns the chat's id.
fn guest(hub: &Hub, headers: &HeaderMap, share: &str) -> Result<String, Refusal> {
    if !super::book::is_id(share) {
        return Err(Refusal::Invalid);
    }
    let session = session(headers, share).ok_or(Refusal::Invalid)?;
    hub.guests.read(|book, now| {
        book.check(share, session, now)
            .map(|share| share.chat_id.clone())
    })
}

/// Reads a JSON body of at most `LARGEST_JSON`, chunked ones too.
async fn read_json<T: for<'a> Deserialize<'a>>(request: Request) -> Result<T, Refusal> {
    let declared = text(request.headers(), header::CONTENT_LENGTH).map(str::parse::<usize>);
    if declared
        .is_some_and(|length| length.is_err() || length.is_ok_and(|length| length > LARGEST_JSON))
    {
        return Err(Refusal::TooLarge);
    }
    let bytes = to_bytes(request.into_body(), LARGEST_JSON)
        .await
        .map_err(|_| Refusal::TooLarge)?;
    serde_json::from_slice(&bytes).map_err(|_| Refusal::Empty)
}

async fn page(State(hub): State<Arc<Hub>>) -> Response {
    let html = match hub.guests.page() {
        Some(folder) => tokio::fs::read_to_string(folder.join("index.html"))
            .await
            .ok(),
        None => None,
    };
    let Some(html) = html else {
        return (
            StatusCode::NOT_FOUND,
            "This rcode came without its guest page. `bun run build:web` makes it.",
        )
            .into_response();
    };
    let mut response = axum::response::Html(html).into_response();
    response.headers_mut().insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(PAGE_POLICY),
    );
    response
}

fn asset_type(name: &str) -> Option<&'static str> {
    Some(match name.rsplit_once('.')?.1 {
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        _ => return None,
    })
}

async fn asset(State(hub): State<Arc<Hub>>, Path(name): Path<String>) -> Response {
    let is_name = !name.is_empty()
        && name.len() <= LARGEST_ASSET_NAME
        && !name.starts_with('.')
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte));
    let (Some(kind), Some(folder)) = (asset_type(&name).filter(|_| is_name), hub.guests.page())
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match tokio::fs::read(folder.join("assets").join(&name)).await {
        Ok(bytes) => {
            let mut response = Response::new(Body::from(bytes));
            let headers = response.headers_mut();
            headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
            headers.insert(
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static(FILE_POLICY),
            );
            response
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

#[derive(Deserialize)]
struct Redeem {
    credential: String,
    name: String,
}

/// Trades the link's token, from its `#`, for a session in a cookie. It works
/// once, so the link opens in one browser.
async fn redeem(State(hub): State<Arc<Hub>>, request: Request) -> Response {
    if !is_own_origin(request.headers()) {
        return refuse(Refusal::Invalid);
    }
    let is_https = text(request.headers(), "x-forwarded-proto") == Some("https");
    let asked: Redeem = match read_json(request).await {
        Ok(asked) => asked,
        Err(refusal) => return refuse(refusal),
    };
    // A wrong token can't be guessed, and costs nobody else their turn.
    let Some(invited) = hub.guests.read(|book, _| book.invited(&asked.credential)) else {
        return refuse(Refusal::Invalid);
    };
    if !hub.guests.take(&format!("redeem:{invited}"), MOST_REDEEMS) {
        return refuse(Refusal::TooFast);
    }
    let made = hub
        .guests
        .change(|book, now| (book.redeem(&asked.credential, &asked.name, now), Vec::new()));
    let (share, session, expires_at) = match made {
        Ok(Ok(made)) => made,
        Ok(Err(refusal)) => return refuse(refusal),
        Err(message) => {
            eprintln!("rcode couldn't save a guest link: {message}");
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };
    hub.guests.publish(&share);
    hub.guests_changed();
    let seconds = ((expires_at - crate::remote::now()) / 1000).max(0);
    let cookie = format!(
        "{}={session}; Path=/api/guest; Max-Age={seconds}; HttpOnly; SameSite=Strict{}",
        cookie_name(&share),
        if is_https { "; Secure" } else { "" }
    );
    (
        [(header::SET_COOKIE, cookie)],
        Json(json!({ "shareId": share })),
    )
        .into_response()
}

/// Whether this browser joined the share, so a reload skips the name.
async fn session_route(
    State(hub): State<Arc<Hub>>,
    Query(asked): Query<Asked>,
    headers: HeaderMap,
) -> Response {
    match guest(&hub, &headers, &asked.share) {
        Ok(_) => StatusCode::NO_CONTENT.into_response(),
        Err(refusal) => refuse(refusal),
    }
}

/// The share and the chat as they change, as server-sent events. It ends as
/// soon as the link does: stopped, replaced, the chat archived, or expired.
async fn stream(
    State(hub): State<Arc<Hub>>,
    Query(asked): Query<Asked>,
    headers: HeaderMap,
) -> Response {
    if let Err(refusal) = guest(&hub, &headers, &asked.share) {
        return refuse(refusal);
    }
    let Some(receiver) = hub.guests.watch(&asked.share) else {
        return refuse(Refusal::TooFast);
    };
    let expires_at = hub
        .guests
        .read(|book, _| book.find(&asked.share).map(|share| share.expires_at))
        .unwrap_or_default();
    let watching = Watching {
        hub: hub.clone(),
        share: asked.share,
        receiver,
        is_first: true,
        is_over: false,
        expires_at,
    };
    let events = futures_util::stream::unfold(watching, next_event);
    Sse::new(events)
        .keep_alive(KeepAlive::new().interval(Duration::from_secs(15)))
        .into_response()
}

struct Watching {
    hub: Arc<Hub>,
    share: String,
    receiver: tokio::sync::watch::Receiver<Frame>,
    is_first: bool,
    is_over: bool,
    expires_at: i64,
}

impl Drop for Watching {
    fn drop(&mut self) {
        self.hub.guests.unwatch(&self.share);
    }
}

fn frame_event(frame: &Frame) -> Event {
    match frame {
        Some(text) => Event::default().event("view").data(&**text),
        None => Event::default().event("ended").data("{}"),
    }
}

async fn next_event(mut watching: Watching) -> Option<(Result<Event, Infallible>, Watching)> {
    if watching.is_over {
        return None;
    }
    if watching.is_first {
        watching.is_first = false;
        let frame = watching.receiver.borrow_and_update().clone();
        watching.is_over = frame.is_none();
        return Some((Ok(frame_event(&frame)), watching));
    }
    let left = u64::try_from(watching.expires_at - crate::remote::now()).unwrap_or_default();
    let changed =
        tokio::time::timeout(Duration::from_millis(left), watching.receiver.changed()).await;
    let frame = match changed {
        Ok(Ok(())) => watching.receiver.borrow_and_update().clone(),
        // The share ended or expired.
        Ok(Err(_)) | Err(_) => None,
    };
    watching.is_over = frame.is_none();
    Some((Ok(frame_event(&frame)), watching))
}

/// One file of a message the guest is writing, as the raw body. The name is
/// in `X-File-Name`, percent-encoded.
async fn upload(
    State(hub): State<Arc<Hub>>,
    Query(asked): Query<Asked>,
    request: Request,
) -> Response {
    if !is_own_origin(request.headers()) {
        return refuse(Refusal::Invalid);
    }
    // The session is checked before the body is read, so only a guest makes
    // rcode read and keep up to 10 MB.
    if let Err(refusal) = guest(&hub, request.headers(), &asked.share) {
        return refuse(refusal);
    }
    if !hub
        .guests
        .take(&format!("post:{}", asked.share), MOST_POSTS)
    {
        return refuse(Refusal::TooFast);
    }
    let largest = usize::try_from(MOST_MESSAGE_BYTES).unwrap_or(usize::MAX);
    let headers = request.headers().clone();
    let declared = text(&headers, header::CONTENT_LENGTH).map(str::parse::<usize>);
    if declared.is_some_and(|length| length.is_err() || length.is_ok_and(|length| length > largest))
    {
        return refuse(Refusal::TooLarge);
    }
    let Ok(bytes) = to_bytes(request.into_body(), largest).await else {
        return refuse(Refusal::TooLarge);
    };
    let name = text(&headers, "x-file-name")
        .and_then(percent_decode)
        .unwrap_or_default();
    let mime = text(&headers, header::CONTENT_TYPE)
        .unwrap_or_default()
        .to_owned();
    let session = session(&headers, &asked.share)
        .unwrap_or_default()
        .to_owned();
    let size = bytes.len() as u64;
    let staged = hub.guests.change(|book, now| {
        (
            book.stage(
                &asked.share,
                &session,
                Upload {
                    name: &name,
                    mime: &mime,
                    head: &bytes[..bytes.len().min(16)],
                    size,
                },
                now,
            ),
            Vec::new(),
        )
    });
    let file = match staged {
        Ok(Ok(file)) => file,
        Ok(Err(refusal)) => return refuse(refusal),
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };
    let path = hub.guests.file_path(&asked.share, &file.id);
    let written = async {
        tokio::fs::create_dir_all(path.parent().unwrap_or(hub.guests.data())).await?;
        tokio::fs::write(&path, &bytes).await
    }
    .await;
    if written.is_err() {
        let _ = hub.guests.change(|book, _| {
            ((), {
                book.unstage(&asked.share, &file.id);
                Vec::new()
            })
        });
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    }
    Json(json!({ "id": file.id, "name": file.name, "size": file.size })).into_response()
}

fn percent_decode(value: &str) -> Option<String> {
    let mut bytes = Vec::new();
    let mut rest = value.bytes();
    while let Some(byte) = rest.next() {
        bytes.push(if byte == b'%' {
            let digits = [rest.next()?, rest.next()?];
            u8::from_str_radix(std::str::from_utf8(&digits).ok()?, 16).ok()?
        } else {
            byte
        });
    }
    String::from_utf8(bytes).ok()
}

#[derive(Deserialize)]
struct Submit {
    #[serde(default)]
    text: String,
    #[serde(default)]
    files: Vec<String>,
}

/// A guest's message, which waits until the person sends or dismisses it. It
/// never reaches an agent from here.
async fn submit(
    State(hub): State<Arc<Hub>>,
    Query(asked): Query<Asked>,
    request: Request,
) -> Response {
    if !is_own_origin(request.headers()) {
        return refuse(Refusal::Invalid);
    }
    if let Err(refusal) = guest(&hub, request.headers(), &asked.share) {
        return refuse(refusal);
    }
    if !hub
        .guests
        .take(&format!("post:{}", asked.share), MOST_POSTS)
    {
        return refuse(Refusal::TooFast);
    }
    let session = session(request.headers(), &asked.share)
        .unwrap_or_default()
        .to_owned();
    let message: Submit = match read_json(request).await {
        Ok(message) => message,
        Err(refusal) => return refuse(refusal),
    };
    let added = hub.guests.change(|book, now| {
        (
            book.submit(&asked.share, &session, &message.text, &message.files, now),
            Vec::new(),
        )
    });
    match added {
        Ok(Ok(_)) => {
            hub.guests.publish(&asked.share);
            hub.guests_changed();
            StatusCode::NO_CONTENT.into_response()
        }
        Ok(Err(refusal)) => refuse(refusal),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

/// A file of the shared chat that its view lists. The four image types show,
/// and anything else downloads as bytes, so nothing runs as a page here.
async fn file(
    State(hub): State<Arc<Hub>>,
    Path(id): Path<String>,
    Query(asked): Query<Asked>,
    headers: HeaderMap,
) -> Response {
    let chat = match guest(&hub, &headers, &asked.share) {
        Ok(chat) => chat,
        Err(refusal) => return refuse(refusal),
    };
    let Some(shared) = hub.guests.shared_file(&asked.share, &id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(path) = crate::agents::sessions::attachment_in(hub.guests.data(), &chat, &shared.saved)
    else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(bytes) = tokio::fs::read(path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let image = image_type(&bytes[..bytes.len().min(16)]);
    let mut response = Response::new(Body::from(bytes));
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(FILE_POLICY),
    );
    if let Some(image) = image {
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(image));
    } else {
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/octet-stream"),
        );
        let name: String = shared
            .name
            .chars()
            .map(|ch| {
                if ch.is_ascii_alphanumeric() || "._- ".contains(ch) {
                    ch
                } else {
                    '_'
                }
            })
            .collect();
        if let Ok(value) = HeaderValue::from_str(&format!("attachment; filename=\"{name}\"")) {
            headers.insert(header::CONTENT_DISPOSITION, value);
        }
    }
    response
}
