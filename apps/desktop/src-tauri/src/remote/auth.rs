//! Who may connect: one-time pairing codes, the devices that used one, and the
//! short-lived tickets their sockets open with.
//!
//! Only a hash of each device's token is kept, so what is on disk can't be used
//! to connect.
use crate::private_file;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, VecDeque},
    path::Path,
};

/// Left out what is easy to misread, like T3 Code's codes.
const ALPHABET: &[u8] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_LENGTH: usize = 12;
pub const CODE_MS: i64 = 5 * 60 * 1000;
const TICKET_MS: i64 = 60 * 1000;
/// A device that hasn't connected for this long has to pair again.
pub const IDLE_MS: i64 = 30 * 24 * 60 * 60 * 1000;
/// Wrong codes in a minute before every code is refused for the rest of it.
const MOST_FAILURES: usize = 20;
const FAILURE_WINDOW_MS: i64 = 60 * 1000;
/// Last seen is only for people to read, so it isn't written on every request.
const SEEN_EVERY_MS: i64 = 60 * 1000;
const DEFAULT_PORT: u16 = 3783;
const LONGEST_LABEL: usize = 80;

/// A device that paired.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub label: String,
    pub device_type: String,
    pub os: Option<String>,
    token_hash: String,
    /// Whether it may do more than read.
    pub can_operate: bool,
    /// Whether it's another computer with rcode, which may do everything here.
    #[serde(default)]
    pub is_computer: bool,
    /// Whether it's a browser with rcode's own page, which may do everything
    /// here too.
    #[serde(default)]
    pub is_browser: bool,
    /// Whether it may use terminals, which can do anything here. Devices that
    /// paired before rcode had this never asked for it, so they pair again.
    #[serde(default)]
    pub can_use_terminals: bool,
    pub created_at: i64,
    pub last_seen_at: i64,
}

impl Device {
    pub fn expires_at(&self) -> i64 {
        self.last_seen_at + IDLE_MS
    }

    /// Whether it may show rcode's own window, which can do everything here.
    pub fn has_window(&self) -> bool {
        self.can_operate && (self.is_computer || self.is_browser)
    }
}

/// What is kept in `remote.json`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// How apps tell this computer from others, whatever its address.
    pub environment_id: String,
    pub is_enabled: bool,
    /// Stays the same, since paired devices remember it.
    pub port: u16,
    pub devices: Vec<Device>,
}

impl Saved {
    fn new() -> Result<Self, String> {
        Ok(Self {
            environment_id: format!("rcode-{}", random_token(16)?),
            is_enabled: false,
            port: DEFAULT_PORT,
            devices: Vec::new(),
        })
    }

    /// Reads the file, or starts a new one when there is none yet.
    pub fn read(path: &Path) -> Result<Self, String> {
        private_file::read(path)?.map_or_else(Self::new, Ok)
    }

    /// Replaces the file at once, readable only by this user.
    pub fn write(&self, path: &Path) -> Result<(), String> {
        private_file::write(path, self)
    }
}

/// What a device says about itself when it pairs.
#[derive(Debug, Default)]
pub struct Introduction {
    pub label: Option<String>,
    pub device_type: Option<String>,
    pub os: Option<String>,
    pub can_operate: bool,
    pub can_use_terminals: bool,
    /// Whether it asks for all that another computer may do.
    pub is_computer: bool,
    /// Whether it signs in from rcode's own page.
    pub is_browser: bool,
}

/// What a code pairs. One for a device never lets a computer or a browser in,
/// since those may do much more.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CodeFor {
    #[default]
    Device,
    Computer,
    Browser,
}

#[derive(Debug, PartialEq)]
pub enum PairError {
    /// The code is wrong, was used already or is too old.
    Invalid,
    TooManyTries,
    Failed(String),
}

struct Ticket {
    device: String,
    expires_at: i64,
}

/// Decides who gets in. Every time is in milliseconds since 1970.
pub struct Access {
    pub saved: Saved,
    /// The one code that works now. A new one replaces it.
    code: Option<(String, i64, CodeFor)>,
    ssh_code: Option<(String, i64, CodeFor)>,
    tickets: HashMap<String, Ticket>,
    failures: VecDeque<i64>,
}

