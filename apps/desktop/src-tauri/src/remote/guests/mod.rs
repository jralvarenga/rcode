//! Guest links (FR-RM-5), after T3 Code's (MIT): one chat, shown live in a
//! teammate's browser, whose messages wait until the person sends them.
//!
//! Rust holds what lets a guest in and what they sent, so nothing a guest
//! does reaches the page until the person clicks Send. The page holds the
//! chats, so it pushes what a guest may see of one (`set_guest_view`), which it
//! builds from an allow-list of fields. Both listeners serve the routes: remote
//! access's, from the local network and Tailscale, and T3 Connect's, from its
//! tunnel's HTTPS address.
mod book;
mod routes;
#[cfg(test)]
mod tests;

use super::{Remote, hub, hub::lock, network::addresses};
use crate::app::{AppHandle, State};
use book::{Book, Gone, GuestFile, GuestMessage, Status, Window};
pub use book::{Share, image_type};
pub use routes::router;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tokio::sync::watch;

/// What the page may say about one chat, at most.
const MOST_VIEW: usize = 4 * 1024 * 1024;
/// Browsers that may watch one share at once. One person can open a few tabs.
const MOST_STREAMS: usize = 4;

/// A file of the chat a guest may open, by the id the view names it with.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedFile {
    pub id: String,
    /// rcode's copy, in the chat's attachments.
    pub saved: String,
    pub name: String,
}

/// What a watching browser gets: the share and the chat, as one JSON text, or
/// nothing once the link ended.
pub type Frame = Option<Arc<str>>;

struct Live {
    sender: watch::Sender<Frame>,
    /// The page's view of the chat, as JSON.
    view: Option<String>,
    files: Vec<SharedFile>,
    streams: usize,
}

/// Everything about guest links, shared by both listeners and the commands.
pub struct Guests {
    /// rcode's data folder.
    data: PathBuf,
    /// The guest page's files, which come with rcode.
    page: Mutex<Option<PathBuf>>,
    book: Mutex<Book>,
    live: Mutex<HashMap<String, Live>>,
    windows: Mutex<HashMap<String, Window>>,
}

impl Guests {
    pub fn new(data: &Path) -> Self {
        let book = crate::private_file::read::<Book>(&data.join("guests.json"))
            .unwrap_or_else(|error| {
                eprintln!("rcode couldn't read its guest links: {error}");
                None
            })
            .unwrap_or_default();
        Self {
            data: data.to_owned(),
            page: Mutex::default(),
            book: Mutex::new(book),
            live: Mutex::default(),
            windows: Mutex::default(),
        }
    }

    pub fn set_page(&self, folder: PathBuf) {
        *lock(&self.page) = Some(folder);
    }

    pub fn page(&self) -> Option<PathBuf> {
        lock(&self.page).clone()
    }

    fn folder(&self, share: &str) -> PathBuf {
        self.data.join("guests").join(share)
    }

    pub fn file_path(&self, share: &str, file: &str) -> PathBuf {
        self.folder(share).join(file)
    }

    /// Reads or changes the shares, and saves them when they changed. Files
    /// that `work` says are gone are deleted after that.
    pub fn change<T>(&self, work: impl FnOnce(&mut Book, i64) -> (T, Gone)) -> Result<T, String> {
        let now = super::now();
        let (result, ended, gone) = {
            let mut book = lock(&self.book);
            let (ended, mut gone) = book.sweep(now);
            let (result, more) = work(&mut book, now);
            gone.extend(more);
            crate::private_file::write(&self.data.join("guests.json"), &*book)?;
            (result, ended, gone)
        };
        for share in ended {
            self.end(&share);
        }
        self.delete(&gone);
        Ok(result)
    }

    /// Reads the shares, without what expired.
    pub fn read<T>(&self, work: impl FnOnce(&Book, i64) -> T) -> T {
        let now = super::now();
        work(&lock(&self.book), now)
    }

