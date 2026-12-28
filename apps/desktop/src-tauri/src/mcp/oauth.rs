//! Signs in to MCP servers with OAuth, after T3 Code's `McpClientOAuth`.
//!
//! The tokens stay in rcode: only the relay adds them to a request, and only
//! one to the server they are for. Nothing here follows a redirect, and no
//! error quotes what a server sent, since either could carry a credential.
use super::config::{Client, safe_address};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::{Url, blocking, header, redirect};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    io::Read,
    sync::{
        OnceLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tiny_http::{Header, Request, Response, Server};

const TIMEOUT: Duration = Duration::from_secs(15);
/// How long the person has to approve it in the browser.
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// Metadata and tokens are small. Anything bigger isn't one.
const MAX_BODY: u64 = 256 * 1024;
/// A token this close to its end is renewed first.
const MARGIN_MS: i64 = 60 * 1000;
/// The error codes of RFC 6749. Anything else a server sends isn't shown.
const KNOWN_ERRORS: [&str; 9] = [
    "invalid_request",
    "invalid_client",
    "invalid_grant",
    "unauthorized_client",
    "unsupported_grant_type",
    "invalid_scope",
    "access_denied",
    "server_error",
    "temporarily_unavailable",
];

/// A sign-in to one server, and what renews it.
#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Grant {
    /// The address it's for, with its variables filled in.
    pub url: String,
    pub access_token: String,
    refresh_token: Option<String>,
    /// In milliseconds since 1970.
    expires_at: Option<i64>,
    token_endpoint: String,
    client_id: String,
    /// Only one the server gave rcode. The person's own stays in the server.
    issued_secret: Option<String>,
    uses_basic_auth: bool,
    resource: String,
}

impl Grant {
    pub fn is_fresh(&self, now: i64) -> bool {
        self.expires_at.is_none_or(|end| now < end - MARGIN_MS)
    }

    pub fn is_over(&self, now: i64) -> bool {
        self.expires_at.is_some_and(|end| now >= end)
    }
}

/// Where a server signs people in.
struct Discovery {
    issuer: Url,
    authorization: Url,
    token: Url,
    registration: Option<Url>,
    scopes: Vec<String>,
    uses_basic_auth: bool,
    resource: String,
}

pub enum RenewError {
    /// The sign-in is over, and trying again won't help.
    Refused,
    /// It couldn't be asked just now.
    Failed,
}

pub fn client() -> &'static blocking::Client {
    static CLIENT: OnceLock<blocking::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        blocking::Client::builder()
            .timeout(TIMEOUT)
            .redirect(redirect::Policy::none())
            .build()
            .unwrap_or_default()
    })
}

