//! The apps that come in through T3 Connect. The relay asks for a credential
//! for one app's key, the app trades it for a session bound to that key, and
//! every request it makes proves that it still has the key.
//!
//! They live in memory only: a session lasts an hour at most, and an app gets
//! another on its own, so none has to outlive rcode.
use super::{
    dpop::{self, Expected, Failure, MOST_SKEW_SECONDS},
    proofs::Marks,
};
use crate::remote::{
    auth::{Introduction, clean, hash, random_token},
    hub::Powers,
};
use serde::Serialize;
use std::collections::HashMap;

const CREDENTIAL_MS: i64 = 2 * 60 * 1000;
pub const SESSION_MS: i64 = 60 * 60 * 1000;
const TICKET_MS: i64 = 60 * 1000;
/// Far more than one person's apps make in an hour.
const MOST_SESSIONS: usize = 256;
/// What connections made through T3 Connect are called in the hub.
const PREFIX: &str = "t3-connect:";

/// Whether a connection in the hub came through T3 Connect.
pub fn is_session(device: &str) -> bool {
    device.starts_with(PREFIX)
}

/// The app a connection in the hub is for, and how much it may do.
fn connection_of(device: &str) -> Option<(u8, &str)> {
    let (level, thumbprint) = device.strip_prefix(PREFIX)?.split_once(':')?;
    Some((level.parse().ok()?, thumbprint))
}

/// More of them is a higher number, since terminals come with the rest.
fn level(powers: Powers) -> u8 {
    u8::from(powers.can_operate) + u8::from(powers.can_use_terminals)
}

struct Credential {
    thumbprint: String,
    expires_at: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Session {
    pub id: String,
    pub label: String,
    pub device_type: String,
    pub os: Option<String>,
    pub powers: Powers,
    pub expires_at: i64,
    token_hash: String,
    thumbprint: String,
}

impl Session {
    /// What its connections are called in the hub. An app renews its session
    /// and keeps its socket, so they are the app's and not the session's.
    pub fn connection(&self) -> String {
        format!("{PREFIX}{}:{}", level(self.powers), self.thumbprint)
    }
}

/// An app that has connected, for Settings.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct App {
    pub label: String,
    pub device_type: String,
    pub os: Option<String>,
    pub is_connected: bool,
}

#[derive(Debug, PartialEq)]
pub enum Refused {
    /// The credential, token or ticket is wrong, used or too old.
    Invalid,
    Proof(Failure),
    Failed(String),
}

/// A request, as its proof has to describe it.
pub struct Asked<'a> {
    pub proof: Option<&'a str>,
    pub method: &'a str,
    pub url: &'a str,
}

/// Every time is in milliseconds since 1970.
#[derive(Default)]
pub struct Sessions {
    credentials: HashMap<String, Credential>,
    sessions: Vec<Session>,
    tickets: HashMap<String, (String, i64)>,
    proofs: Marks,
}

impl Sessions {
    /// Makes a credential that only the app with this key can use, once.
    pub fn issue(&mut self, thumbprint: &str, now: i64) -> Result<(String, i64), String> {
        self.credentials
            .retain(|_, credential| credential.expires_at > now);
        let credential = random_token(32)?;
        let expires_at = now + CREDENTIAL_MS;
        self.credentials.insert(
            hash(&credential),
            Credential {
                thumbprint: thumbprint.to_owned(),
                expires_at,
            },
        );
        Ok((credential, expires_at))
    }