impl From<String> for PairError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

impl Access {
    pub fn new(saved: Saved) -> Self {
        Self {
            saved,
            code: None,
            ssh_code: None,
            tickets: HashMap::new(),
            failures: VecDeque::new(),
        }
    }

    /// Makes a code that pairs one device, and says until when it works.
    pub fn create_code(&mut self, now: i64, kind: CodeFor) -> Result<(String, i64), String> {
        self.make_code(now, kind, false)
    }

    pub fn create_ssh_code(&mut self, now: i64) -> Result<String, String> {
        self.make_code(now, CodeFor::Computer, true)
            .map(|(code, _)| code)
    }

    fn make_code(&mut self, now: i64, kind: CodeFor, ssh: bool) -> Result<(String, i64), String> {
        let mut bytes = [0_u8; CODE_LENGTH];
        getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
        // 256 is a multiple of the alphabet's 32 letters, so each is as likely.
        let code: String = bytes
            .iter()
            .map(|byte| char::from(ALPHABET[usize::from(*byte) % ALPHABET.len()]))
            .collect();
        let expires_at = now + CODE_MS;
        *self.code_slot(ssh) = Some((hash(&code), expires_at, kind));
        Ok((code, expires_at))
    }

    fn code_slot(&mut self, ssh: bool) -> &mut Option<(String, i64, CodeFor)> {
        if ssh {
            &mut self.ssh_code
        } else {
            &mut self.code
        }
    }

    pub fn drop_code(&mut self) {
        self.code = None;
    }

    /// Trades a code for a token of the device's own.
    pub fn pair(
        &mut self,
        code: &str,
        device: Introduction,
        now: i64,
    ) -> Result<(String, Device), PairError> {
        self.pair_on(code, device, now, false)
    }

    pub fn pair_on(
        &mut self,
        code: &str,
        device: Introduction,
        now: i64,
        ssh: bool,
    ) -> Result<(String, Device), PairError> {
        while self
            .failures
            .front()
            .is_some_and(|at| now - at > FAILURE_WINDOW_MS)
        {
            self.failures.pop_front();
        }
        if self.failures.len() >= MOST_FAILURES {
            return Err(PairError::TooManyTries);
        }
        let given = hash(&code.trim().to_ascii_uppercase());
        let kind = self
            .code_slot(ssh)
            .as_ref()
            .filter(|(code, expires_at, _)| *code == given && now < *expires_at)
            .map(|(_, _, kind)| *kind)
            // A browser is refused at once, as its page is no use with less.
            .filter(|kind| !device.is_browser || *kind == CodeFor::Browser);
        let Some(kind) = kind else {
            self.failures.push_back(now);
            return Err(PairError::Invalid);
        };
        let token = random_token(32).map_err(PairError::Failed)?;
        let id = random_token(12).map_err(PairError::Failed)?;
        *self.code_slot(ssh) = None;
        let device = Device {
            id,
            label: device
                .label
                .and_then(|label| clean(&label))
                .unwrap_or_else(|| "T3 Code".into()),
            device_type: device
                .device_type
                .and_then(|kind| clean(&kind))
                .unwrap_or_else(|| "unknown".into()),
            os: device.os.and_then(|os| clean(&os)),
            token_hash: hash(&token),
            can_operate: device.can_operate,
            is_computer: device.is_computer && device.can_operate && kind == CodeFor::Computer,
            is_browser: device.is_browser,
            can_use_terminals: device.can_operate && device.can_use_terminals,
            created_at: now,
            last_seen_at: now,
        };
        self.saved
            .devices
            .retain(|device| device.expires_at() > now);
        self.saved.devices.push(device.clone());
        Ok((token, device))
    }

    /// Finds the device a token belongs to. The second value says whether its
    /// last visit is worth saving.
    pub fn device(&mut self, token: &str, now: i64) -> Option<(Device, bool)> {
        let given = hash(token);
        let device = self
            .saved
            .devices
            .iter_mut()
            .find(|device| device.token_hash == given && device.expires_at() > now)?;
        let is_news = now - device.last_seen_at > SEEN_EVERY_MS;
        if is_news {
            device.last_seen_at = now;
        }
        Some((device.clone(), is_news))
    }

