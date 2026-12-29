//! Who outside agents are, and what the person let them do (FR-OR-9): OAuth
//! 2.1 for MCP, after T3 Code's `McpOAuth.ts` (MIT), with refresh tokens that
//! rotate.
//!
//! Registering needs no sign-in, so a client's id is its name and redirect
//! addresses, signed with a key of this computer, and nothing is kept for it.
//! A sign-in starts as a request that only the person can approve, in rcode or
//! with a one-time code from Settings. Its access tokens last an hour and live
//! in memory, and only a hash of its refresh token is on disk.
use crate::private_file;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

const DAY_MS: i64 = 24 * 60 * 60 * 1000;
/// How long a sign-in lasts from its approval. It never grows.
pub const SIGN_IN_MS: i64 = 30 * DAY_MS;
pub const ACCESS_MS: i64 = 60 * 60 * 1000;
const CODE_MS: i64 = 60 * 1000;
/// How long the person has to approve a sign-in.
pub const REQUEST_MS: i64 = 10 * 60 * 1000;
pub const APPROVAL_CODE_MS: i64 = 10 * 60 * 1000;
/// Sign-ins that wait at once, from this computer and from the internet apart.
const MOST_REQUESTS: usize = 20;
/// Those of one address on the internet. One more takes its oldest's place.
const MOST_OF_ONE: usize = 3;
/// Sign-ins one address on the internet can start in a minute.
const MOST_STARTED: usize = 10;
const START_WINDOW_MS: i64 = 60 * 1000;
const MOST_REDIRECTS: usize = 10;
const LONGEST_REDIRECT: usize = 512;
const LONGEST_NAME: usize = 80;
const LONGEST_STATE: usize = 1024;
/// Refresh tokens kept after use, to catch one used twice.
const MOST_SPENT: usize = 20;
/// Wrong approval codes that end the sign-in they were typed in.
const MOST_FAILURES: usize = 10;
const SEEN_EVERY_MS: i64 = 60 * 1000;
const ALPHABET: &[u8] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const APPROVAL_CODE_LENGTH: usize = 10;
const CHECK_LENGTH: usize = 4;
pub const DEFAULT_PORT: u16 = 3787;
pub const READ_SCOPE: &str = "rcode:read";
pub const OPERATE_SCOPE: &str = "rcode:operate";

/// What an outside agent may do: only read, or also start, message and stop
/// chats with at most this access.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Level {
    Read,
    Ask,
    Edits,
    Full,
}

impl Level {
    pub fn can_operate(self) -> bool {
        self != Self::Read
    }

    fn scope(self) -> &'static str {
        if self.can_operate() {
            "rcode:read rcode:operate"
        } else {
            READ_SCOPE
        }
    }
}

/// An agent the person let in.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Grant {
    pub id: String,
    pub name: String,
    /// Where its sign-in went back to, for people to tell apps apart.
    pub redirect_host: String,
    /// The address its tokens are for, and work at.
    resource: String,
    client_hash: String,
    pub level: Level,
    pub created_at: i64,
    pub expires_at: i64,
    pub last_used_at: i64,
    refresh_hash: String,
    #[serde(default)]
    spent: Vec<String>,
}

/// What is kept in `outside-agents.json`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub is_enabled: bool,
    /// Stays the same, since agents remember the address.
    pub port: u16,
    /// Signs client ids, so registering keeps nothing.
    key: String,
    pub grants: Vec<Grant>,
}

impl Saved {
    fn new() -> Result<Self, String> {
        Ok(Self {
            is_enabled: false,
            port: DEFAULT_PORT,
            key: random(32)?,
            grants: Vec::new(),
        })
    }

    pub fn read(path: &Path) -> Result<Self, String> {
        private_file::read(path)?.map_or_else(Self::new, Ok)
    }
}

/// A client, as its id says.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Client {
    #[serde(rename = "n")]
    pub name: String,
    #[serde(rename = "r")]
    pub redirect_uris: Vec<String>,
}

