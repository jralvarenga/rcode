//! Signing in to T3 with its public OAuth client, as T3 Code's CLI does: in the
//! browser, coming back to a fixed port of this computer, or with a code typed
//! on another device for a computer without a screen.
//!
//! Adapted from T3 Code's `apps/server/src/cloud/CliTokenManager.ts` and
//! `packages/shared/src/connectAuth.ts` (MIT).
use super::http::{client, send};
use super::jose;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use tiny_http::{Header, Response, Server};

const TOKEN_TIMEOUT: Duration = Duration::from_secs(10);
pub const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// A token is renewed this long before it ends.
pub const RENEW_EARLY_MS: i64 = 5 * 60 * 1000;
const SCOPES: &str = "openid profile email offline_access";
const DEVICE_GRANT: &str = "urn:ietf:params:oauth:grant-type:device_code";

/// Where T3's services are. Tests point them at fakes.
#[derive(Clone, Debug)]
pub struct Endpoints {
    pub clerk: String,
    pub client_id: String,
    pub relay: String,
    pub app: String,
    pub callback_port: u16,
}

impl Default for Endpoints {
    /// T3 Code's own public configuration.
    fn default() -> Self {
        Self {
            clerk: "https://clerk.t3.codes".into(),
            client_id: "hzxSgY2cH10sDU2r".into(),
            relay: "https://relay.t3.codes".into(),
            app: "https://app.t3.codes".into(),
            callback_port: 34338,
        }
    }
}

impl Endpoints {
    fn token(&self) -> String {
        format!("{}/oauth/token", self.clerk.trim_end_matches('/'))
    }

    fn redirect(&self) -> String {
        format!("http://127.0.0.1:{}/callback", self.callback_port)
    }
}

/// A sign-in. Only Rust ever sees it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
    /// The account's email or name, to show.
    #[serde(default)]
    pub identity: Option<String>,
}

impl Tokens {
    pub fn needs_renewal(&self, now: i64) -> bool {
        self.expires_at - RENEW_EARLY_MS <= now
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum ClerkError {
    /// The sign-in is over: sign in again.
    SignInAgain,
    /// It couldn't be asked just now.
    Unavailable,
    Canceled,
    TimedOut,
    Denied,
    /// The port T3's sign-in comes back to is taken.
    PortTaken,
}

impl ClerkError {
    pub fn describe(&self) -> &'static str {
        match self {
            Self::SignInAgain => "Sign in to T3 Code again.",
            Self::Unavailable => "T3 Code's sign-in couldn't be reached. Try again.",
            Self::Canceled => "The sign-in was canceled.",
            Self::TimedOut => "Nobody finished the sign-in in time. Try again.",
            Self::Denied => "The sign-in was declined.",
            Self::PortTaken => {
                "Another app is using the port T3 Code's sign-in comes back to (34338). Close it and try again."
            }
        }
    }
}

/// What the browser sign-in needs to come back.
pub struct Pkce {
    pub verifier: String,
    pub state: String,
    pub url: String,
}

impl Pkce {
    pub fn new(endpoints: &Endpoints) -> Result<Self, String> {
        let verifier = jose::encode(&jose::random(32)?);
        let state = jose::encode(&jose::random(16)?);
        let challenge = jose::sha256(&verifier);
        let url = format!(
            "{}/connect#state={state}&challenge={challenge}&port={}",
            endpoints.app.trim_end_matches('/'),
            endpoints.callback_port
        );
        Ok(Self {
            verifier,
            state,
            url,
        })
    }
}

/// Listens where the browser comes back. Opened before the browser is.
pub fn listen(endpoints: &Endpoints) -> Result<Server, ClerkError> {
    Server::http(("127.0.0.1", endpoints.callback_port)).map_err(|_| ClerkError::PortTaken)
}

/// Waits for the browser to come back with a code, for this sign-in only.
pub fn wait(server: &Server, state: &str, is_canceled: &AtomicBool) -> Result<String, ClerkError> {
    let deadline = Instant::now() + SIGN_IN_TIMEOUT;
    while Instant::now() < deadline {
        if is_canceled.load(Ordering::Relaxed) {
            return Err(ClerkError::Canceled);
        }
        let Ok(Some(request)) = server.recv_timeout(Duration::from_millis(200)) else {
            continue;
        };
        match read_callback(request.url(), state) {
            Some(code) => {
                respond(request, true);
                return Ok(code);
            }
            None => respond(request, false),
        }
    }
    Err(ClerkError::TimedOut)
}

fn read_callback(path: &str, state: &str) -> Option<String> {
    let url = reqwest::Url::parse("http://127.0.0.1")
        .ok()?
        .join(path)
        .ok()?;
    if url.path() != "/callback" {
        return None;
    }
    let value = |key: &str| {
        url.query_pairs()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.into_owned())
    };
    let given = value("state")?;
    // Compared by hash, so the time it takes says nothing about the state.
    if jose::sha256(&given) != jose::sha256(state) {
        return None;
    }
    value("code").filter(|code| !code.is_empty())
}