    fn delete(&self, gone: &Gone) {
        for (share, file) in gone {
            let _ = std::fs::remove_file(self.file_path(share, file));
        }
    }

    /// Lets go of an ended share's watchers and its folder.
    fn end(&self, share: &str) {
        if let Some(live) = lock(&self.live).remove(share) {
            // Watchers read `None` and say the link ended.
            live.sender.send_replace(None);
        }
        let _ = std::fs::remove_dir_all(self.folder(share));
    }

    /// Ends a chat's link at once, open pages included.
    pub fn stop(&self, chat_id: &str) -> Result<bool, String> {
        let ids = self.read(|book, _| book.ids_of(chat_id));
        self.change(|book, _| ((), book.stop(chat_id)))?;
        for id in &ids {
            self.end(id);
        }
        Ok(!ids.is_empty())
    }

    /// Tells every watching browser how the share and the chat stand now.
    pub fn publish(&self, share_id: &str) {
        let share = self.read(|book, now| {
            book.find(share_id)
                .filter(|share| share.is_live(now))
                .cloned()
        });
        let mut live = lock(&self.live);
        let Some(share) = share else {
            if let Some(ended) = live.remove(share_id) {
                ended.sender.send_replace(None);
            }
            return;
        };
        let entry = live.entry(share_id.to_owned()).or_insert_with(|| Live {
            sender: watch::channel(None).0,
            view: None,
            files: Vec::new(),
            streams: 0,
        });
        let frame = format!(
            "{{\"share\":{},\"chat\":{}}}",
            guest_share(&share),
            entry.view.as_deref().unwrap_or("null")
        );
        entry.sender.send_replace(Some(frame.into()));
    }

    /// Keeps what the page says a guest may see of the chat.
    pub fn set_view(
        &self,
        share_id: &str,
        view: &Value,
        files: Vec<SharedFile>,
    ) -> Result<(), String> {
        let text = serde_json::to_string(view).map_err(|error| error.to_string())?;
        if text.len() > MOST_VIEW {
            return Err("This chat is too long to share as it is.".into());
        }
        let title = view["title"]
            .as_str()
            .unwrap_or_default()
            .chars()
            .take(200)
            .collect::<String>();
        let is_known = self.read(|book, _| book.find(share_id).is_some());
        if !is_known {
            return Err("This chat isn't shared anymore.".into());
        }
        if self.read(|book, _| {
            book.find(share_id)
                .is_some_and(|share| share.title != title)
        }) {
            self.change(|book, _| (book.rename(share_id, &title), Gone::new()))?;
        }
        {
            let mut live = lock(&self.live);
            let entry = live.entry(share_id.to_owned()).or_insert_with(|| Live {
                sender: watch::channel(None).0,
                view: None,
                files: Vec::new(),
                streams: 0,
            });
            entry.view = Some(text);
            entry.files = files;
        }
        self.publish(share_id);
        Ok(())
    }

    /// Starts watching a share, unless too many browsers do.
    pub fn watch(&self, share_id: &str) -> Option<watch::Receiver<Frame>> {
        let has_frame = lock(&self.live)
            .get(share_id)
            .is_some_and(|live| live.sender.borrow().is_some());
        if !has_frame {
            self.publish(share_id);
        }
        let mut live = lock(&self.live);
        let entry = live.get_mut(share_id)?;
        if entry.streams >= MOST_STREAMS {
            return None;
        }
        entry.streams += 1;
        Some(entry.sender.subscribe())
    }

    pub fn unwatch(&self, share_id: &str) {
        if let Some(live) = lock(&self.live).get_mut(share_id) {
            live.streams = live.streams.saturating_sub(1);
        }
    }

    /// A file of the shared chat, while the view lists it.
    pub fn shared_file(&self, share_id: &str, file_id: &str) -> Option<SharedFile> {
        lock(&self.live)
            .get(share_id)?
            .files
            .iter()
            .find(|file| file.id == file_id)
            .cloned()
    }