/// A sign-in that waits for the person.
#[derive(Clone, Debug)]
pub struct Request {
    pub id: String,
    pub client_id: String,
    pub name: String,
    pub redirect_uri: String,
    challenge: String,
    state: Option<String>,
    pub resource: String,
    pub issuer: String,
    /// The most it asked for.
    pub asks: Level,
    pub created_at: i64,
    /// Proves that a form was sent from its own page.
    pub form_token: String,
    /// Shown on the sign-in page and in rcode, so the person approves the one
    /// they started and not another app that took its name.
    pub check: String,
    pub decision: Option<Decision>,
    /// Who on the internet started it, or none when it was on this computer.
    from: Option<String>,
    failures: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Decision {
    /// Where the browser goes on, with the code in it.
    Approved(String),
    Denied(String),
}

impl Request {
    pub fn redirect_host(&self) -> String {
        url_host(&self.redirect_uri)
    }
}

struct Code {
    client_id: String,
    name: String,
    redirect_uri: String,
    challenge: String,
    resource: String,
    level: Level,
    expires_at: i64,
}

struct AccessToken {
    grant: String,
    resource: String,
    expires_at: i64,
}

struct ApprovalCode {
    hash: String,
    level: Level,
    expires_at: i64,
}

/// What `/oauth/authorize` was given.
#[derive(Debug, Default, Deserialize)]
pub struct Authorize {
    pub response_type: Option<String>,
    pub client_id: Option<String>,
    pub redirect_uri: Option<String>,
    pub code_challenge: Option<String>,
    pub code_challenge_method: Option<String>,
    pub state: Option<String>,
    pub scope: Option<String>,
    pub resource: Option<String>,
}

/// What `/oauth/token` was given.
#[derive(Debug, Default, Deserialize)]
pub struct TokenAsk {
    pub grant_type: Option<String>,
    pub code: Option<String>,
    pub redirect_uri: Option<String>,
    pub client_id: Option<String>,
    pub code_verifier: Option<String>,
    pub refresh_token: Option<String>,
    pub resource: Option<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Tokens {
    pub access_token: String,
    pub token_type: &'static str,
    pub expires_in: i64,
    pub refresh_token: String,
    pub scope: &'static str,
}

/// OAuth's own error codes.
#[derive(Debug, PartialEq)]
pub enum TokenError {
    InvalidRequest(&'static str),
    InvalidClient,
    InvalidGrant,
    UnsupportedGrantType,
    InvalidTarget,
}

/// Who calls `/mcp`.
#[derive(Clone, Debug, PartialEq)]
pub struct Caller {
    pub id: String,
    pub name: String,
    pub level: Level,
}

/// Every agent and request, in memory, and what is saved of them.
pub struct Outside {
    pub saved: Saved,
    path: PathBuf,
    requests: Vec<Request>,
    codes: HashMap<String, Code>,
    access: HashMap<String, AccessToken>,
    approval_codes: Vec<ApprovalCode>,
    /// Who started a sign-in from the internet in the last minute, and when.
    started: Vec<(String, i64)>,
}

impl Outside {
    pub fn new(saved: Saved, path: PathBuf) -> Self {
        Self {
            saved,
            path,
            requests: Vec::new(),
            codes: HashMap::new(),
            access: HashMap::new(),
            approval_codes: Vec::new(),
            started: Vec::new(),
        }
    }

    pub fn save(&self) -> Result<(), String> {
        private_file::write(&self.path, &self.saved)
    }

    /// Makes the id of a client that registers. Only its addresses are
    /// checked, since anyone may register.
    pub fn register(&self, name: Option<&str>, redirect_uris: &[String]) -> Result<String, String> {
        if redirect_uris.is_empty() || redirect_uris.len() > MOST_REDIRECTS {
            return Err(format!("Register between 1 and {MOST_REDIRECTS} redirect URIs."));
        }
        if !redirect_uris.iter().all(|uri| parse_redirect(uri).is_some()) {
            return Err("Redirect URIs must be https, or http on localhost, 127.0.0.1 or [::1].".into());
        }
        let client = Client {
            name: clean_name(name.unwrap_or_default()),
            redirect_uris: redirect_uris.to_vec(),
        };
        let body = URL_SAFE_NO_PAD.encode(serde_json::to_vec(&client).map_err(|error| error.to_string())?);
        let signature = self.sign("client", &body);
        Ok(format!("{body}.{signature}"))
    }

    /// The client an id names, when this computer made it.
    pub fn client(&self, client_id: &str) -> Option<Client> {
        let (body, signature) = client_id.split_once('.')?;
        if !same(&self.sign("client", body), signature) {
            return None;
        }
        serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).ok()?).ok()
    }

    /// Checks a sign-in and keeps it for the person to approve. `from` is who
    /// asks when it comes from the internet. Why it can't start is only for
    /// the page: anyone can register any address, so the browser goes to one
    /// only once the person answered (RFC 9700 §4.11).
    pub fn authorize(
        &mut self,
        issuer: &str,
        resource: &str,
        asked: &Authorize,
        from: Option<&str>,
        now: i64,
    ) -> Result<Request, &'static str> {
        let client_id = asked.client_id.as_deref().unwrap_or_default();
        let client = self
            .client(client_id)
            .ok_or("rcode doesn’t know this app. Start the sign-in again from it.")?;
        let redirect_uri = asked
            .redirect_uri
            .clone()
            .filter(|presented| {
                client
                    .redirect_uris
                    .iter()
                    .any(|registered| redirect_matches(registered, presented))
            })
            .ok_or("This sign-in would send you to an address the app didn’t register.")?;
        let state = asked.state.clone().filter(|state| state.len() <= LONGEST_STATE);
        if asked.response_type.as_deref() != Some("code") {
            return Err("The app asked for a kind of sign-in rcode doesn’t have. Only response_type=code works.");
        }
        let challenge = asked
            .code_challenge
            .clone()
            .filter(|challenge| {
                asked.code_challenge_method.as_deref() == Some("S256") && is_challenge(challenge)
            })
            .ok_or("The app has to use PKCE with code_challenge_method=S256.")?;
        if !same_resource(resource, asked.resource.as_deref()) {
            return Err("The app asked to use another server, not this rcode.");
        }
        let asks = match asked.scope.as_deref() {
            None => Level::Full,
            Some(scope) => {
                let scopes: Vec<&str> = scope.split_whitespace().collect();
                if scopes.iter().any(|one| *one != READ_SCOPE && *one != OPERATE_SCOPE) {
                    return Err("The app asked for something rcode doesn’t offer. It can ask for rcode:read and rcode:operate.");
                }
                if scopes.contains(&OPERATE_SCOPE) { Level::Full } else { Level::Read }
            }
        };
        self.forget_old(now);
        self.make_room(from, now)?;
        let request = Request {
            id: random(24).map_err(|_| "rcode couldn’t start the sign-in.")?,
            client_id: client_id.to_owned(),
            name: client.name,
            redirect_uri,
            challenge,
            state,
            resource: resource.to_owned(),
            issuer: issuer.to_owned(),
            asks,
            created_at: now,
            form_token: random(24).map_err(|_| "rcode couldn’t start the sign-in.")?,
            check: random_letters(CHECK_LENGTH).map_err(|_| "rcode couldn’t start the sign-in.")?,
            decision: None,
            from: from.map(str::to_owned),
            failures: 0,
        };
        self.requests.push(request.clone());
        Ok(request)
    }