    /// Trades a credential for a session. One that comes with another key's
    /// proof isn't used up, so whoever saw it can't spoil it.
    pub fn exchange(
        &mut self,
        credential: &str,
        asked: &Asked,
        app: Introduction,
        now: i64,
    ) -> Result<(String, Session), Refused> {
        let key = hash(credential);
        let thumbprint = self
            .credentials
            .get(&key)
            .filter(|credential| credential.expires_at > now)
            .map(|credential| credential.thumbprint.clone())
            .ok_or(Refused::Invalid)?;
        self.check(asked, &thumbprint, None, now)?;
        self.credentials.remove(&key);
        let token = random_token(32).map_err(Refused::Failed)?;
        let session = Session {
            id: format!("{PREFIX}{}", random_token(12).map_err(Refused::Failed)?),
            label: app
                .label
                .and_then(|label| clean(&label))
                .unwrap_or_else(|| "T3 Code".into()),
            device_type: app
                .device_type
                .and_then(|kind| clean(&kind))
                .unwrap_or_else(|| "unknown".into()),
            os: app.os.and_then(|os| clean(&os)),
            powers: Powers {
                can_operate: app.can_operate,
                can_use_terminals: app.can_operate && app.can_use_terminals,
            },
            expires_at: now + SESSION_MS,
            token_hash: hash(&token),
            thumbprint,
        };
        self.forget_ended(now);
        if self.sessions.len() >= MOST_SESSIONS {
            self.sessions.remove(0);
        }
        self.sessions.push(session.clone());
        Ok((token, session))
    }

    /// Finds a token's session, for an app that proves it has the key.
    pub fn find(&mut self, token: &str, asked: &Asked, now: i64) -> Result<Session, Refused> {
        let given = hash(token);
        let session = self
            .sessions
            .iter()
            .find(|session| session.token_hash == given && session.expires_at > now)
            .cloned()
            .ok_or(Refused::Invalid)?;
        self.check(asked, &session.thumbprint, Some(token), now)?;
        Ok(session)
    }

    pub fn create_ticket(&mut self, session: &str, now: i64) -> Result<(String, i64), String> {
        self.tickets.retain(|_, (_, expires_at)| *expires_at > now);
        let ticket = random_token(32)?;
        let expires_at = now + TICKET_MS;
        self.tickets
            .insert(hash(&ticket), (session.to_owned(), expires_at));
        Ok((ticket, expires_at))
    }

    /// Uses up a ticket. The proof that comes with it is for the ticket, since
    /// a socket's address can't carry the token.
    pub fn take_ticket(
        &mut self,
        ticket: &str,
        asked: &Asked,
        now: i64,
    ) -> Result<Session, Refused> {
        let key = hash(ticket);
        let (id, _) = self
            .tickets
            .get(&key)
            .filter(|(_, expires_at)| *expires_at > now)
            .ok_or(Refused::Invalid)?;
        let session = self
            .sessions
            .iter()
            .find(|session| session.id == *id && session.expires_at > now)
            .cloned()
            .ok_or(Refused::Invalid)?;
        self.check(asked, &session.thumbprint, Some(ticket), now)?;
        self.tickets.remove(&key);
        Ok(session)
    }

    /// Checks a proof and uses it up. Only proofs of a known key are kept, so
    /// strangers can't fill the memory with theirs.
    fn check(
        &mut self,
        asked: &Asked,
        thumbprint: &str,
        token: Option<&str>,
        now: i64,
    ) -> Result<(), Refused> {
        let proof = dpop::verify(
            asked.proof,
            &Expected {
                method: asked.method,
                url: asked.url,
                thumbprint: Some(thumbprint),
                access_token: token,
                now_seconds: now.div_euclid(1000),
            },
        )
        .map_err(Refused::Proof)?;
        // One from the future stays valid for twice the skew.
        let keep = (2 * MOST_SKEW_SECONDS + 1) * 1000;
        if self.proofs.take_for(&proof.replay_key(), keep, now) {
            Ok(())
        } else {
            Err(Refused::Proof(Failure::Replay))
        }
    }

    /// Whether a connection may go on: its app has a session that hasn't ended
    /// and may do as much.
    pub fn allows(&self, connection: &str, now: i64) -> bool {
        connection_of(connection).is_some_and(|(needed, thumbprint)| {
            self.sessions.iter().any(|session| {
                session.expires_at > now
                    && session.thumbprint == thumbprint
                    && level(session.powers) >= needed
            })
        })
    }

