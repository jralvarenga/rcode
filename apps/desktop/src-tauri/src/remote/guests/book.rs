//! The shares themselves (FR-RM-5), after T3 Code's guest links (MIT): which
//! chat each one shows, who joined it and what they asked to send. Only hashes
//! of the link and of the guest's session are kept, in `guests.json`, which
//! only this user can read. Nothing here knows about HTTP.
use crate::remote::auth::{hash, random_token};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

/// A link works for a day.
pub const LIFETIME_MS: i64 = 24 * 60 * 60 * 1000;
/// Characters of one message.
pub const MOST_TEXT: usize = 4_000;
/// Characters of a guest's name.
pub const MOST_NAME: usize = 40;
/// Files of one message, and their size together.
pub const MOST_FILES: usize = 4;
pub const MOST_MESSAGE_BYTES: u64 = 10 * 1024 * 1024;
/// What a share's waiting messages and uploads may hold, so a guest can't fill
/// the disk.
pub const MOST_WAITING_BYTES: u64 = 20 * 1024 * 1024;
/// Messages that may wait for the person at once.
pub const MOST_PENDING: usize = 3;
/// Messages the guest still sees after they were sent or dismissed.
const KEPT_RESOLVED: usize = 20;
/// An upload that no message took is deleted after this.
const STAGED_MS: i64 = 30 * 60 * 1000;
/// Bytes of a file name.
const MOST_FILE_NAME: usize = 120;

/// Why a guest's request is refused. Only the reason reaches the guest.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    /// No such link or session, or it ended or expired. All read the same.
    Invalid,
    /// The link was opened in another browser.
    Used,
    /// The name isn't one line of 1 to 40 characters.
    BadName,
    /// Neither text nor files.
    Empty,
    TooLong,
    TooManyFiles,
    TooLarge,
    /// An image whose bytes aren't the image it says.
    Unsupported,
    /// Three messages wait already, or 20 MB.
    Busy,
    /// Too many requests this minute.
    TooFast,
}

impl Refusal {
    pub fn reason(self) -> &'static str {
        match self {
            Self::Invalid => "invalid",
            Self::Used => "used",
            Self::BadName => "badName",
            Self::Empty => "empty",
            Self::TooLong => "tooLong",
            Self::TooManyFiles => "tooManyFiles",
            Self::TooLarge => "tooLarge",
            Self::Unsupported => "unsupported",
            Self::Busy => "busy",
            Self::TooFast => "tooFast",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Pending,
    Sent,
    Dismissed,
}

/// A file a guest sent. Its bytes are in `guests/<share>/<id>`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuestFile {
    pub id: String,
    pub name: String,
    /// What the browser said it is, or `application/octet-stream`.
    pub mime: String,
    pub size: u64,
    /// Whether its bytes are a PNG, JPEG, GIF or WebP image.
    pub is_image: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuestMessage {
    pub id: String,
    pub text: String,
    pub status: Status,
    pub submitted_at: i64,
    pub files: Vec<GuestFile>,
}

/// An uploaded file that no message took yet.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Staged {
    pub file: GuestFile,
    pub at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Share {
    pub id: String,
    pub chat_id: String,
    /// The chat's title, as the page last said it.
    pub title: String,
    /// The hash of the link's token.
    invite: String,
    /// The hash of the guest's session, once a browser joined.
    session: Option<String>,
    pub guest_name: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
    pub messages: Vec<GuestMessage>,
    #[serde(default)]
    pub staged: Vec<Staged>,
}

impl Share {
    pub fn is_live(&self, now: i64) -> bool {
        now < self.expires_at
    }

    fn waiting_bytes(&self) -> u64 {
        let pending = self
            .messages
            .iter()
            .filter(|message| message.status == Status::Pending)
            .flat_map(|message| &message.files);
        let staged = self.staged.iter().map(|staged| &staged.file);
        pending.chain(staged).map(|file| file.size).sum()
    }