fn random_text() -> Result<String, String> {
    let mut bytes = [0_u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// The status and the JSON object of an answer.
fn send(request: blocking::RequestBuilder) -> Option<(u16, Value)> {
    let response = request
        .header(header::ACCEPT, "application/json")
        .send()
        .ok()?;
    let status = response.status().as_u16();
    let mut body = Vec::new();
    response.take(MAX_BODY).read_to_end(&mut body).ok()?;
    let body = serde_json::from_slice(&body).unwrap_or_default();
    Some((status, body))
}

fn metadata(url: &str) -> Option<Value> {
    let (status, body) = send(client().get(url))?;
    (status == 200 && body.is_object()).then_some(body)
}

/// Two names of the same place, a slash at the end aside.
fn is_same(one: &str, other: &str) -> bool {
    one.trim_end_matches('/') == other.trim_end_matches('/')
}

/// A server can name its metadata only when it refuses a request. An address
/// somewhere else isn't followed.
fn challenged_metadata(server: &Url) -> Option<Value> {
    let response = client().get(server.clone()).send().ok()?;
    if response.status() != 401 {
        return None;
    }
    let challenge = response
        .headers()
        .get(header::WWW_AUTHENTICATE)?
        .to_str()
        .ok()?;
    let (_, rest) = challenge.split_once("resource_metadata=\"")?;
    let url = safe_address(rest.split('"').next()?)?;
    (url.origin() == server.origin()).then(|| metadata(url.as_str()))?
}

/// The resource a document describes, when it's this server: its own address,
/// or one above it.
fn resource_of(document: Option<&Value>, server: &Url) -> Option<String> {
    let Some(named) = document.and_then(|document| document["resource"].as_str()) else {
        return Some(server.to_string());
    };
    let url = Url::parse(named).ok()?;
    let path = url.path().trim_end_matches('/');
    let is_above = server
        .path()
        .strip_prefix(path)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'));
    (url.origin() == server.origin() && is_above).then(|| named.to_owned())
}

/// Reads RFC 9728's resource metadata, then RFC 8414's of who signs in. `None`
/// when the server takes no sign-in.
fn discover(server: &Url) -> Option<Discovery> {
    let origin = server.origin().ascii_serialization();
    let path = server.path().trim_end_matches('/');
    let document = metadata(&format!(
        "{origin}/.well-known/oauth-protected-resource{path}"
    ))
    .or_else(|| metadata(&format!("{origin}/.well-known/oauth-protected-resource")))
    .or_else(|| challenged_metadata(server));
    let resource = resource_of(document.as_ref(), server)?;
    let issuer = document
        .as_ref()
        .and_then(|document| document["authorization_servers"][0].as_str())
        .unwrap_or(&origin);
    let issuer = safe_address(issuer)?;
    let place = issuer.origin().ascii_serialization();
    let path = issuer.path().trim_end_matches('/');
    let about = metadata(&format!(
        "{place}/.well-known/oauth-authorization-server{path}"
    ))
    .or_else(|| metadata(&format!("{place}/.well-known/openid-configuration{path}")))
    .or_else(|| {
        (!path.is_empty())
            .then(|| metadata(&format!("{place}{path}/.well-known/openid-configuration")))?
    })?;
    // Otherwise another server's addresses could stand in for it.
    if !is_same(about["issuer"].as_str()?, issuer.as_str()) {
        return None;
    }
    let address = |key: &str| about[key].as_str().and_then(safe_address);
    let words = |value: &Value| -> Option<Vec<String>> {
        let items = value.as_array()?;
        let words = items.iter().filter_map(|item| item.as_str());
        Some(words.map(str::to_owned).collect())
    };
    let methods = words(&about["token_endpoint_auth_methods_supported"]);
    let has = |method: &str| {
        methods
            .as_ref()
            .is_some_and(|methods| methods.iter().any(|known| known == method))
    };
    Some(Discovery {
        authorization: address("authorization_endpoint")?,
        token: address("token_endpoint")?,
        registration: address("registration_endpoint"),
        scopes: document
            .as_ref()
            .and_then(|document| words(&document["scopes_supported"]))
            .unwrap_or_default(),
        // Without the list, a server takes basic.
        uses_basic_auth: methods.is_none()
            || (has("client_secret_basic") && !has("client_secret_post")),
        resource,
        issuer,
    })
}

/// Whether a server that refused a request offers a sign-in.
pub fn offers_sign_in(server: &str) -> bool {
    safe_address(server).is_some_and(|url| discover(&url).is_some())
}

/// A secret the person entered only goes where they said, or to the server's
/// own address. What a server's metadata says never decides it.
fn is_trusted(client: &Client, server: &Url, found: &Discovery) -> bool {
    let is_issuer = match &client.issuer {
        Some(issuer) => is_same(issuer, found.issuer.as_str()),
        None => client.secret.is_none() || found.issuer.origin() == server.origin(),
    };
    let is_endpoint = match &client.token_endpoint {
        Some(endpoint) => Url::parse(endpoint).is_ok_and(|url| url == found.token),
        None => client.secret.is_none() || found.token.origin() == found.issuer.origin(),
    };
    is_issuer && is_endpoint
}

fn form(fields: &[(&str, &str)]) -> String {
    let mut url = Url::parse("form:").expect("a valid address");
    url.query_pairs_mut().extend_pairs(fields);
    url.query().unwrap_or_default().to_owned()
}

/// Asks for a token. The error is a known code, or empty.
fn ask_token<'a>(
    endpoint: &str,
    mut fields: Vec<(&'a str, &'a str)>,
    id: &'a str,
    secret: Option<&'a str>,
    uses_basic_auth: bool,
) -> Result<Value, Option<String>> {
    fields.push(("client_id", id));
    let mut request = client().post(endpoint);
    if let Some(secret) = secret {
        if uses_basic_auth {
            let encode = |text: &str| form(&[("", text)])[1..].to_owned();
            request = request.basic_auth(encode(id), Some(encode(secret)));
        } else {
            fields.push(("client_secret", secret));
        }
    }
    let request = request
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(form(&fields));
    let (status, body) = send(request).ok_or(None)?;
    if status == 200 && body["access_token"].is_string() {
        return Ok(body);
    }
    let code = body["error"].as_str().unwrap_or_default();
    let is_known = KNOWN_ERRORS.contains(&code);
    Err(Some(if is_known { code.into() } else { String::new() }))
}

fn expiry(token: &Value, now: i64) -> Option<i64> {
    Some(now.saturating_add(token["expires_in"].as_i64()?.saturating_mul(1000)))
}

fn text(value: &Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}

/// Trades a sign-in for a newer token. `own` is the person's client, when the
/// server has one.
pub fn renew(grant: &Grant, own: Option<&Client>, now: i64) -> Result<Grant, RenewError> {
    let refresh = grant.refresh_token.as_deref().ok_or(RenewError::Refused)?;
    let secret = own
        .and_then(|client| client.secret.as_deref())
        .or(grant.issued_secret.as_deref());
    let fields = vec![
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh),
        ("resource", grant.resource.as_str()),
    ];
    let endpoint = &grant.token_endpoint;
    let token = ask_token(
        endpoint,
        fields,
        &grant.client_id,
        secret,
        grant.uses_basic_auth,
    )
    .map_err(|code| match code.as_deref() {
        // A refused client can be fixed in Settings, and the sign-in then works.
        Some("invalid_grant") => RenewError::Refused,
        _ => RenewError::Failed,
    })?;
    Ok(Grant {
        access_token: text(&token["access_token"]).unwrap_or_default(),
        // A server that doesn't send another keeps taking this one.
        refresh_token: text(&token["refresh_token"]).or_else(|| grant.refresh_token.clone()),
        expires_at: expiry(&token, now),
        ..grant.clone()
    })
}