    /// Makes room for one more sign-in. Anyone on the internet can start one,
    /// so nobody can take the place of someone else's.
    fn make_room(&mut self, from: Option<&str>, now: i64) -> Result<(), &'static str> {
        let waits = |request: &Request| request.decision.is_none();
        let Some(from) = from else {
            self.drop_oldest(MOST_REQUESTS, |request| waits(request) && request.from.is_none());
            return Ok(());
        };
        if self.started.iter().filter(|(who, _)| who == from).count() >= MOST_STARTED {
            return Err("That was a lot of sign-ins at once. Wait a minute, then try again.");
        }
        self.drop_oldest(MOST_OF_ONE, |request| waits(request) && request.from.as_deref() == Some(from));
        if self.requests.iter().filter(|request| waits(request) && request.from.is_some()).count() >= MOST_REQUESTS {
            return Err("Too many sign-ins are waiting. Answer them in rcode’s Settings, or try again in ten minutes.");
        }
        self.started.push((from.to_owned(), now));
        Ok(())
    }

    /// Leaves fewer than `most` of the requests that match, the latest ones.
    fn drop_oldest(&mut self, most: usize, matches: impl Fn(&Request) -> bool) {
        while self.requests.iter().filter(|request| matches(request)).count() >= most {
            let Some(oldest) = self.requests.iter().position(&matches) else { return };
            self.requests.remove(oldest);
        }
    }

    fn forget_old(&mut self, now: i64) {
        self.requests
            .retain(|request| now - request.created_at < REQUEST_MS);
        self.codes.retain(|_, code| code.expires_at > now);
        self.access.retain(|_, token| token.expires_at > now);
        self.approval_codes.retain(|code| code.expires_at > now);
        self.started.retain(|(_, at)| now - at < START_WINDOW_MS);
    }

    /// The sign-ins that wait for the person.
    pub fn waiting(&mut self, now: i64) -> Vec<Request> {
        self.forget_old(now);
        self.requests
            .iter()
            .filter(|request| request.decision.is_none())
            .cloned()
            .collect()
    }

    pub fn request(&mut self, id: &str, now: i64) -> Option<Request> {
        self.forget_old(now);
        self.requests.iter().find(|request| request.id == id).cloned()
    }

    /// The person approves a sign-in, giving at most what it asked for.
    pub fn approve(&mut self, id: &str, level: Level, now: i64) -> Result<(), String> {
        self.forget_old(now);
        let request = self
            .requests
            .iter()
            .find(|request| request.id == id && request.decision.is_none())
            .cloned()
            .ok_or("That sign-in is over. Start it again from the app.")?;
        let level = level.min(request.asks);
        let code = random(32)?;
        self.codes.insert(
            hash(&code),
            Code {
                client_id: request.client_id.clone(),
                name: request.name.clone(),
                redirect_uri: request.redirect_uri.clone(),
                challenge: request.challenge.clone(),
                resource: request.resource.clone(),
                level,
                expires_at: now + CODE_MS,
            },
        );
        let back = with_params(
            &request.redirect_uri,
            &[
                ("code", Some(&code)),
                ("state", request.state.as_deref()),
                ("iss", Some(&request.issuer)),
            ],
        );
        self.decide(id, Decision::Approved(back));
        Ok(())
    }

    pub fn deny(&mut self, id: &str, now: i64) -> Result<(), String> {
        self.forget_old(now);
        let request = self
            .requests
            .iter()
            .find(|request| request.id == id && request.decision.is_none())
            .cloned()
            .ok_or("That sign-in is over.")?;
        let back = with_params(
            &request.redirect_uri,
            &[
                ("error", Some("access_denied")),
                ("state", request.state.as_deref()),
                ("iss", Some(&request.issuer)),
            ],
        );
        self.decide(id, Decision::Denied(back));
        Ok(())
    }

    /// Denies a sign-in on its own page, and says where the browser goes on.
    /// Whoever started it can do that, so its link never leads there again.
    pub fn deny_on_page(&mut self, id: &str, now: i64) -> Result<String, &'static str> {
        self.deny(id, now).map_err(|_| "That sign-in is over.")?;
        let index = self.requests.iter().position(|request| request.id == id);
        match index.and_then(|index| self.requests.remove(index).decision) {
            Some(Decision::Denied(back)) => Ok(back),
            _ => Err("That sign-in is over."),
        }
    }

    fn decide(&mut self, id: &str, decision: Decision) {
        if let Some(request) = self.requests.iter_mut().find(|request| request.id == id) {
            request.decision = Some(decision);
        }
    }

    /// A code the person types on the sign-in page, made in Settings.
    pub fn create_approval_code(&mut self, level: Level, now: i64) -> Result<(String, i64), String> {
        self.forget_old(now);
        let text = random_letters(APPROVAL_CODE_LENGTH)?;
        let code = format!("{}-{}", &text[..5], &text[5..]);
        let expires_at = now + APPROVAL_CODE_MS;
        // Only the latest works, so an old one left on screen does nothing.
        self.approval_codes = vec![ApprovalCode {
            hash: hash(&normalize_code(&code)),
            level,
            expires_at,
        }];
        Ok((code, expires_at))
    }

    /// Approves a sign-in with a code from Settings. The code works once. Wrong
    /// ones only count for the sign-in they were typed in, so nobody can lock
    /// the person out of theirs.
    pub fn approve_with_code(&mut self, id: &str, code: &str, now: i64) -> Result<(), &'static str> {
        self.forget_old(now);
        let Some(at) = self.requests.iter().position(|one| one.id == id && one.decision.is_none()) else {
            return Err("That sign-in is over. Start it again from the app.");
        };
        let wanted = hash(&normalize_code(code));
        let Some(found) = self.approval_codes.iter().position(|one| same(&one.hash, &wanted)) else {
            self.requests[at].failures += 1;
            if self.requests[at].failures >= MOST_FAILURES {
                self.requests.remove(at);
                return Err("Too many wrong codes. Start the sign-in again from the app.");
            }
            return Err("That code is wrong or has expired. Make a new one in rcode’s Settings.");
        };
        let level = self.approval_codes.remove(found).level;
        self.approve(id, level, now)
            .map_err(|_| "That sign-in is over. Start it again from the app.")
    }

    /// Trades a code or a refresh token for tokens.
    pub fn token(&mut self, resource: &str, asked: &TokenAsk, now: i64) -> Result<Tokens, TokenError> {
        self.forget_old(now);
        if asked.resource.as_deref().is_some_and(|presented| !same_resource(resource, Some(presented))) {
            return Err(TokenError::InvalidTarget);
        }
        match asked.grant_type.as_deref() {
            Some("authorization_code") => self.exchange(resource, asked, now),
            Some("refresh_token") => self.refresh(resource, asked, now),
            _ => Err(TokenError::UnsupportedGrantType),
        }
    }

    fn exchange(&mut self, resource: &str, asked: &TokenAsk, now: i64) -> Result<Tokens, TokenError> {
        let (Some(code), Some(redirect_uri), Some(client_id), Some(verifier)) = (
            asked.code.as_deref(),
            asked.redirect_uri.as_deref(),
            asked.client_id.as_deref(),
            asked.code_verifier.as_deref(),
        ) else {
            return Err(TokenError::InvalidRequest(
                "code, redirect_uri, client_id and code_verifier are required.",
            ));
        };
        if self.client(client_id).is_none() {
            return Err(TokenError::InvalidClient);
        }
        // A code is spent even when a later check fails.
        let found = self.codes.remove(&hash(code)).ok_or(TokenError::InvalidGrant)?;
        if found.expires_at <= now
            || found.client_id != client_id
            || found.redirect_uri != redirect_uri
            || found.resource != resource
            || !verifies(verifier, &found.challenge)
        {
            return Err(TokenError::InvalidGrant);
        }
        let refresh = random(32).map_err(|_| TokenError::InvalidGrant)?;
        let grant = Grant {
            id: random(12).map_err(|_| TokenError::InvalidGrant)?,
            name: found.name,
            redirect_host: url_host(&found.redirect_uri),
            resource: found.resource,
            client_hash: hash(client_id),
            level: found.level,
            created_at: now,
            expires_at: now + SIGN_IN_MS,
            last_used_at: now,
            refresh_hash: hash(&refresh),
            spent: Vec::new(),
        };
        let tokens = self.issue(&grant, refresh, now)?;
        self.saved.grants.push(grant);
        Ok(tokens)
    }

    /// A refresh token works once. One used again means someone else has it,
    /// so the whole sign-in ends.
    fn refresh(&mut self, resource: &str, asked: &TokenAsk, now: i64) -> Result<Tokens, TokenError> {
        let (Some(refresh), Some(client_id)) =
            (asked.refresh_token.as_deref(), asked.client_id.as_deref())
        else {
            return Err(TokenError::InvalidRequest("refresh_token and client_id are required."));
        };
        let presented = hash(refresh);
        if let Some(stolen) = self
            .saved
            .grants
            .iter()
            .find(|grant| grant.spent.iter().any(|spent| same(spent, &presented)))
            .map(|grant| grant.id.clone())
        {
            self.revoke(&stolen);
            return Err(TokenError::InvalidGrant);
        }
        let index = self
            .saved
            .grants
            .iter()
            .position(|grant| same(&grant.refresh_hash, &presented))
            .ok_or(TokenError::InvalidGrant)?;
        let grant = &self.saved.grants[index];
        if grant.expires_at <= now || grant.client_hash != hash(client_id) || grant.resource != resource {
            return Err(TokenError::InvalidGrant);
        }
        let next = random(32).map_err(|_| TokenError::InvalidGrant)?;
        let grant = &mut self.saved.grants[index];
        let old = std::mem::replace(&mut grant.refresh_hash, hash(&next));
        grant.spent.push(old);
        if grant.spent.len() > MOST_SPENT {
            grant.spent.remove(0);
        }
        grant.last_used_at = now;
        let grant = grant.clone();
        self.issue(&grant, next, now)
    }

    fn issue(&mut self, grant: &Grant, refresh: String, now: i64) -> Result<Tokens, TokenError> {
        let access = random(32).map_err(|_| TokenError::InvalidGrant)?;
        let expires_at = (now + ACCESS_MS).min(grant.expires_at);
        self.access.insert(
            hash(&access),
            AccessToken {
                grant: grant.id.clone(),
                resource: grant.resource.clone(),
                expires_at,
            },
        );
        Ok(Tokens {
            access_token: access,
            token_type: "Bearer",
            expires_in: (expires_at - now) / 1000,
            refresh_token: refresh,
            scope: grant.level.scope(),
        })
    }

    /// Who an access token belongs to, at this address. The second value says
    /// whether when it was last used should be saved.
    pub fn caller(&mut self, token: &str, resource: &str, now: i64) -> Option<(Caller, bool)> {
        let found = self.access.get(&hash(token))?;
        if found.expires_at <= now || found.resource != resource {
            return None;
        }
        let id = found.grant.clone();
        let grant = self
            .saved
            .grants
            .iter_mut()
            .find(|grant| grant.id == id && grant.expires_at > now)?;
        let is_news = now - grant.last_used_at >= SEEN_EVERY_MS;
        if is_news {
            grant.last_used_at = now;
        }
        Some((
            Caller {
                id: grant.id.clone(),
                name: grant.name.clone(),
                level: grant.level,
            },
            is_news,
        ))
    }

    /// Ends a sign-in and every token of it.
    pub fn revoke(&mut self, id: &str) {
        self.saved.grants.retain(|grant| grant.id != id);
        self.access.retain(|_, token| token.grant != id);
    }

    /// RFC 7009: a refresh token ends its sign-in, an access token only
    /// itself. Unknown ones change nothing.
    pub fn revoke_token(&mut self, token: &str) {
        let presented = hash(token);
        if self.access.remove(&presented).is_some() {
            return;
        }
        if let Some(id) = self
            .saved
            .grants
            .iter()
            .find(|grant| same(&grant.refresh_hash, &presented))
            .map(|grant| grant.id.clone())
        {
            self.revoke(&id);
        }
    }

    /// Sign-ins that ran out are dropped. Says whether any was.
    pub fn drop_expired(&mut self, now: i64) -> bool {
        let before = self.saved.grants.len();
        self.saved.grants.retain(|grant| grant.expires_at > now);
        before != self.saved.grants.len()
    }

    /// Drops what only lives while the switch is on.
    pub fn pause(&mut self) {
        self.requests.clear();
        self.codes.clear();
        self.approval_codes.clear();
    }

    fn sign(&self, purpose: &str, body: &str) -> String {
        URL_SAFE_NO_PAD.encode(hmac(self.saved.key.as_bytes(), format!("{purpose}.{body}").as_bytes()))
    }

    /// The token that proves a consent form came from its own page.
    pub fn form_token(&self, id: &str) -> Option<String> {
        self.requests
            .iter()
            .find(|request| request.id == id)
            .map(|request| request.form_token.clone())
    }
}