    fn pending(&self) -> usize {
        self.messages
            .iter()
            .filter(|message| message.status == Status::Pending)
            .count()
    }
}

/// Every share there is, as `guests.json` keeps it.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Book {
    pub shares: Vec<Share>,
}

/// A file a guest sends, as the request says it.
pub struct Upload<'a> {
    pub name: &'a str,
    /// What the browser says it is.
    pub mime: &'a str,
    /// Its first bytes, which say whether it's an image.
    pub head: &'a [u8],
    pub size: u64,
}

/// A link that was just made. Its token is never kept.
pub struct Made {
    pub share: Share,
    pub token: String,
}

/// Files whose bytes go when the share or message they belong to does.
pub type Gone = Vec<(String, String)>;

/// The files a share holds, as `(share, file)` pairs.
fn files_of(share: &Share) -> Gone {
    share
        .messages
        .iter()
        .filter(|message| message.status == Status::Pending)
        .flat_map(|message| &message.files)
        .chain(share.staged.iter().map(|staged| &staged.file))
        .map(|file| (share.id.clone(), file.id.clone()))
        .collect()
}

/// Ids in links and paths: 32 lowercase hex digits.
pub fn new_id() -> Result<String, String> {
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

pub fn is_id(text: &str) -> bool {
    text.len() == 32
        && text
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

/// Compares every byte, so how long it takes says nothing about the hash.
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len()
        && a.bytes()
            .zip(b.bytes())
            .fold(0, |differ, (x, y)| differ | (x ^ y))
            == 0
}

/// A name that stays one plain line: no control characters, line breaks or
/// direction marks, which could make it look like another name.
pub fn clean_name(name: &str) -> Option<String> {
    let name = name.trim();
    let is_breaking = |ch: char| {
        ch.is_control()
            || matches!(
                ch,
                '\u{2028}'
                    | '\u{2029}'
                    | '\u{061C}'
                    | '\u{200E}'
                    | '\u{200F}'
                    | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'
            )
    };
    let count = name.chars().count();
    (count > 0 && count <= MOST_NAME && !name.chars().any(is_breaking)).then(|| name.to_owned())
}

/// A file's name without folders or control characters, and not too long.
pub fn clean_file_name(name: &str) -> String {
    let name = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let mut clean: String = name
        .chars()
        .filter(|ch| !ch.is_control())
        .map(|ch| {
            if matches!(ch, '<' | '>' | '"' | ':' | '|' | '?' | '*') {
                '-'
            } else {
                ch
            }
        })
        .collect();
    while clean.len() > MOST_FILE_NAME {
        clean.pop();
    }
    let clean = clean.trim().trim_start_matches('.').to_owned();
    if clean.is_empty() {
        "file".into()
    } else {
        clean
    }
}

/// The image type its first bytes are, of the four that are shown.
pub fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// What a request's `Content-Type` may say. Anything else is just bytes.
fn clean_mime(mime: &str) -> String {
    let mime = mime.split(';').next().unwrap_or_default().trim();
    let is_plain = !mime.is_empty()
        && mime.len() <= 100
        && mime.contains('/')
        && mime
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"/.+-".contains(&byte));
    if is_plain {
        mime.to_ascii_lowercase()
    } else {
        "application/octet-stream".into()
    }
}

/// Requests one key made in the last minute.
#[derive(Default)]
pub struct Window(VecDeque<i64>);

impl Window {
    /// Takes one more request unless there were `most` this minute.
    pub fn take(&mut self, most: usize, now: i64) -> bool {
        while self.0.front().is_some_and(|at| now - at >= 60_000) {
            self.0.pop_front();
        }
        if self.0.len() >= most {
            return false;
        }
        self.0.push_back(now);
        true
    }
}

impl Book {
    pub fn find(&self, id: &str) -> Option<&Share> {
        self.shares.iter().find(|share| share.id == id)
    }

    fn find_mut(&mut self, id: &str) -> Option<&mut Share> {
        self.shares.iter_mut().find(|share| share.id == id)
    }