    /// A one-time pass for a socket, whose address can't carry the token itself.
    pub fn create_ticket(&mut self, device: &str, now: i64) -> Result<(String, i64), String> {
        self.tickets.retain(|_, ticket| ticket.expires_at > now);
        let ticket = random_token(32)?;
        let expires_at = now + TICKET_MS;
        self.tickets.insert(
            hash(&ticket),
            Ticket {
                device: device.to_owned(),
                expires_at,
            },
        );
        Ok((ticket, expires_at))
    }

    /// Uses up a ticket.
    pub fn take_ticket(&mut self, ticket: &str, now: i64) -> Option<Device> {
        let ticket = self.tickets.remove(&hash(ticket))?;
        if ticket.expires_at <= now {
            return None;
        }
        self.saved
            .devices
            .iter()
            .find(|device| device.id == ticket.device && device.expires_at() > now)
            .cloned()
    }

    pub fn revoke(&mut self, device: &str) {
        self.saved.devices.retain(|known| known.id != device);
        self.tickets.retain(|_, ticket| ticket.device != device);
    }
}

/// Text from a device, short and on one line, since it's shown in Settings.
pub fn clean(text: &str) -> Option<String> {
    let text: String = text
        .chars()
        .filter(|letter| !letter.is_control())
        .take(LONGEST_LABEL)
        .collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

/// Tokens are random and long, so a plain hash is enough to hide them.
pub fn hash(secret: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(secret.as_bytes()))
}