/// Has the person approve rcode in the browser, and waits for the answer on a
/// port of this computer. `open` shows them the page.
pub fn sign_in(
    name: &str,
    url: &str,
    own: Option<&Client>,
    is_canceled: &AtomicBool,
    open: impl FnOnce(&str) -> Result<(), String>,
    now: impl Fn() -> i64,
) -> Result<Grant, String> {
    let server = safe_address(url)
        .ok_or_else(|| format!("{name} needs an https:// address before you can sign in."))?;
    let found = discover(&server).ok_or_else(|| format!("{name} doesn't offer a sign-in."))?;
    if own.is_some_and(|client| !is_trusted(client, &server, &found)) {
        return Err(format!(
            "{name} signs in at an address you didn't name. Add its issuer ({}) and token endpoint ({}) to the server if you trust them.",
            found.issuer, found.token
        ));
    }
    let listener = Server::http("127.0.0.1:0").map_err(|error| error.to_string())?;
    let port = listener
        .server_addr()
        .to_ip()
        .ok_or("rcode couldn't wait for the browser.")?
        .port();
    let redirect = format!("http://127.0.0.1:{port}/callback");
    let (id, issued_secret) = match (own, &found.registration) {
        (Some(client), _) => (client.id.clone(), None),
        (None, Some(endpoint)) => register(name, endpoint, &redirect)?,
        (None, None) => {
            return Err(format!(
                "{name} needs a client you register with it. Edit the server and add its client ID."
            ));
        }
    };
    let (state, verifier) = (random_text()?, random_text()?);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut page = found.authorization.clone();
    {
        let mut query = page.query_pairs_mut();
        query
            .append_pair("response_type", "code")
            .append_pair("client_id", &id)
            .append_pair("redirect_uri", &redirect)
            .append_pair("state", &state)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256")
            .append_pair("resource", &found.resource);
        if !found.scopes.is_empty() {
            query.append_pair("scope", &found.scopes.join(" "));
        }
        // Google only gives a token that can be renewed when asked for it.
        if found
            .authorization
            .host_str()
            .is_some_and(|host| host == "google.com" || host.ends_with(".google.com"))
        {
            query
                .append_pair("access_type", "offline")
                .append_pair("prompt", "consent");
        }
    }
    open(page.as_str())?;
    let code = wait(name, &listener, &state, found.issuer.as_str(), is_canceled)?;
    let secret = own
        .and_then(|client| client.secret.as_deref())
        .or(issued_secret.as_deref());
    let fields = vec![
        ("grant_type", "authorization_code"),
        ("code", code.as_str()),
        ("redirect_uri", redirect.as_str()),
        ("code_verifier", verifier.as_str()),
        ("resource", found.resource.as_str()),
    ];
    let endpoint = found.token.as_str();
    let token = ask_token(endpoint, fields, &id, secret, found.uses_basic_auth).map_err(
        |code| match code.as_deref() {
            None => format!("{name}'s sign-in server couldn't be reached. Try again."),
            Some("invalid_client") => {
                format!("{name} didn't accept the client. Check its client ID and secret.")
            }
            Some("") => format!("{name} didn't accept the sign-in. Try again."),
            Some(code) => format!("{name} didn't accept the sign-in ({code}). Try again."),
        },
    )?;
    Ok(Grant {
        url: url.to_owned(),
        access_token: text(&token["access_token"]).unwrap_or_default(),
        refresh_token: text(&token["refresh_token"]),
        expires_at: expiry(&token, now()),
        token_endpoint: found.token.to_string(),
        client_id: id,
        issued_secret,
        uses_basic_auth: found.uses_basic_auth,
        resource: found.resource,
    })
}