    /// Takes one request of `key` unless there were `most` this minute.
    pub fn take(&self, key: &str, most: usize) -> bool {
        lock(&self.windows)
            .entry(key.to_owned())
            .or_default()
            .take(most, super::now())
    }

    pub fn data(&self) -> &Path {
        &self.data
    }
}

/// What a guest sees of their own share.
fn guest_share(share: &Share) -> Value {
    let messages: Vec<Value> = share
        .messages
        .iter()
        .map(|message| {
            json!({
                "id": message.id,
                "text": message.text,
                "status": message.status,
                "submittedAt": message.submitted_at,
                "files": message.files.iter().map(|file| json!({ "name": file.name, "size": file.size })).collect::<Vec<_>>(),
            })
        })
        .collect();
    json!({
        "shareId": share.id,
        "guestName": share.guest_name,
        "expiresAt": share.expires_at,
        "messages": messages,
    })
}

/// A chat's link, as the person sees it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedChat {
    share_id: String,
    chat_id: String,
    title: String,
    guest_name: Option<String>,
    created_at: i64,
    expires_at: i64,
    /// What waits for the person to send or dismiss.
    messages: Vec<GuestMessage>,
}

impl SharedChat {
    fn of(share: &Share) -> Self {
        Self {
            share_id: share.id.clone(),
            chat_id: share.chat_id.clone(),
            title: share.title.clone(),
            guest_name: share.guest_name.clone(),
            created_at: share.created_at,
            expires_at: share.expires_at,
            messages: share
                .messages
                .iter()
                .filter(|message| message.status == Status::Pending)
                .cloned()
                .collect(),
        }
    }
}

/// How a guest reaches this computer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reach {
    /// T3 Connect's tunnel, over HTTPS from anywhere.
    Connect,
    /// Tailscale, which encrypts what goes through it.
    Tailscale,
    /// The local network, without encryption.
    Local,
}

/// A link that was just made. The link has the token, so it's shown once.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuestLink {
    url: String,
    reach: Reach,
    share: SharedChat,
}

/// Where the guest page is, from the best way in there is now.
async fn base(state: &Remote) -> Option<(String, Reach)> {
    if let Some(host) = super::connect::public_host(state).await {
        return Some((format!("https://{host}"), Reach::Connect));
    }
    let port = lock(&state.server).as_ref().map(|running| running.port)?;
    let address = addresses().into_iter().next()?;
    let reach = match address.kind {
        super::network::AddressKind::Tailscale => Reach::Tailscale,
        super::network::AddressKind::Local => Reach::Local,
    };
    Some((format!("http://{}:{port}", address.address), reach))
}

/// Makes a guest link for one chat, which ends the one it had.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_guest_share(
    app: AppHandle,
    state: State<'_, Remote>,
    chat_id: String,
    title: String,
) -> Result<GuestLink, String> {
    let hub = hub(&app, &state).await?;
    let Some((base, reach)) = base(&state).await else {
        return Err("Turn on T3 Connect or remote access in Settings → Remote access, so a guest can reach this computer.".into());
    };
    let ended = hub.guests.read(|book, _| book.ids_of(&chat_id));
    let made = hub
        .guests
        .change(|book, now| match book.create(&chat_id, &title, now) {
            Ok((made, gone)) => (Ok(made), gone),
            Err(error) => (Err(error), Gone::new()),
        })??;
    for id in ended {
        hub.guests.end(&id);
    }
    hub.guests_changed();
    Ok(GuestLink {
        url: format!("{base}/guest#{}", made.token),
        reach,
        share: SharedChat::of(&made.share),
    })
}

/// Ends a chat's guest link at once.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn stop_guest_share(
    app: AppHandle,
    state: State<'_, Remote>,
    chat_id: String,
) -> Result<(), String> {
    let hub = hub(&app, &state).await?;
    if hub.guests.stop(&chat_id)? {
        hub.guests_changed();
    }
    Ok(())
}