fn respond(request: tiny_http::Request, is_done: bool) {
    let (status, text) = if is_done {
        (200, "You can close this page and go back to rcode.")
    } else {
        (400, "This isn't the T3 Code sign-in rcode is waiting for.")
    };
    let page = format!(
        "<!doctype html><meta charset=utf-8><meta name=color-scheme content=\"light dark\">\
         <title>rcode</title><body style=\"font:16px system-ui;display:grid;place-items:center;\
         height:90vh\"><p>{text}</p>"
    );
    let mut response = Response::from_string(page).with_status_code(status);
    if let Ok(html) = Header::from_bytes("Content-Type", "text/html; charset=utf-8") {
        response.add_header(html);
    }
    let _ = request.respond(response);
}

/// Trades the browser's code for tokens.
pub async fn exchange(
    endpoints: &Endpoints,
    code: &str,
    verifier: &str,
) -> Result<Tokens, ClerkError> {
    let redirect = endpoints.redirect();
    token(
        endpoints,
        &[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", &redirect),
            ("client_id", &endpoints.client_id),
            ("code_verifier", verifier),
        ],
        None,
        super::now_ms(),
    )
    .await
}

/// Renews a sign-in. The answer can carry a new refresh token, which must be
/// kept before the access token is used.
pub async fn renew(endpoints: &Endpoints, tokens: &Tokens) -> Result<Tokens, ClerkError> {
    let mut renewed = token(
        endpoints,
        &[
            ("grant_type", "refresh_token"),
            ("refresh_token", &tokens.refresh_token),
            ("client_id", &endpoints.client_id),
        ],
        Some(&tokens.refresh_token),
        super::now_ms(),
    )
    .await?;
    if renewed.identity.is_none() {
        renewed.identity.clone_from(&tokens.identity);
    }
    Ok(renewed)
}

async fn token(
    endpoints: &Endpoints,
    form: &[(&str, &str)],
    old_refresh: Option<&str>,
    now: i64,
) -> Result<Tokens, ClerkError> {
    let request = client().post(endpoints.token()).form(form);
    let answer = send(request, TOKEN_TIMEOUT)
        .await
        .ok_or(ClerkError::Unavailable)?;
    if is_final(answer.status) {
        return Err(ClerkError::SignInAgain);
    }
    if !(200..300).contains(&answer.status) {
        return Err(ClerkError::Unavailable);
    }
    read_tokens(&answer.body, old_refresh, now).ok_or(ClerkError::Unavailable)
}

/// A 4xx that waiting won't change.
fn is_final(status: u16) -> bool {
    (400..500).contains(&status) && status != 408 && status != 429
}

fn read_tokens(body: &Value, old_refresh: Option<&str>, now: i64) -> Option<Tokens> {
    let access_token = body["access_token"]
        .as_str()
        .filter(|token| !token.is_empty())?;
    let expires_in = body["expires_in"].as_f64()?;
    let refresh_token = body["refresh_token"]
        .as_str()
        .or(old_refresh)
        .unwrap_or_default();
    Some(Tokens {
        access_token: access_token.to_owned(),
        refresh_token: refresh_token.to_owned(),
        expires_at: now + (expires_in * 1000.0) as i64,
        identity: body["id_token"].as_str().and_then(identity),
    })
}

/// Whom an ID token is for, only to show it. Nothing trusts it.
fn identity(id_token: &str) -> Option<String> {
    let claims: Value = serde_json::from_slice(&jose::decode(id_token.split('.').nth(1)?)?).ok()?;
    ["email", "preferred_username", "sub"]
        .iter()
        .find_map(|key| claims[*key].as_str().filter(|text| !text.is_empty()))
        .map(|text| {
            text.chars()
                .filter(|letter| !letter.is_control())
                .take(120)
                .collect()
        })
}

/// A sign-in finished on another device.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceGrant {
    #[serde(skip)]
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: Option<String>,
    pub expires_at: i64,
    #[serde(skip)]
    pub interval_ms: u64,
}