/// HMAC-SHA256 (RFC 2104).
fn hmac(key: &[u8], message: &[u8]) -> [u8; 32] {
    const BLOCK: usize = 64;
    let mut block = [0_u8; BLOCK];
    if key.len() > BLOCK {
        block[..32].copy_from_slice(&Sha256::digest(key));
    } else {
        block[..key.len()].copy_from_slice(key);
    }
    let pad = |byte: u8| block.map(|one| one ^ byte);
    let inner = Sha256::new()
        .chain_update(pad(0x36))
        .chain_update(message)
        .finalize();
    Sha256::new()
        .chain_update(pad(0x5c))
        .chain_update(inner)
        .finalize()
        .into()
}

/// Compares in constant time, so how long it takes says nothing.
pub fn same(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    a.len() == b.len() && a.iter().zip(b).fold(0_u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn hash(secret: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(secret.as_bytes()))
}

pub fn random(bytes: usize) -> Result<String, String> {
    let mut token = vec![0_u8; bytes];
    getrandom::fill(&mut token).map_err(|error| error.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(token))
}

/// Letters and digits that are hard to mix up, for people to read.
fn random_letters(length: usize) -> Result<String, String> {
    let mut bytes = vec![0_u8; length];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(bytes
        .iter()
        .map(|byte| char::from(ALPHABET[usize::from(*byte) % ALPHABET.len()]))
        .collect())
}

fn normalize_code(code: &str) -> String {
    code.chars()
        .filter(char::is_ascii_alphanumeric)
        .map(|ch| ch.to_ascii_uppercase())
        .collect()
}

fn clean_name(name: &str) -> String {
    let name: String = name
        .chars()
        .filter(|ch| !ch.is_control())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let name: String = name.chars().take(LONGEST_NAME).collect();
    if name.is_empty() { "An MCP app".into() } else { name }
}

fn is_challenge(challenge: &str) -> bool {
    challenge.len() == 43
        && challenge
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

fn verifies(verifier: &str, challenge: &str) -> bool {
    let is_verifier = (43..=128).contains(&verifier.len())
        && verifier
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-._~".contains(&byte));
    is_verifier && same(&URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())), challenge)
}