    /// Makes a link for a chat, which ends the one it had.
    pub fn create(&mut self, chat_id: &str, title: &str, now: i64) -> Result<(Made, Gone), String> {
        let gone = self.stop(chat_id);
        let token = random_token(32)?;
        let share = Share {
            id: new_id()?,
            chat_id: chat_id.to_owned(),
            title: title.to_owned(),
            invite: hash(&token),
            session: None,
            guest_name: None,
            created_at: now,
            expires_at: now + LIFETIME_MS,
            messages: Vec::new(),
            staged: Vec::new(),
        };
        self.shares.push(share.clone());
        Ok((Made { share, token }, gone))
    }

    /// Ends a chat's link, and says which share it was and the files to delete.
    pub fn stop(&mut self, chat_id: &str) -> Gone {
        let (gone, kept) = self
            .shares
            .drain(..)
            .partition::<Vec<_>, _>(|share| share.chat_id == chat_id);
        self.shares = kept;
        gone.iter().flat_map(files_of).collect()
    }

    /// The ids of the shares that `stop` or `sweep` ended, before they do.
    pub fn ids_of(&self, chat_id: &str) -> Vec<String> {
        self.shares
            .iter()
            .filter(|share| share.chat_id == chat_id)
            .map(|share| share.id.clone())
            .collect()
    }

    /// Ends what expired, and uploads no message took.
    pub fn sweep(&mut self, now: i64) -> (Vec<String>, Gone) {
        let mut gone = Gone::new();
        let mut ended = Vec::new();
        self.shares.retain(|share| {
            let is_live = share.is_live(now);
            if !is_live {
                ended.push(share.id.clone());
                gone.extend(files_of(share));
            }
            is_live
        });
        for share in &mut self.shares {
            share.staged.retain(|staged| {
                let is_kept = now - staged.at < STAGED_MS;
                if !is_kept {
                    gone.push((share.id.clone(), staged.file.id.clone()));
                }
                is_kept
            });
        }
        (ended, gone)
    }

    /// The share a link's token is for, live or not.
    pub fn invited(&self, token: &str) -> Option<String> {
        let invite = hash(token);
        // Compared with every share, so how long it takes says nothing.
        self.shares.iter().fold(None, |found, share| {
            if same(&share.invite, &invite) {
                Some(share.id.clone())
            } else {
                found
            }
        })
    }

    /// Trades a link's token for a session, once. Returns the share and the
    /// session's token.
    pub fn redeem(
        &mut self,
        token: &str,
        name: &str,
        now: i64,
    ) -> Result<(String, String, i64), Refusal> {
        let share = self
            .invited(token)
            .and_then(|id| self.find_mut(&id))
            .filter(|share| share.is_live(now))
            .ok_or(Refusal::Invalid)?;
        if share.session.is_some() {
            return Err(Refusal::Used);
        }
        let name = clean_name(name).ok_or(Refusal::BadName)?;
        let session = random_token(32).map_err(|_| Refusal::Invalid)?;
        share.session = Some(hash(&session));
        share.guest_name = Some(name);
        Ok((share.id.clone(), session, share.expires_at))
    }

    /// The share a session opens, while it may.
    pub fn check(&self, share_id: &str, session: &str, now: i64) -> Result<&Share, Refusal> {
        let share = self.find(share_id).ok_or(Refusal::Invalid)?;
        let wanted = hash(session);
        let matches = share
            .session
            .as_deref()
            .is_some_and(|known| same(known, &wanted));
        if matches && share.is_live(now) {
            Ok(share)
        } else {
            Err(Refusal::Invalid)
        }
    }