pub fn random_token(bytes: usize) -> Result<String, String> {
    let mut token = vec![0_u8; bytes];
    getrandom::fill(&mut token).map_err(|error| error.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(token))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn access() -> Access {
        Access::new(Saved::new().unwrap())
    }

    fn phone() -> Introduction {
        Introduction {
            label: Some("Phone\n".into()),
            can_operate: true,
            ..Introduction::default()
        }
    }

    #[test]
    fn a_code_pairs_one_device() {
        let mut access = access();
        let (code, _) = access.create_code(0, CodeFor::Device).unwrap();
        assert_eq!(code.len(), CODE_LENGTH);
        let (token, device) = access.pair(&code.to_lowercase(), phone(), 1).unwrap();
        assert_eq!(device.label, "Phone");
        assert_eq!(access.device(&token, 2).unwrap().0.id, device.id);
        assert_eq!(access.pair(&code, phone(), 3), Err(PairError::Invalid));
    }

    #[test]
    fn only_a_code_for_computers_lets_one_do_everything() {
        let computer = || Introduction {
            is_computer: true,
            ..phone()
        };
        let mut access = access();
        let (code, _) = access.create_code(0, CodeFor::Device).unwrap();
        assert!(!access.pair(&code, computer(), 1).unwrap().1.is_computer);
        let (code, _) = access.create_code(2, CodeFor::Computer).unwrap();
        assert!(access.pair(&code, computer(), 3).unwrap().1.is_computer);
        // A phone that uses it gets what a phone asks for.
        let (code, _) = access.create_code(4, CodeFor::Computer).unwrap();
        assert!(!access.pair(&code, phone(), 5).unwrap().1.is_computer);
    }

    #[test]
    fn the_ssh_code_is_single_use_and_cannot_pair_on_the_lan() {
        let computer = || Introduction {
            is_computer: true,
            ..phone()
        };
        let mut access = access();
        let (lan, _) = access.create_code(0, CodeFor::Computer).unwrap();
        let ssh = access.create_ssh_code(0).unwrap();
        assert_eq!(access.pair(&ssh, computer(), 1), Err(PairError::Invalid));
        assert_eq!(
            access.pair_on(&lan, computer(), 1, true),
            Err(PairError::Invalid)
        );
        assert!(
            access
                .pair_on(&ssh, computer(), 1, true)
                .unwrap()
                .1
                .is_computer
        );
        assert_eq!(
            access.pair_on(&ssh, computer(), 2, true),
            Err(PairError::Invalid)
        );
        assert!(access.pair(&lan, computer(), 2).unwrap().1.is_computer);
    }

    #[test]
    fn only_a_code_for_browsers_lets_one_in() {
        let browser = || Introduction {
            is_browser: true,
            ..phone()
        };
        let mut access = access();
        for kind in [CodeFor::Device, CodeFor::Computer] {
            let (code, _) = access.create_code(0, kind).unwrap();
            assert_eq!(access.pair(&code, browser(), 1), Err(PairError::Invalid));
            // It still pairs what it was made for.
            assert!(access.pair(&code, phone(), 2).is_ok());
        }
        let (code, _) = access.create_code(3, CodeFor::Browser).unwrap();
        assert!(access.pair(&code, browser(), 4).unwrap().1.has_window());
        // An app that uses it gets what an app asks for.
        let (code, _) = access.create_code(5, CodeFor::Browser).unwrap();
        assert!(!access.pair(&code, phone(), 6).unwrap().1.has_window());
    }

    #[test]
    fn a_code_stops_working_after_a_while_or_with_a_new_one() {
        let mut access = access();
        let (old, _) = access.create_code(0, CodeFor::Device).unwrap();
        let (code, expires_at) = access.create_code(1, CodeFor::Device).unwrap();
        assert_eq!(access.pair(&old, phone(), 2), Err(PairError::Invalid));
        assert_eq!(
            access.pair(&code, phone(), expires_at),
            Err(PairError::Invalid)
        );
    }

    #[test]
    fn guessing_is_cut_off_for_a_while() {
        let mut access = access();
        let (code, _) = access.create_code(0, CodeFor::Device).unwrap();
        for _ in 0..MOST_FAILURES {
            assert_eq!(access.pair("WRONG", phone(), 1), Err(PairError::Invalid));
        }
        assert_eq!(access.pair(&code, phone(), 2), Err(PairError::TooManyTries));
        assert!(access.pair(&code, phone(), FAILURE_WINDOW_MS + 2).is_ok());
    }

    #[test]
    fn a_ticket_opens_one_socket() {
        let mut access = access();
        let (code, _) = access.create_code(0, CodeFor::Device).unwrap();
        let (_, device) = access.pair(&code, phone(), 0).unwrap();
        let (ticket, expires_at) = access.create_ticket(&device.id, 0).unwrap();
        assert_eq!(access.take_ticket(&ticket, 1).unwrap().id, device.id);
        assert!(access.take_ticket(&ticket, 1).is_none());
        let (late, _) = access.create_ticket(&device.id, 0).unwrap();
        assert!(access.take_ticket(&late, expires_at).is_none());
    }

    #[test]
    fn a_removed_device_is_out_at_once() {
        let mut access = access();
        let (code, _) = access.create_code(0, CodeFor::Device).unwrap();
        let (token, device) = access.pair(&code, phone(), 0).unwrap();
        let (ticket, _) = access.create_ticket(&device.id, 0).unwrap();
        access.revoke(&device.id);
        assert!(access.device(&token, 1).is_none());
        assert!(access.take_ticket(&ticket, 1).is_none());
    }

    #[test]
    fn a_device_that_stays_away_has_to_pair_again() {
        let mut access = access();
        let (code, _) = access.create_code(0, CodeFor::Device).unwrap();
        let (token, _) = access.pair(&code, phone(), 0).unwrap();
        // A visit starts the wait again.
        assert!(access.device(&token, IDLE_MS - 1).unwrap().1);
        assert!(access.device(&token, IDLE_MS + 1).is_some());
        assert!(access.device(&token, 2 * IDLE_MS).is_none());
    }

    #[test]
    fn keeps_devices_without_their_tokens() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("data/remote.json");
        assert!(Saved::read(&path).unwrap().devices.is_empty());
        let mut access = access();
        let (code, _) = access.create_code(0, CodeFor::Device).unwrap();
        let (token, _) = access.pair(&code, phone(), 0).unwrap();
        access.saved.write(&path).unwrap();
        assert_eq!(Saved::read(&path).unwrap(), access.saved);
        let text = fs::read_to_string(&path).unwrap();
        assert!(!text.contains(&token) && !text.contains(&code));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        // A broken file is reported, not replaced, or every device would be lost.
        fs::write(&path, "{").unwrap();
        assert!(Saved::read(&path).is_err());
    }
}