/// The parts of an address that matter here.
struct Address {
    scheme: String,
    host: String,
    port: Option<String>,
    rest: String,
}

/// Reads an https address, or an http one on this computer, without a
/// fragment or credentials.
fn parse_redirect(uri: &str) -> Option<Address> {
    if uri.len() > LONGEST_REDIRECT || uri.contains('#') || uri.chars().any(char::is_whitespace) {
        return None;
    }
    let (scheme, rest) = uri.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    let end = rest.find(['/', '?']).unwrap_or(rest.len());
    let (authority, rest) = rest.split_at(end);
    if authority.contains('@') || authority.is_empty() {
        return None;
    }
    let (host, port) = if let Some(ipv6) = authority.strip_prefix('[') {
        let (host, after) = ipv6.split_once(']')?;
        (format!("[{host}]"), after.strip_prefix(':').map(str::to_owned))
    } else {
        match authority.split_once(':') {
            Some((host, port)) => (host.to_owned(), Some(port.to_owned())),
            None => (authority.to_owned(), None),
        }
    };
    if port.as_ref().is_some_and(|port| port.is_empty() || !port.bytes().all(|byte| byte.is_ascii_digit())) {
        return None;
    }
    let host = host.to_ascii_lowercase();
    let is_loopback = matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]");
    let allowed = scheme == "https" || (scheme == "http" && is_loopback);
    allowed.then(|| Address {
        scheme,
        host,
        port,
        rest: if rest.is_empty() { "/".into() } else { rest.to_owned() },
    })
}

