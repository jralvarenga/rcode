//! Carries what an agent asks of a remote MCP server to it, and the answer
//! back as it arrives. The server's headers and token are added here, so no
//! agent ever has them, and a token that ran out is renewed in the middle of a
//! chat. T3 Code's gateway does the same.
use super::{Store, config::Transport};
use crate::cli::environment::Environment;
use reqwest::{Method, StatusCode, Url, blocking, header, redirect};
use serde_json::json;
use std::{
    io::{Read, Write},
    sync::OnceLock,
    time::Duration,
};
use tiny_http::{Header, Request, Response};

const MAX_BODY: u64 = 8 * 1024 * 1024;
const SESSION: &str = "mcp-session-id";
/// Longest one answer may stream.
const LONGEST: Duration = Duration::from_secs(60 * 60);

/// Follows a redirect only within the server's own address, since a header it
/// was given could go anywhere otherwise.
pub fn client() -> &'static blocking::Client {
    static CLIENT: OnceLock<blocking::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        let same_origin = redirect::Policy::custom(|attempt| {
            let is_same = attempt
                .previous()
                .first()
                .is_some_and(|first| first.origin() == attempt.url().origin());
            if is_same && attempt.previous().len() < 5 {
                attempt.follow()
            } else {
                attempt.stop()
            }
        });
        blocking::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(LONGEST)
            .redirect(same_origin)
            .build()
            .unwrap_or_default()
    })
}

/// A request to a server with everything it's set up with.
pub fn request(
    method: Method,
    transport: &Transport,
    token: Option<&str>,
) -> Option<blocking::RequestBuilder> {
    let Transport::Http { url, headers, .. } = transport else {
        return None;
    };
    let mut request = client().request(method, Url::parse(url).ok()?);
    for one in headers {
        // The sign-in replaces a token that was written by hand.
        if token.is_none() || !one.name.eq_ignore_ascii_case("authorization") {
            request = request.header(&one.name, &one.value);
        }
    }
    Some(match token {
        Some(token) => request.bearer_auth(token),
        None => request,
    })
}

fn is_passed_on(name: &str) -> bool {
    matches!(name, "accept" | "content-type" | "last-event-id") || name.starts_with("mcp-")
}

/// Answers an agent's request to a server of rcode's.
pub fn relay(store: &Store, env: &Environment, name: &str, mut request: Request) {
    let method = match request.method() {
        tiny_http::Method::Post => Method::POST,
        tiny_http::Method::Delete => Method::DELETE,
        // A stream apart from any call is optional, and would be held open
        // here long after its agent is gone.
        _ => return refuse(request, 405, "This server only takes calls."),
    };
    let Some(transport) = store.usable(env, name) else {
        let message = format!("{name} isn't on in rcode, or 1Password didn't give its keys.");
        return refuse(request, 404, &message);
    };
    let mut body = Vec::new();
    let read = request
        .as_reader()
        .take(MAX_BODY + 1)
        .read_to_end(&mut body);
    if read.is_err() {
        return refuse(request, 400, "The request couldn't be read.");
    }
    if body.len() as u64 > MAX_BODY {
        return refuse(request, 413, "The request is too long.");
    }
    let passed: Vec<_> = request
        .headers()
        .iter()
        .map(|header| {
            let name = header.field.as_str().as_str().to_ascii_lowercase();
            (name, header.value.as_str().to_owned())
        })
        .filter(|(name, _)| is_passed_on(name))
        .collect();
    let send = |token: Option<&str>| {
        let mut outgoing = self::request(method.clone(), &transport, token)?;
        for (name, value) in &passed {
            outgoing = outgoing.header(name, value);
        }
        outgoing.body(body.clone()).send().ok()
    };
    let token = store.token(env, name, None);
    let mut response = send(token.as_deref());
    let is_refused = |response: &Option<blocking::Response>| {
        response
            .as_ref()
            .is_some_and(|response| response.status() == StatusCode::UNAUTHORIZED)
    };
    if is_refused(&response)
        && let Some(refused) = &token
    {
        // It can be taken back before its time.
        match store.token(env, name, Some(refused)) {
            Some(newer) if newer != *refused => response = send(Some(&newer)),
            _ => {}
        }
    }
    match response {
        None => refuse(request, 502, &format!("{name} couldn't be reached.")),
        // Without the server's own challenge, which would send the agent to
        // sign in by itself.
        Some(_) if is_refused(&response) => {
            store.forget_keys(name);
            let message = format!("Sign in to {name} in rcode's Settings, under MCP servers.");
            refuse(request, 401, &message);
        }
        Some(response) => {
            let _ = pass_back(request, response);
        }
    }
}

fn refuse(request: Request, status: u16, message: &str) {
    let text = json!({"error": message}).to_string();
    let mut response = Response::from_string(text).with_status_code(status);
    if let Ok(json) = Header::from_bytes("Content-Type", "application/json") {
        response.add_header(json);
    }
    let _ = request.respond(response);
}

/// Writes the answer in chunks as it comes. tiny_http's own writer waits until
/// it has 8 KB, which would hold back a stream of events.
fn pass_back(request: Request, mut response: blocking::Response) -> std::io::Result<()> {
    let status = response.status();
    let has_body = status != StatusCode::NO_CONTENT && status != StatusCode::NOT_MODIFIED;
    let mut head = format!(
        "HTTP/1.1 {} \r\nCache-Control: no-store\r\n",
        status.as_u16()
    );
    for (name, value) in response.headers() {
        let is_shown = *name == header::CONTENT_TYPE || name.as_str().starts_with("mcp-");
        if let (true, Ok(value)) = (is_shown, value.to_str()) {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    if has_body {
        head.push_str("Transfer-Encoding: chunked\r\n");
    }
    let mut writer = request.into_writer();
    write!(writer, "{head}\r\n")?;
    writer.flush()?;
    if !has_body {
        return Ok(());
    }
    let mut buffer = [0_u8; 16 * 1024];
    loop {
        // One that breaks off ends here too. The connection stays open, so the
        // agent would wait for the rest, and it can tell an answer is missing.
        let read = response.read(&mut buffer).unwrap_or(0);
        if read == 0 {
            break;
        }
        write!(writer, "{read:x}\r\n")?;
        writer.write_all(&buffer[..read])?;
        writer.write_all(b"\r\n")?;
        writer.flush()?;
    }
    writer.write_all(b"0\r\n\r\n")?;
    writer.flush()
}

/// The session a server opened with its answer.
pub fn session(response: &blocking::Response) -> Option<header::HeaderValue> {
    response.headers().get(SESSION).cloned()
}

/// Ends a session that was only opened to look at a server.
pub fn end_session(transport: &Transport, token: Option<&str>, session: &header::HeaderValue) {
    if let Some(request) = request(Method::DELETE, transport, token) {
        let _ = request
            .header(SESSION, session)
            .timeout(Duration::from_secs(5))
            .send();
    }
}