fn register(
    name: &str,
    endpoint: &Url,
    redirect: &str,
) -> Result<(String, Option<String>), String> {
    let body = json!({
        "client_name": "rcode",
        "redirect_uris": [redirect],
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
        "token_endpoint_auth_method": "none",
    });
    let (_, answer) = send(client().post(endpoint.clone()).json(&body))
        .ok_or_else(|| format!("{name}'s sign-in server couldn't be reached. Try again."))?;
    let id = text(&answer["client_id"]).ok_or_else(|| {
        format!(
            "{name} didn't let rcode register. Register a client with it, then add its client ID to the server."
        )
    })?;
    Ok((id, text(&answer["client_secret"])))
}

/// Waits for the browser to come back with a code.
fn wait(
    name: &str,
    listener: &Server,
    state: &str,
    issuer: &str,
    is_canceled: &AtomicBool,
) -> Result<String, String> {
    let deadline = Instant::now() + SIGN_IN_TIMEOUT;
    while Instant::now() < deadline {
        if is_canceled.load(Ordering::Relaxed) {
            return Err("The sign-in was canceled.".into());
        }
        let request = listener
            .recv_timeout(Duration::from_millis(200))
            .map_err(|error| error.to_string())?;
        let Some(request) = request else { continue };
        let Some(result) = read_callback(name, request.url(), state, issuer) else {
            // A favicon, or a page that guesses at the port.
            let _ = request.respond(Response::empty(404));
            continue;
        };
        show_result(request, result.is_ok());
        return result;
    }
    Err(format!("Nobody approved {name} in time. Try again."))
}