/// Loopback addresses may change port (RFC 8252 §7.3), https ones match
/// exactly.
pub fn redirect_matches(registered: &str, presented: &str) -> bool {
    let (Some(left), Some(right)) = (parse_redirect(registered), parse_redirect(presented)) else {
        return false;
    };
    if left.scheme == "https" || right.scheme == "https" {
        return registered == presented;
    }
    left.host == right.host && left.rest == right.rest
}

fn url_host(uri: &str) -> String {
    parse_redirect(uri).map_or_else(String::new, |address| match address.port {
        Some(port) => format!("{}:{port}", address.host),
        None => address.host,
    })
}

/// Whether a `resource` a client names is this one (RFC 8707).
fn same_resource(resource: &str, presented: Option<&str>) -> bool {
    presented.is_none_or(|presented| {
        !presented.contains(['#', '?']) && presented.trim_end_matches('/') == resource
    })
}

/// Adds parameters to an address that may have some.
pub fn with_params(uri: &str, params: &[(&str, Option<&str>)]) -> String {
    let mut out = uri.to_owned();
    let mut joiner = if uri.contains('?') { '&' } else { '?' };
    for (name, value) in params {
        if let Some(value) = value {
            out.push(joiner);
            out.push_str(name);
            out.push('=');
            out.push_str(&encode(value));
            joiner = '&';
        }
    }
    out
}