    /// Forgets the sessions that ended, and says whether there were any.
    pub fn forget_ended(&mut self, now: i64) -> bool {
        let before = self.sessions.len();
        self.sessions.retain(|session| session.expires_at > now);
        self.sessions.len() < before
    }

    /// Ends every session at once.
    pub fn clear(&mut self) {
        self.credentials.clear();
        self.sessions.clear();
        self.tickets.clear();
    }

    /// One entry per app, whatever number of sessions it has had, the latest
    /// first.
    pub fn apps(&self, connected: &[String], now: i64) -> Vec<App> {
        let mut keys: Vec<&str> = Vec::new();
        let mut apps = Vec::new();
        let connected: Vec<&str> = connected
            .iter()
            .filter_map(|device| connection_of(device))
            .map(|(_, thumbprint)| thumbprint)
            .collect();
        for session in self.sessions.iter().rev() {
            let is_connected = connected.contains(&session.thumbprint.as_str());
            if !keys.contains(&session.thumbprint.as_str())
                && (is_connected || session.expires_at > now)
            {
                keys.push(&session.thumbprint);
                apps.push(App {
                    label: session.label.clone(),
                    device_type: session.device_type.clone(),
                    os: session.os.clone(),
                    is_connected,
                });
            }
        }
        apps
    }
}

#[cfg(test)]
mod tests {
    use super::super::dpop::tests::FakeApp;
    use super::*;

    const URL: &str = "https://one.example/oauth/token";
    const NOW: i64 = 1_800_000_000_000;

    fn phone() -> Introduction {
        Introduction {
            label: Some("Phone".into()),
            can_operate: true,
            can_use_terminals: true,
            is_computer: true,
            ..Introduction::default()
        }
    }