    /// Notes an uploaded file, before its bytes are written.
    pub fn stage(
        &mut self,
        share_id: &str,
        session: &str,
        upload: Upload,
        now: i64,
    ) -> Result<GuestFile, Refusal> {
        let Upload {
            name,
            mime,
            head,
            size,
        } = upload;
        self.check(share_id, session, now)?;
        let share = self.find_mut(share_id).ok_or(Refusal::Invalid)?;
        if size == 0 {
            return Err(Refusal::Empty);
        }
        if size > MOST_MESSAGE_BYTES {
            return Err(Refusal::TooLarge);
        }
        if share.staged.len() >= MOST_FILES * MOST_PENDING {
            return Err(Refusal::Busy);
        }
        if share.waiting_bytes() + size > MOST_WAITING_BYTES {
            return Err(Refusal::Busy);
        }
        let name = clean_file_name(name);
        let mime = clean_mime(mime);
        let found = image_type(head);
        let says_image = mime.starts_with("image/") && mime != "image/svg+xml";
        // An image that isn't one is refused rather than passed on as bytes.
        if says_image
            && found != Some(mime.as_str())
            && !(mime == "image/jpg" && found == Some("image/jpeg"))
        {
            return Err(Refusal::Unsupported);
        }
        let file = GuestFile {
            id: new_id().map_err(|_| Refusal::Invalid)?,
            name,
            mime: found.map_or(mime, str::to_owned),
            size,
            is_image: found.is_some(),
        };
        share.staged.push(Staged {
            file: file.clone(),
            at: now,
        });
        Ok(file)
    }

    /// Takes back an upload whose bytes couldn't be written.
    pub fn unstage(&mut self, share_id: &str, file_id: &str) {
        if let Some(share) = self.find_mut(share_id) {
            share.staged.retain(|staged| staged.file.id != file_id);
        }
    }

    /// Adds a guest's message with files it uploaded, to wait for the person.
    pub fn submit(
        &mut self,
        share_id: &str,
        session: &str,
        text: &str,
        files: &[String],
        now: i64,
    ) -> Result<GuestMessage, Refusal> {
        self.check(share_id, session, now)?;
        let share = self.find_mut(share_id).ok_or(Refusal::Invalid)?;
        // Form data sends line breaks as CRLF.
        let text = text.replace("\r\n", "\n");
        let text = text.trim();
        if text.chars().count() > MOST_TEXT {
            return Err(Refusal::TooLong);
        }
        if files.len() > MOST_FILES {
            return Err(Refusal::TooManyFiles);
        }
        if text.is_empty() && files.is_empty() {
            return Err(Refusal::Empty);
        }
        if share.pending() >= MOST_PENDING {
            return Err(Refusal::Busy);
        }
        let mut taken = Vec::new();
        for id in files {
            let staged = share
                .staged
                .iter()
                .find(|staged| &staged.file.id == id)
                .filter(|_| !taken.iter().any(|file: &GuestFile| &file.id == id))
                .ok_or(Refusal::Invalid)?;
            taken.push(staged.file.clone());
        }
        if taken.iter().map(|file| file.size).sum::<u64>() > MOST_MESSAGE_BYTES {
            return Err(Refusal::TooLarge);
        }
        share
            .staged
            .retain(|staged| !files.contains(&staged.file.id));
        let message = GuestMessage {
            id: new_id().map_err(|_| Refusal::Invalid)?,
            text: text.to_owned(),
            status: Status::Pending,
            submitted_at: now,
            files: taken,
        };
        share.messages.push(message.clone());
        Ok(message)
    }

    /// Ends a waiting message as sent or dismissed, and returns it. Only the
    /// newest resolved ones are kept.
    pub fn resolve(
        &mut self,
        share_id: &str,
        message_id: &str,
        status: Status,
    ) -> Option<GuestMessage> {
        let share = self.find_mut(share_id)?;
        let message = share
            .messages
            .iter_mut()
            .find(|message| message.id == message_id && message.status == Status::Pending)?;
        message.status = status;
        let resolved = message.clone();
        let mut extra = share
            .messages
            .iter()
            .filter(|message| message.status != Status::Pending)
            .count()
            .saturating_sub(KEPT_RESOLVED);
        share.messages.retain(|message| {
            let drops = extra > 0 && message.status != Status::Pending;
            extra -= usize::from(drops);
            !drops
        });
        Some(resolved)
    }