pub async fn start_device_grant(endpoints: &Endpoints) -> Result<DeviceGrant, ClerkError> {
    let url = format!(
        "{}/oauth/device_authorization",
        endpoints.clerk.trim_end_matches('/')
    );
    let request = client().post(url).form(&[
        ("client_id", endpoints.client_id.as_str()),
        ("scope", SCOPES),
    ]);
    let answer = send(request, TOKEN_TIMEOUT)
        .await
        .ok_or(ClerkError::Unavailable)?;
    if !(200..300).contains(&answer.status) {
        return Err(ClerkError::Unavailable);
    }
    let body = &answer.body;
    let text = |key: &str| body[key].as_str().map(str::to_owned);
    let expires_in = body["expires_in"].as_f64().ok_or(ClerkError::Unavailable)?;
    Ok(DeviceGrant {
        device_code: text("device_code").ok_or(ClerkError::Unavailable)?,
        user_code: text("user_code").ok_or(ClerkError::Unavailable)?,
        verification_uri: text("verification_uri").ok_or(ClerkError::Unavailable)?,
        verification_uri_complete: text("verification_uri_complete"),
        expires_at: super::now_ms() + (expires_in * 1000.0) as i64,
        interval_ms: body["interval"]
            .as_f64()
            .map_or(5000, |seconds| (seconds.max(1.0) * 1000.0) as u64),
    })
}

/// Asks until the person finishes on the other device, as RFC 8628 says.
pub async fn finish_device_grant(
    endpoints: &Endpoints,
    grant: &DeviceGrant,
    is_canceled: &AtomicBool,
) -> Result<Tokens, ClerkError> {
    let mut interval = grant.interval_ms;
    loop {
        tokio::time::sleep(Duration::from_millis(interval)).await;
        if is_canceled.load(Ordering::Relaxed) {
            return Err(ClerkError::Canceled);
        }
        if super::now_ms() >= grant.expires_at {
            return Err(ClerkError::TimedOut);
        }
        let request = client().post(endpoints.token()).form(&[
            ("grant_type", DEVICE_GRANT),
            ("device_code", grant.device_code.as_str()),
            ("client_id", endpoints.client_id.as_str()),
        ]);
        let Some(answer) = send(request, TOKEN_TIMEOUT).await else {
            interval += 5000;
            continue;
        };
        if (200..300).contains(&answer.status) {
            return read_tokens(&answer.body, None, super::now_ms()).ok_or(ClerkError::Unavailable);
        }
        match answer.body["error"].as_str() {
            Some("authorization_pending") => {}
            Some("slow_down") => interval += 5000,
            Some("expired_token") => return Err(ClerkError::TimedOut),
            Some("access_denied") => return Err(ClerkError::Denied),
            _ if answer.status >= 500 => interval += 5000,
            _ => return Err(ClerkError::Unavailable),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn makes_the_link_t3_codes_app_reads() {
        let endpoints = Endpoints::default();
        let pkce = Pkce::new(&endpoints).unwrap();
        assert!(pkce.url.starts_with("https://app.t3.codes/connect#state="));
        assert!(pkce.url.ends_with("&port=34338"));
        assert!(
            pkce.url
                .contains(&format!("challenge={}", jose::sha256(&pkce.verifier)))
        );
        assert_eq!(jose::decode(&pkce.verifier).unwrap().len(), 32);
        assert_eq!(jose::decode(&pkce.state).unwrap().len(), 16);
        assert!(!pkce.url.contains(&pkce.verifier));
    }

    #[test]
    fn takes_only_its_own_callback() {
        assert_eq!(read_callback("/callback?code=c&state=s", "s").unwrap(), "c");
        assert!(read_callback("/callback?code=c&state=x", "s").is_none());
        assert!(read_callback("/other?code=c&state=s", "s").is_none());
        assert!(read_callback("/callback?state=s", "s").is_none());
    }

    #[test]
    fn keeps_the_refresh_token_when_none_comes() {
        let body = json!({ "access_token": "a", "expires_in": 60, "token_type": "Bearer" });
        let tokens = read_tokens(&body, Some("old"), 1000).unwrap();
        assert_eq!(tokens.refresh_token, "old");
        assert_eq!(tokens.expires_at, 61_000);
        let body = json!({ "access_token": "a", "refresh_token": "new", "expires_in": 60 });
        assert_eq!(
            read_tokens(&body, Some("old"), 0).unwrap().refresh_token,
            "new"
        );
        assert!(tokens.needs_renewal(61_000 - RENEW_EARLY_MS));
        assert!(!tokens.needs_renewal(60_000 - RENEW_EARLY_MS));
    }

    #[test]
    fn reads_whom_the_sign_in_is_for() {
        let claims = jose::encode(br#"{"sub":"user_1","email":"a@b.c"}"#);
        assert_eq!(identity(&format!("x.{claims}.y")).unwrap(), "a@b.c");
        let claims = jose::encode(br#"{"sub":"user_1"}"#);
        assert_eq!(identity(&format!("x.{claims}.y")).unwrap(), "user_1");
        assert!(identity("nonsense").is_none());
    }

    #[test]
    fn only_some_refusals_end_a_sign_in() {
        assert!(is_final(400) && is_final(401));
        assert!(!is_final(408) && !is_final(429) && !is_final(500));
    }
}
