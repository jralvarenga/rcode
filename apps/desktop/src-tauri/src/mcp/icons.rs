//! The icon of a server, for Settings: the one it advertises once rcode may
//! use it, or else its site's favicon. T3 Code finds them the same way. Only
//! the server's own site is asked, never an icon service.
use super::{
    Store,
    config::{Transport, safe_address},
    relay,
};
use crate::cli::environment::Environment;
use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Method, Url, blocking::Response, header};
use serde_json::{Value, json};
use std::{
    io::{BufRead, BufReader, Read},
    time::{Duration, Instant},
};

const MAX_ICON: u64 = 256 * 1024;
const MAX_ANSWER: u64 = 1024 * 1024;
/// Longest a whole search takes. A server that stalls has no icon.
const TIMEOUT: Duration = Duration::from_secs(6);
/// The first version of MCP whose servers advertise icons.
const VERSION: &str = "2025-11-25";

/// The icon of one of rcode's servers, as a data URL. One that is off isn't
/// sent its credentials, only asked for its favicon.
pub fn of_server(store: &Store, env: &Environment, name: &str) -> Option<String> {
    let transport = store.transport(name)?.expand(env).ok()?;
    let Transport::Http { url, .. } = &transport else {
        return None;
    };
    let url = safe_address(url)?;
    let deadline = Instant::now() + TIMEOUT;
    if store.usable(env, name).is_some() {
        let token = store.token(env, name, None);
        if let Some(icon) = advertised(&transport, &url, token.as_deref(), deadline) {
            return Some(icon);
        }
    }
    favicon(&url, deadline)
}

/// The favicon of the site at an address, as a data URL.
pub fn of_address(address: &str) -> Option<String> {
    favicon(&safe_address(address)?, Instant::now() + TIMEOUT)
}

fn left(deadline: Instant) -> Option<Duration> {
    let left = deadline.checked_duration_since(Instant::now())?;
    (!left.is_zero()).then_some(left)
}

fn favicon(url: &Url, deadline: Instant) -> Option<String> {
    candidates(url).into_iter().find_map(|address| {
        // Some sites refuse a request that doesn't say what sent it.
        let request = relay::client().get(address).header(
            header::USER_AGENT,
            concat!("rcode/", env!("CARGO_PKG_VERSION")),
        );
        image(request.timeout(left(deadline)?).send().ok()?)
    })
}

/// The server's own address, then its site's, with and without `www`: many
/// sites only answer at one of them. Never a suffix that many share, such as
/// `co.uk` or `vercel.app`.
fn candidates(url: &Url) -> Vec<Url> {
    let mut own = url.clone();
    own.set_path("/favicon.ico");
    own.set_query(None);
    own.set_fragment(None);
    let mut all = vec![own];
    let site = url.domain().and_then(|host| {
        let suffix = psl::suffix(host.as_bytes())?;
        suffix.is_known().then(|| psl::domain_str(host))?
    });
    for host in site
        .iter()
        .flat_map(|site| [(*site).to_owned(), format!("www.{site}")])
    {
        if let Ok(address) = Url::parse(&format!("{}://{host}/favicon.ico", url.scheme()))
            && !all.contains(&address)
        {
            all.push(address);
        }
    }
    all
}

/// An answer that is an image, as a data URL.
fn image(response: Response) -> Option<String> {
    if response.status() != 200 {
        return None;
    }
    let kind = response.headers().get(header::CONTENT_TYPE);
    let kind = kind.and_then(|kind| kind.to_str().ok()).unwrap_or_default();
    let kind = kind.split(';').next().unwrap_or_default().trim();
    let kind = kind.to_ascii_lowercase();
    let is_untyped = kind.is_empty() || kind == "application/octet-stream";
    let kind = if is_untyped && response.url().path().ends_with(".ico") {
        "image/x-icon"
    } else {
        kind.as_str()
    };
    let is_plain = |letter: char| letter.is_ascii_alphanumeric() || "+-.".contains(letter);
    if !kind.strip_prefix("image/")?.chars().all(is_plain) {
        return None;
    }
    let mut bytes = Vec::new();
    response.take(MAX_ICON + 1).read_to_end(&mut bytes).ok()?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_ICON {
        return None;
    }
    Some(format!("data:{kind};base64,{}", STANDARD.encode(bytes)))
}