/// The links that haven't expired, used or not, with what waits in them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn guest_shares(
    app: AppHandle,
    state: State<'_, Remote>,
) -> Result<Vec<SharedChat>, String> {
    let hub = hub(&app, &state).await?;
    hub.guests.change(|book, _| {
        (
            book.shares.iter().map(SharedChat::of).collect(),
            Gone::new(),
        )
    })
}

/// What a guest may see of the chat now, built by the page from an
/// allow-list, and the chat's files the view names.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn set_guest_view(
    app: AppHandle,
    state: State<'_, Remote>,
    share_id: String,
    view: Value,
    files: Vec<SharedFile>,
) -> Result<(), String> {
    hub(&app, &state)
        .await?
        .guests
        .set_view(&share_id, &view, files)
}

/// A guest's message the person sends, with its files now in the chat.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SentMessage {
    chat_id: String,
    text: String,
    guest_name: String,
    files: Vec<SentFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SentFile {
    name: String,
    /// rcode's copy, in the chat's attachments.
    saved: String,
    mime: String,
    size: u64,
    is_image: bool,
}

/// Takes a waiting message out of its share for the person to send, and
/// copies its files to the chat. Only the person's click calls this.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn send_guest_message(
    app: AppHandle,
    state: State<'_, Remote>,
    share_id: String,
    message_id: String,
) -> Result<SentMessage, String> {
    let hub = hub(&app, &state).await?;
    let guests = &hub.guests;
    let taken = guests.change(|book, _| {
        let share = book.find(&share_id).cloned();
        let message = book.resolve(&share_id, &message_id, Status::Sent);
        (share.zip(message), Gone::new())
    })?;
    let Some((share, message)) = taken else {
        return Err("This message isn't waiting anymore.".into());
    };
    let copied = copy_files(&app, guests, &share, &message.files);
    let files = match copied {
        Ok(files) => files,
        Err(error) => {
            guests.change(|book, _| {
                ((), {
                    book.reopen(&share_id, &message_id);
                    Gone::new()
                })
            })?;
            return Err(error);
        }
    };
    let gone: Gone = message
        .files
        .iter()
        .map(|file| (share.id.clone(), file.id.clone()))
        .collect();
    guests.delete(&gone);
    guests.publish(&share_id);
    hub.guests_changed();
    Ok(SentMessage {
        chat_id: share.chat_id,
        text: message.text,
        guest_name: share.guest_name.unwrap_or_else(|| "Guest".into()),
        files,
    })
}

fn copy_files(
    app: &AppHandle,
    guests: &Guests,
    share: &Share,
    files: &[GuestFile],
) -> Result<Vec<SentFile>, String> {
    files
        .iter()
        .map(|file| {
            let bytes = std::fs::read(guests.file_path(&share.id, &file.id))
                .map_err(|error| format!("{} couldn't be read. {error}", file.name))?;
            let saved =
                crate::agents::sessions::add_attachment(app, &share.chat_id, &file.name, &bytes)?;
            Ok(SentFile {
                name: file.name.clone(),
                saved,
                mime: file.mime.clone(),
                size: file.size,
                is_image: file.is_image,
            })
        })
        .collect()
}

/// Drops a waiting message and its files.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn dismiss_guest_message(
    app: AppHandle,
    state: State<'_, Remote>,
    share_id: String,
    message_id: String,
) -> Result<(), String> {
    let hub = hub(&app, &state).await?;
    hub.guests.change(|book, _| {
        let message = book.resolve(&share_id, &message_id, Status::Dismissed);
        let gone = message
            .map(|message| {
                message
                    .files
                    .iter()
                    .map(|file| (share_id.clone(), file.id.clone()))
                    .collect()
            })
            .unwrap_or_default();
        ((), gone)
    })?;
    hub.guests.publish(&share_id);
    hub.guests_changed();
    Ok(())
}