/// Percent-encodes everything but unreserved characters.
pub fn encode(text: &str) -> String {
    text.bytes()
        .map(|byte| {
            if byte.is_ascii_alphanumeric() || b"-._~".contains(&byte) {
                char::from(byte).to_string()
            } else {
                format!("%{byte:02X}")
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ISSUER: &str = "http://127.0.0.1:4151";
    const RESOURCE: &str = "http://127.0.0.1:4151/mcp";
    const REDIRECT: &str = "http://localhost:53123/callback";
    const VERIFIER: &str = "a-long-enough-verifier-that-is-at-least-43-chars";

    fn outside() -> (Outside, tempfile::TempDir) {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("outside-agents.json");
        (Outside::new(Saved::read(&path).unwrap(), path), folder)
    }

    fn challenge() -> String {
        URL_SAFE_NO_PAD.encode(Sha256::digest(VERIFIER.as_bytes()))
    }

    fn ask(client_id: &str) -> Authorize {
        Authorize {
            response_type: Some("code".into()),
            client_id: Some(client_id.into()),
            redirect_uri: Some(REDIRECT.into()),
            code_challenge: Some(challenge()),
            code_challenge_method: Some("S256".into()),
            state: Some("xyz".into()),
            scope: None,
            resource: Some(RESOURCE.into()),
        }
    }

    fn code_of(redirect: &str) -> String {
        let query = redirect.split_once('?').unwrap().1;
        query
            .split('&')
            .find_map(|pair| pair.strip_prefix("code="))
            .unwrap()
            .to_owned()
    }

    /// Approves a sign-in in rcode and returns its code and client.
    fn approved(outside: &mut Outside, level: Level) -> (String, String) {
        let client = outside.register(Some("Claude Code"), &[REDIRECT.into()]).unwrap();
        let request = outside.authorize(ISSUER, RESOURCE, &ask(&client), None, 0).unwrap();
        outside.approve(&request.id, level, 0).unwrap();
        let Some(Decision::Approved(back)) = outside.request(&request.id, 0).unwrap().decision else {
            panic!("not approved");
        };
        assert!(back.contains("state=xyz") && back.contains("iss=http%3A%2F%2F127.0.0.1%3A4151"));
        (code_of(&back), client)
    }

    fn exchange(outside: &mut Outside, code: &str, client: &str, verifier: &str) -> Result<Tokens, TokenError> {
        let asked = TokenAsk {
            grant_type: Some("authorization_code".into()),
            code: Some(code.into()),
            redirect_uri: Some(REDIRECT.into()),
            client_id: Some(client.into()),
            code_verifier: Some(verifier.into()),
            ..TokenAsk::default()
        };
        outside.token(RESOURCE, &asked, 1)
    }

    fn refresh(outside: &mut Outside, token: &str, client: &str) -> Result<Tokens, TokenError> {
        let asked = TokenAsk {
            grant_type: Some("refresh_token".into()),
            refresh_token: Some(token.into()),
            client_id: Some(client.into()),
            ..TokenAsk::default()
        };
        outside.token(RESOURCE, &asked, 2)
    }

    #[test]
    fn hmac_matches_rfc_4231() {
        let key = [0x0b_u8; 20];
        let mac = hmac(&key, b"Hi There");
        let hex: String = mac.iter().map(|byte| format!("{byte:02x}")).collect();
        assert_eq!(hex, "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
    }

    #[test]
    fn a_whole_sign_in_gives_tokens_that_work() {
        let (mut outside, _folder) = outside();
        let (code, client) = approved(&mut outside, Level::Edits);
        let tokens = exchange(&mut outside, &code, &client, VERIFIER).unwrap();
        assert_eq!(tokens.scope, "rcode:read rcode:operate");
        let (caller, _) = outside.caller(&tokens.access_token, RESOURCE, 10).unwrap();
        assert_eq!((caller.name.as_str(), caller.level), ("Claude Code", Level::Edits));
        // Bound to its address.
        assert!(outside.caller(&tokens.access_token, "https://other.example/mcp", 10).is_none());
        assert!(outside.caller(&tokens.access_token, RESOURCE, ACCESS_MS + 10).is_none());
    }

    #[test]
    fn a_client_id_rcode_didnt_sign_is_refused() {
        let (mut outside, _folder) = outside();
        let client = outside.register(Some("App"), &[REDIRECT.into()]).unwrap();
        let (body, _) = client.split_once('.').unwrap();
        let forged = format!("{body}.{}", URL_SAFE_NO_PAD.encode([0_u8; 32]));
        assert!(outside.authorize(ISSUER, RESOURCE, &ask(&forged), None, 0).is_err());
    }

    #[test]
    fn a_redirect_the_app_didnt_register_never_redirects() {
        let (mut outside, _folder) = outside();
        let client = outside.register(Some("App"), &[REDIRECT.into()]).unwrap();
        for wrong in ["http://localhost:1/other", "https://evil.example/callback", "http://evil.example/callback"] {
            let mut asked = ask(&client);
            asked.redirect_uri = Some(wrong.into());
            assert!(outside.authorize(ISSUER, RESOURCE, &asked, None, 0).is_err());
        }
        // A loopback port may change.
        let mut asked = ask(&client);
        asked.redirect_uri = Some("http://localhost:9999/callback".into());
        assert!(outside.authorize(ISSUER, RESOURCE, &asked, None, 0).is_ok());
    }

    #[test]
    fn registering_needs_safe_redirects() {
        let (outside, _folder) = outside();
        for bad in ["http://evil.example/cb", "https://u:p@x.example/cb", "https://x.example/cb#f", "javascript:alert(1)"] {
            assert!(outside.register(None, &[bad.into()]).is_err(), "{bad}");
        }
        assert!(outside.register(None, &[]).is_err());
        assert!(outside.register(None, &["https://chatgpt.com/connector/oauth/abc".into()]).is_ok());
    }

    #[test]
    fn pkce_is_required_and_checked() {
        let (mut outside, _folder) = outside();
        let client = outside.register(Some("App"), &[REDIRECT.into()]).unwrap();
        let mut plain = ask(&client);
        plain.code_challenge_method = Some("plain".into());
        assert!(outside.authorize(ISSUER, RESOURCE, &plain, None, 0).is_err());
        let (code, client) = approved(&mut outside, Level::Read);
        let wrong = "another-verifier-that-is-also-long-enough-for-pkce";
        assert_eq!(exchange(&mut outside, &code, &client, wrong), Err(TokenError::InvalidGrant));
        // The code was spent by the failed try.
        assert_eq!(exchange(&mut outside, &code, &client, VERIFIER), Err(TokenError::InvalidGrant));
    }

    #[test]
    fn a_code_works_once() {
        let (mut outside, _folder) = outside();
        let (code, client) = approved(&mut outside, Level::Read);
        assert!(exchange(&mut outside, &code, &client, VERIFIER).is_ok());
        assert_eq!(exchange(&mut outside, &code, &client, VERIFIER), Err(TokenError::InvalidGrant));
    }

    #[test]
    fn refresh_tokens_rotate_and_reuse_ends_the_sign_in() {
        let (mut outside, _folder) = outside();
        let (code, client) = approved(&mut outside, Level::Ask);
        let first = exchange(&mut outside, &code, &client, VERIFIER).unwrap();
        let second = refresh(&mut outside, &first.refresh_token, &client).unwrap();
        assert_ne!(first.refresh_token, second.refresh_token);
        assert!(outside.caller(&second.access_token, RESOURCE, 3).is_some());
        // The old one again: someone else has it.
        assert_eq!(refresh(&mut outside, &first.refresh_token, &client), Err(TokenError::InvalidGrant));
        assert!(outside.saved.grants.is_empty());
        assert!(outside.caller(&second.access_token, RESOURCE, 3).is_none());
        assert_eq!(refresh(&mut outside, &second.refresh_token, &client), Err(TokenError::InvalidGrant));
    }

    #[test]
    fn a_sign_in_ends_after_thirty_days_or_when_revoked() {
        let (mut outside, _folder) = outside();
        let (code, client) = approved(&mut outside, Level::Read);
        let tokens = exchange(&mut outside, &code, &client, VERIFIER).unwrap();
        let late = TokenAsk {
            grant_type: Some("refresh_token".into()),
            refresh_token: Some(tokens.refresh_token.clone()),
            client_id: Some(client.clone()),
            ..TokenAsk::default()
        };
        assert_eq!(outside.token(RESOURCE, &late, SIGN_IN_MS + 2).err(), Some(TokenError::InvalidGrant));
        let id = outside.saved.grants[0].id.clone();
        outside.revoke(&id);
        assert!(outside.caller(&tokens.access_token, RESOURCE, 3).is_none());
        assert_eq!(refresh(&mut outside, &tokens.refresh_token, &client), Err(TokenError::InvalidGrant));
    }

    #[test]
    fn the_person_never_gives_more_than_was_asked() {
        let (mut outside, _folder) = outside();
        let client = outside.register(Some("App"), &[REDIRECT.into()]).unwrap();
        let mut asked = ask(&client);
        asked.scope = Some(READ_SCOPE.into());
        let request = outside.authorize(ISSUER, RESOURCE, &asked, None, 0).unwrap();
        assert_eq!(request.asks, Level::Read);
        outside.approve(&request.id, Level::Full, 0).unwrap();
        let Some(Decision::Approved(back)) = outside.request(&request.id, 0).unwrap().decision else {
            panic!("not approved");
        };
        let tokens = exchange(&mut outside, &code_of(&back), &client, VERIFIER).unwrap();
        assert_eq!(tokens.scope, READ_SCOPE);
    }

    #[test]
    fn an_approval_code_works_once_and_guessing_is_cut_off() {
        let (mut outside, _folder) = outside();
        let client = outside.register(Some("App"), &[REDIRECT.into()]).unwrap();
        let first = outside.authorize(ISSUER, RESOURCE, &ask(&client), None, 0).unwrap();
        let second = outside.authorize(ISSUER, RESOURCE, &ask(&client), None, 0).unwrap();
        let (code, _) = outside.create_approval_code(Level::Ask, 0).unwrap();
        assert!(outside.approve_with_code(&first.id, &code.to_lowercase(), 1).is_ok());
        assert!(outside.approve_with_code(&second.id, &code, 1).is_err());
        let third = outside.authorize(ISSUER, RESOURCE, &ask(&client), None, 0).unwrap();
        for _ in 0..MOST_FAILURES {
            assert!(outside.approve_with_code(&second.id, "WRONG-CODES", 2).is_err());
        }
        let (fresh, _) = outside.create_approval_code(Level::Ask, 3).unwrap();
        // It ended the sign-in they were typed in, and no other.
        assert!(outside.approve_with_code(&second.id, &fresh, 4).is_err());
        assert!(outside.approve_with_code(&third.id, &fresh, 4).is_ok());
    }

    #[test]
    fn nobody_can_push_out_or_hold_up_someone_elses_sign_in() {
        let (mut outside, _folder) = outside();
        let client = outside.register(Some("App"), &[REDIRECT.into()]).unwrap();
        let asked = ask(&client);
        let start = |outside: &mut Outside, from: Option<&str>, now: i64| {
            outside.authorize(ISSUER, RESOURCE, &asked, from, now).map(|request| request.id)
        };
        let here = start(&mut outside, None, 0).unwrap();
        let phone = start(&mut outside, Some("phone"), 0).unwrap();
        let made: Vec<_> = (0..50).filter_map(|_| start(&mut outside, Some("flood"), 1).ok()).collect();
        assert_eq!(made.len(), MOST_STARTED);
        let waiting: Vec<_> = outside.waiting(2).into_iter().map(|request| request.id).collect();
        assert_eq!(waiting.len(), 2 + MOST_OF_ONE);
        assert!(waiting.contains(&here) && waiting.contains(&phone));
        // From many addresses, the internet's places fill, and this computer's don't.
        for who in 0..50 {
            let _ = start(&mut outside, Some(&format!("flood-{who}")), 3);
        }
        assert!(start(&mut outside, Some("late"), 4).is_err());
        assert!(start(&mut outside, None, 4).is_ok());
        assert!(outside.request(&phone, 5).is_some());
        assert!(start(&mut outside, Some("flood"), START_WINDOW_MS + 5).is_ok());
    }

    #[test]
    fn an_unknown_scope_or_resource_is_refused() {
        let (mut outside, _folder) = outside();
        let client = outside.register(Some("App"), &[REDIRECT.into()]).unwrap();
        let mut asked = ask(&client);
        asked.scope = Some("admin".into());
        assert!(outside.authorize(ISSUER, RESOURCE, &asked, None, 0).is_err());
        let mut asked = ask(&client);
        asked.resource = Some("https://other.example/mcp".into());
        assert!(outside.authorize(ISSUER, RESOURCE, &asked, None, 0).is_err());
    }

    #[test]
    fn revoking_a_refresh_token_ends_its_sign_in() {
        let (mut outside, _folder) = outside();
        let (code, client) = approved(&mut outside, Level::Read);
        let tokens = exchange(&mut outside, &code, &client, VERIFIER).unwrap();
        outside.revoke_token(&tokens.refresh_token);
        assert!(outside.saved.grants.is_empty());
        assert!(outside.caller(&tokens.access_token, RESOURCE, 3).is_none());
    }

    #[test]
    fn only_hashes_are_saved() {
        let (mut outside, _folder) = outside();
        let (code, client) = approved(&mut outside, Level::Read);
        let tokens = exchange(&mut outside, &code, &client, VERIFIER).unwrap();
        outside.save().unwrap();
        let written = std::fs::read_to_string(&outside.path).unwrap();
        assert!(!written.contains(&tokens.refresh_token));
        assert!(!written.contains(&tokens.access_token));
        assert!(written.contains(&hash(&tokens.refresh_token)));
    }
}