/// The first icon a server says it has. Only one inside the answer or at the
/// server's own origin is taken, since another could name a private address.
fn advertised(
    transport: &Transport,
    server: &Url,
    token: Option<&str>,
    deadline: Instant,
) -> Option<String> {
    let response = relay::request(Method::POST, transport, token)?
        .header("Accept", "application/json, text/event-stream")
        .timeout(left(deadline)?)
        .json(&hello(VERSION))
        .send()
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let session = relay::session(&response);
    let source = first_icon(response);
    if let Some(session) = session {
        relay::end_session(transport, token, &session);
    }
    let source = source?;
    if source.starts_with("data:image/") {
        return (source.len() as u64 <= MAX_ICON * 4 / 3 + 64).then_some(source);
    }
    let address = server.join(&source).ok()?;
    if address.origin() != server.origin() {
        return None;
    }
    let Transport::Http { headers, oauth, .. } = transport else {
        return None;
    };
    let place = Transport::Http {
        url: address.into(),
        headers: headers.clone(),
        oauth: oauth.clone(),
    };
    let request = relay::request(Method::GET, &place, token)?;
    image(request.timeout(left(deadline)?).send().ok()?)
}

/// What an agent says first to a server.
pub fn hello(version: &str) -> Value {
    json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": version,
        "capabilities": {},
        "clientInfo": {"name": "rcode", "version": env!("CARGO_PKG_VERSION")},
    }})
}

/// Reads the answer to `initialize`, which comes whole or as an event. The
/// stream of events can stay open after it.
fn first_icon(response: Response) -> Option<String> {
    let kind = response.headers().get(header::CONTENT_TYPE);
    let is_stream = kind.is_some_and(|kind| kind.as_bytes().starts_with(b"text/event-stream"));
    let body = response.take(MAX_ANSWER);
    let answer: Value = if is_stream {
        BufReader::new(body)
            .lines()
            .map_while(Result::ok)
            .filter_map(|line| serde_json::from_str(line.strip_prefix("data:")?).ok())
            .find(|event: &Value| event["id"] == 1)?
    } else {
        serde_json::from_reader(body).ok()?
    };
    let icon = &answer["result"]["serverInfo"]["icons"][0]["src"];
    icon.as_str().map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn addresses(url: &str) -> Vec<String> {
        let all = candidates(&Url::parse(url).unwrap());
        all.into_iter().map(String::from).collect()
    }

    #[test]
    fn looks_at_the_server_then_at_its_site() {
        assert_eq!(
            addresses("https://mcp.example.co.uk/mcp?key=hunter2#a"),
            [
                "https://mcp.example.co.uk/favicon.ico",
                "https://example.co.uk/favicon.ico",
                "https://www.example.co.uk/favicon.ico",
            ]
        );
        assert_eq!(
            addresses("https://example.com:8443/mcp")[..2],
            [
                "https://example.com:8443/favicon.ico",
                "https://example.com/favicon.ico",
            ]
        );
    }

    #[test]
    fn never_looks_at_what_many_sites_share() {
        let all = addresses("https://my-mcp.vercel.app/mcp");
        assert!(!all.contains(&"https://vercel.app/favicon.ico".to_owned()));
        for local in [
            "http://localhost:3000",
            "http://app.localhost:3000",
            "http://127.0.0.1:3000",
        ] {
            assert_eq!(
                addresses(&format!("{local}/mcp")),
                [format!("{local}/favicon.ico")]
            );
        }
    }

    /// Asks real sites for their favicon, without credentials.
    #[test]
    #[ignore = "uses the network"]
    fn live_icons() {
        for host in [
            "mcp.linear.app",
            "mcp.atlassian.com",
            "mcp.neon.tech",
            "mcp.figma.com",
        ] {
            let icon = of_address(&format!("https://{host}/mcp"));
            println!(
                "{host}: {:?}",
                icon.as_deref().map(|icon| (&icon[..24], icon.len()))
            );
            assert!(icon.is_some(), "{host}");
        }
    }
}