    fn asked<'a>(proof: &'a str) -> Asked<'a> {
        Asked {
            proof: Some(proof),
            method: "POST",
            url: URL,
        }
    }

    fn open(sessions: &mut Sessions, app: &FakeApp, now: i64) -> (String, Session) {
        let (credential, _) = sessions.issue(&app.thumbprint(), now).unwrap();
        let proof = app.proof("POST", URL, None, now / 1000);
        sessions
            .exchange(&credential, &asked(&proof), phone(), now)
            .unwrap()
    }

    #[test]
    fn a_credential_is_one_apps_and_works_once() {
        let (app, thief) = (FakeApp::new(1), FakeApp::new(2));
        let mut sessions = Sessions::default();
        let (credential, _) = sessions.issue(&app.thumbprint(), NOW).unwrap();
        let mut exchange = |key: &FakeApp, now: i64| {
            let proof = key.proof("POST", URL, None, now / 1000);
            sessions.exchange(&credential, &asked(&proof), phone(), now)
        };
        let stolen = exchange(&thief, NOW);
        assert_eq!(stolen, Err(Refused::Proof(Failure::KeyMismatch)));
        assert!(exchange(&app, NOW).is_ok());
        assert_eq!(exchange(&app, NOW), Err(Refused::Invalid));

        let (late, expires_at) = sessions.issue(&app.thumbprint(), NOW).unwrap();
        let proof = app.proof("POST", URL, None, expires_at / 1000);
        assert_eq!(
            sessions.exchange(&late, &asked(&proof), phone(), expires_at),
            Err(Refused::Invalid)
        );
    }

    #[test]
    fn a_token_needs_its_key_and_a_new_proof_each_time() {
        let (app, thief) = (FakeApp::new(1), FakeApp::new(2));
        let mut sessions = Sessions::default();
        let (token, session) = open(&mut sessions, &app, NOW);
        assert!(is_session(&session.id));
        let proof = app.proof("POST", URL, Some(&token), NOW / 1000);
        assert_eq!(sessions.find(&token, &asked(&proof), NOW).unwrap(), session);
        assert_eq!(
            sessions.find(&token, &asked(&proof), NOW),
            Err(Refused::Proof(Failure::Replay))
        );
        let stolen = thief.proof("POST", URL, Some(&token), NOW / 1000);
        assert_eq!(
            sessions.find(&token, &asked(&stolen), NOW),
            Err(Refused::Proof(Failure::KeyMismatch))
        );
        let none = Asked {
            proof: None,
            ..asked("")
        };
        assert_eq!(
            sessions.find(&token, &none, NOW),
            Err(Refused::Proof(Failure::InvalidProof))
        );
    }

    #[test]
    fn a_session_ends_after_an_hour_however_much_its_used() {
        let app = FakeApp::new(1);
        let mut sessions = Sessions::default();
        let (token, _) = open(&mut sessions, &app, NOW);
        let mut visit = |at: i64| {
            let proof = app.proof("POST", URL, Some(&token), at / 1000);
            sessions.find(&token, &asked(&proof), at)
        };
        assert!(visit(NOW + SESSION_MS - 1000).is_ok());
        assert_eq!(visit(NOW + SESSION_MS), Err(Refused::Invalid));
    }

    #[test]
    fn a_connection_goes_on_only_while_its_app_has_a_session() {
        let (app, other) = (FakeApp::new(1), FakeApp::new(2));
        let mut sessions = Sessions::default();
        let (_, first) = open(&mut sessions, &app, NOW);
        let connection = first.connection();
        assert!(is_session(&connection));
        let ends = NOW + SESSION_MS;
        assert!(sessions.allows(&connection, ends - 1));
        open(&mut sessions, &other, ends - 1000);
        assert!(!sessions.allows(&connection, ends));

        // One that may do less doesn't stand in for it.
        let (credential, _) = sessions.issue(&app.thumbprint(), ends - 1000).unwrap();
        let proof = app.proof("POST", URL, None, (ends - 1000) / 1000);
        let reads = Introduction {
            can_operate: false,
            ..phone()
        };
        let (_, reader) = sessions
            .exchange(&credential, &asked(&proof), reads, ends - 1000)
            .unwrap();
        assert!(!sessions.allows(&connection, ends));
        assert!(sessions.allows(&reader.connection(), ends));

        open(&mut sessions, &app, ends - 1000);
        assert!(sessions.allows(&connection, ends));
        assert!(sessions.forget_ended(ends));
        assert!(!sessions.forget_ended(ends));
        assert!(sessions.allows(&connection, ends));
        assert!(!sessions.allows("t3-connect:", ends));
    }

    #[test]
    fn a_ticket_opens_one_socket_for_the_same_key() {
        let (app, thief) = (FakeApp::new(1), FakeApp::new(2));
        let mut sessions = Sessions::default();
        let (_, session) = open(&mut sessions, &app, NOW);
        let (ticket, _) = sessions.create_ticket(&session.id, NOW).unwrap();
        let mut take = |key: &FakeApp| {
            let proof = key.proof("POST", URL, Some(&ticket), NOW / 1000);
            sessions.take_ticket(&ticket, &asked(&proof), NOW)
        };
        assert_eq!(take(&thief), Err(Refused::Proof(Failure::KeyMismatch)));
        assert_eq!(take(&app).unwrap(), session);
        assert_eq!(take(&app), Err(Refused::Invalid));
        // Turning T3 Connect off ends what is left.
        let (ticket, _) = sessions.create_ticket(&session.id, NOW).unwrap();
        sessions.clear();
        let proof = app.proof("POST", URL, Some(&ticket), NOW / 1000);
        assert_eq!(
            sessions.take_ticket(&ticket, &asked(&proof), NOW),
            Err(Refused::Invalid)
        );
    }

    #[test]
    fn lists_an_app_once() {
        let mut sessions = Sessions::default();
        let (_, first) = open(&mut sessions, &FakeApp::new(1), NOW);
        open(&mut sessions, &FakeApp::new(1), NOW + 1000);
        open(&mut sessions, &FakeApp::new(2), NOW + 2000);
        // Its socket is from before it renewed its session.
        let apps = sessions.apps(&[first.connection()], NOW + 3000);
        let connected: Vec<bool> = apps.iter().map(|app| app.is_connected).collect();
        assert_eq!(connected, [false, true]);
    }
}