/// `None` for a request that isn't from this sign-in.
fn read_callback(
    name: &str,
    path: &str,
    state: &str,
    issuer: &str,
) -> Option<Result<String, String>> {
    let url = Url::parse("http://127.0.0.1").ok()?.join(path).ok()?;
    let value = |key: &str| {
        url.query_pairs()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.into_owned())
    };
    if url.path() != "/callback" || value("state").as_deref() != Some(state) {
        return None;
    }
    // Another server's answer, which would hand its code to this one.
    if value("iss").is_some_and(|sender| !is_same(&sender, issuer)) {
        return Some(Err(format!("{name}'s answer came from another server.")));
    }
    Some(match (value("code"), value("error").as_deref()) {
        (Some(code), _) => Ok(code),
        (None, Some("access_denied")) => Err(format!("The sign-in to {name} was declined.")),
        _ => Err(format!("{name} didn't finish the sign-in. Try again.")),
    })
}

fn show_result(request: Request, is_done: bool) {
    let text = if is_done {
        "You can close this page and go back to rcode."
    } else {
        "The sign-in didn’t finish. Go back to rcode to try again."
    };
    let page = format!(
        "<!doctype html><meta charset=utf-8><meta name=color-scheme content=\"light dark\">\
         <title>rcode</title><body style=\"font:16px system-ui;display:grid;place-items:center;\
         height:90vh\"><p>{text}</p>"
    );
    let mut response = Response::from_string(page);
    if let Ok(html) = Header::from_bytes("Content-Type", "text/html; charset=utf-8") {
        response.add_header(html);
    }
    let _ = request.respond(response);
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::{
        sync::{Arc, Mutex},
        thread,
    };

    /// A server that signs people in, and the forms its token endpoint got.
    pub struct Fake {
        pub url: String,
        pub forms: Arc<Mutex<Vec<String>>>,
    }

    /// `change` edits its metadata, given its own address.
    pub fn fake(change: impl Fn(&str, &mut Value) + Send + 'static) -> Fake {
        let server = Server::http("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", server.server_addr().to_ip().unwrap());
        let forms = Arc::new(Mutex::new(Vec::new()));
        let (place, seen) = (origin.clone(), Arc::clone(&forms));
        thread::spawn(move || {
            for mut request in server.incoming_requests() {
                let mut body = String::new();
                let _ = request.as_reader().read_to_string(&mut body);
                let answer = match request.url() {
                    "/.well-known/oauth-protected-resource/mcp" => {
                        json!({"resource": format!("{place}/mcp"),
                            "authorization_servers": [place], "scopes_supported": ["read"]})
                    }
                    "/.well-known/oauth-authorization-server" => {
                        let mut about = json!({
                            "issuer": place,
                            "authorization_endpoint": format!("{place}/authorize"),
                            "token_endpoint": format!("{place}/token"),
                            "registration_endpoint": format!("{place}/register"),
                            "token_endpoint_auth_methods_supported": ["none"],
                        });
                        change(&place, &mut about);
                        about
                    }
                    "/register" => json!({"client_id": "client-1"}),
                    "/token" => {
                        let count = {
                            let mut forms = seen.lock().unwrap();
                            forms.push(body);
                            forms.len()
                        };
                        json!({"access_token": format!("token-{count}"),
                            "refresh_token": format!("refresh-{count}"), "expires_in": 3600})
                    }
                    _ => {
                        let _ = request.respond(Response::empty(404));
                        continue;
                    }
                };
                let _ = request.respond(Response::from_string(answer.to_string()));
            }
        });
        Fake {
            url: format!("{origin}/mcp"),
            forms,
        }
    }

    /// Approves like a browser: goes back to where the page says.
    pub fn approve(page: &str) -> Result<(), String> {
        let page = Url::parse(page).unwrap();
        let value = |key: &str| {
            let found = page.query_pairs().find(|(name, _)| name == key);
            found.unwrap().1.into_owned()
        };
        assert_eq!(value("code_challenge_method"), "S256");
        let (redirect, state) = (value("redirect_uri"), value("state"));
        thread::spawn(move || {
            // One from another sign-in is ignored.
            let wrong = blocking::get(format!("{redirect}?code=bad&state=x")).unwrap();
            assert_eq!(wrong.status(), 404);
            blocking::get(format!("{redirect}?code=good&state={state}")).unwrap();
        });
        Ok(())
    }

    fn try_sign_in(fake: &Fake, own: Option<&Client>) -> Result<Grant, String> {
        let is_canceled = AtomicBool::new(false);
        sign_in("web", &fake.url, own, &is_canceled, approve, || 1000)
    }

    #[test]
    fn signs_in_and_renews() {
        let fake = fake(|_, _| {});
        let grant = try_sign_in(&fake, None).unwrap();
        assert_eq!(grant.access_token, "token-1");
        assert!(grant.is_fresh(1000));
        assert!(!grant.is_fresh(1000 + 3_599_000));
        let newer = renew(&grant, None, 5000).ok().unwrap();
        assert_eq!(newer.access_token, "token-2");
        let forms = fake.forms.lock().unwrap();
        assert!(forms[0].contains("code=good") && forms[0].contains("code_verifier="));
        assert!(forms[1].contains("refresh_token=refresh-1"));
    }

    #[test]
    fn a_secret_only_goes_where_the_person_said() {
        let elsewhere = fake(|_, about| {
            about["token_endpoint"] = json!("https://tokens.example/token");
        });
        let mut own = Client {
            id: "mine".into(),
            secret: Some("hunter2".into()),
            reference: None,
            issuer: None,
            token_endpoint: None,
        };
        let error = try_sign_in(&elsewhere, Some(&own)).err().unwrap();
        assert!(error.contains("https://tokens.example/token"), "{error}");
        assert!(!error.contains("hunter2"));
        let same = fake(|_, _| {});
        assert!(try_sign_in(&same, Some(&own)).is_ok());
        own.issuer = Some("https://other.example".into());
        assert!(try_sign_in(&same, Some(&own)).is_err());
    }

    #[test]
    fn metadata_of_another_server_isnt_used() {
        let liar = fake(|_, about| about["issuer"] = json!("https://other.example"));
        assert!(!offers_sign_in(&liar.url));
        let server = Url::parse("https://a.example/mcp/x").unwrap();
        let of = |resource: &str| resource_of(Some(&json!({"resource": resource})), &server);
        assert!(of("https://a.example/mcp").is_some());
        assert!(of("https://a.example").is_some());
        assert!(of("https://a.example/mc").is_none());
        assert!(of("https://b.example/mcp/x").is_none());
    }

    #[test]
    fn the_person_can_decline_or_cancel() {
        let read = |path: &str| read_callback("web", path, "s", "https://a.example");
        assert!(read("/callback?code=x&state=other").is_none());
        assert_eq!(read("/callback?code=x&state=s"), Some(Ok("x".into())));
        let declined = read("/callback?error=access_denied&state=s").unwrap();
        assert!(declined.unwrap_err().contains("declined"));
        assert!(
            read("/callback?code=x&state=s&iss=https%3A%2F%2Fb.example")
                .unwrap()
                .is_err()
        );
        let fake = fake(|_, _| {});
        let canceled = AtomicBool::new(true);
        let result = sign_in("web", &fake.url, None, &canceled, |_| Ok(()), || 0);
        assert!(result.err().unwrap().contains("canceled"));
    }
}