    /// Puts a message back to wait, when sending it failed.
    pub fn reopen(&mut self, share_id: &str, message_id: &str) {
        let message = self.find_mut(share_id).and_then(|share| {
            share
                .messages
                .iter_mut()
                .find(|message| message.id == message_id)
        });
        if let Some(message) = message {
            message.status = Status::Pending;
        }
    }

    /// Keeps the chat's title, which Settings lists.
    pub fn rename(&mut self, share_id: &str, title: &str) -> bool {
        match self.find_mut(share_id) {
            Some(share) if share.title != title => {
                share.title = title.to_owned();
                true
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    fn joined() -> (Book, String, String) {
        let mut book = Book::default();
        let (made, _) = book.create("chat-1", "Fix login", 0).unwrap();
        let (share, session, _) = book.redeem(&made.token, "Ana", 1).unwrap();
        (book, share, session)
    }

    #[test]
    fn a_link_opens_in_one_browser_only() {
        let mut book = Book::default();
        let (made, _) = book.create("chat-1", "Fix login", 0).unwrap();
        assert_eq!(book.redeem("wrong", "Ana", 1), Err(Refusal::Invalid));
        let (share, session, _) = book.redeem(&made.token, "Ana", 1).unwrap();
        assert_eq!(book.redeem(&made.token, "Bo", 2), Err(Refusal::Used));
        assert!(book.check(&share, &session, 3).is_ok());
        assert_eq!(
            book.check(&share, "another", 3).err(),
            Some(Refusal::Invalid)
        );
    }

    #[test]
    fn only_hashes_are_kept() {
        let mut book = Book::default();
        let (made, _) = book.create("chat-1", "Fix login", 0).unwrap();
        let (_, session, _) = book.redeem(&made.token, "Ana", 1).unwrap();
        let saved = serde_json::to_string(&book).unwrap();
        assert!(!saved.contains(&made.token));
        assert!(!saved.contains(&session));
        assert_eq!(made.token.len(), 43, "256 random bits");
    }

    #[test]
    fn a_link_expires_after_a_day() {
        let mut book = Book::default();
        let (made, _) = book.create("chat-1", "Fix login", 0).unwrap();
        assert_eq!(
            book.redeem(&made.token, "Ana", LIFETIME_MS),
            Err(Refusal::Invalid)
        );
        let (mut book, share, session) = joined();
        assert_eq!(
            book.check(&share, &session, LIFETIME_MS).err(),
            Some(Refusal::Invalid)
        );
        let (ended, _) = book.sweep(LIFETIME_MS);
        assert_eq!(ended, vec![share]);
        assert!(book.shares.is_empty());
    }

    #[test]
    fn a_new_link_ends_the_old_one() {
        let (mut book, share, session) = joined();
        book.create("chat-1", "Fix login", 5).unwrap();
        assert_eq!(
            book.check(&share, &session, 6).err(),
            Some(Refusal::Invalid)
        );
        assert_eq!(book.shares.len(), 1);
    }

    #[test]
    fn names_stay_one_plain_line() {
        assert_eq!(clean_name("  Ana "), Some("Ana".into()));
        for bad in ["", "Ana\nOwner", "\u{202E}anA", &"a".repeat(41), "a\u{0}"] {
            assert_eq!(clean_name(bad), None, "{bad:?}");
        }
        let mut book = Book::default();
        let (made, _) = book.create("chat-1", "Fix login", 0).unwrap();
        assert_eq!(book.redeem(&made.token, "x\ny", 1), Err(Refusal::BadName));
        // A bad name doesn't spend the link.
        assert!(book.redeem(&made.token, "Ana", 1).is_ok());
    }

    #[test]
    fn messages_wait_within_their_limits() {
        let (mut book, share, session) = joined();
        assert_eq!(
            book.submit(&share, &session, "  ", &[], 2).err(),
            Some(Refusal::Empty)
        );
        let long = "a".repeat(MOST_TEXT + 1);
        assert_eq!(
            book.submit(&share, &session, &long, &[], 2).err(),
            Some(Refusal::TooLong)
        );
        for _ in 0..MOST_PENDING {
            book.submit(&share, &session, "hi", &[], 2).unwrap();
        }
        assert_eq!(
            book.submit(&share, &session, "hi", &[], 2).err(),
            Some(Refusal::Busy)
        );
        assert_eq!(
            book.submit(&share, "nope", "hi", &[], 2).err(),
            Some(Refusal::Invalid)
        );
    }

    #[test]
    fn files_are_checked_and_counted() {
        let (mut book, share, session) = joined();
        let stage = |book: &mut Book, mime: &str, head: &[u8], size: u64| {
            book.stage(
                &share,
                &session,
                Upload {
                    name: "a.png",
                    mime,
                    head,
                    size,
                },
                2,
            )
        };
        assert_eq!(
            stage(&mut book, "image/png", b"<svg>", 10),
            Err(Refusal::Unsupported)
        );
        assert_eq!(
            stage(&mut book, "image/png", PNG, MOST_MESSAGE_BYTES + 1),
            Err(Refusal::TooLarge)
        );
        let image = stage(&mut book, "image/png", PNG, 10).unwrap();
        assert!(image.is_image);
        // An HTML page goes along as bytes, never as a page.
        let page = stage(&mut book, "text/html", b"<html>", 10).unwrap();
        assert!(!page.is_image);
        let big = stage(&mut book, "application/zip", b"PK", MOST_MESSAGE_BYTES).unwrap();
        let ids = [image.id.clone(), page.id.clone(), big.id.clone()];
        assert_eq!(
            book.submit(&share, &session, "", &ids, 3).err(),
            Some(Refusal::TooLarge)
        );
        let five: Vec<String> = (0..5).map(|_| image.id.clone()).collect();
        assert_eq!(
            book.submit(&share, &session, "", &five, 3).err(),
            Some(Refusal::TooManyFiles)
        );
        let twice = [image.id.clone(), image.id.clone()];
        assert_eq!(
            book.submit(&share, &session, "", &twice, 3).err(),
            Some(Refusal::Invalid)
        );
        let sent = book.submit(&share, &session, "", &ids[..2], 3).unwrap();
        assert_eq!(sent.files.len(), 2);
        // What waits counts toward 20 MB: the 10 MB upload is still there.
        assert_eq!(
            stage(&mut book, "application/zip", b"PK", MOST_MESSAGE_BYTES),
            Err(Refusal::Busy)
        );
        assert!(stage(&mut book, "application/zip", b"PK", 1).is_ok());
    }

    #[test]
    fn uploads_nobody_sent_are_swept() {
        let (mut book, share, session) = joined();
        let file = book
            .stage(
                &share,
                &session,
                Upload {
                    name: "a.txt",
                    mime: "text/plain",
                    head: b"a",
                    size: 1,
                },
                2,
            )
            .unwrap();
        let (_, gone) = book.sweep(STAGED_MS + 2);
        assert_eq!(gone, vec![(share, file.id)]);
    }

    #[test]
    fn a_message_is_resolved_once() {
        let (mut book, share, session) = joined();
        let message = book.submit(&share, &session, "hi", &[], 2).unwrap();
        assert!(book.resolve(&share, &message.id, Status::Sent).is_some());
        assert!(
            book.resolve(&share, &message.id, Status::Dismissed)
                .is_none()
        );
        for _ in 0..KEPT_RESOLVED + 2 {
            let message = book.submit(&share, &session, "hi", &[], 2).unwrap();
            book.resolve(&share, &message.id, Status::Dismissed);
        }
        assert_eq!(book.find(&share).unwrap().messages.len(), KEPT_RESOLVED);
    }

    #[test]
    fn file_names_lose_their_folders() {
        assert_eq!(clean_file_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_file_name("C:\\x\\a\u{7}.txt"), "a.txt");
        assert_eq!(clean_file_name(".."), "file");
        assert_eq!(clean_file_name(&"a".repeat(300)).len(), MOST_FILE_NAME);
    }
}
