//! A device's screen as live video, and the person's touches and keys.
//!
//! The helper encodes H.264, and this passes each frame to the page as one raw
//! message whose first byte says what it is. The page decodes it.
use super::{
    Platform,
    hub::{self, Target},
    input::{self, Input, Turn},
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, VecDeque},
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tauri::{
    AppHandle, Manager, State,
    ipc::{Channel, InvokeResponseBody},
};
use tokio::{sync::mpsc, time::Instant};
use tokio_tungstenite::tungstenite::Message;

pub type Viewer = Channel<InvokeResponseBody>;

/// How the page tells messages apart. The first four are serve-sim's own:
/// an avcC description, a key frame, a delta frame and a JPEG to start with.
const KEY: u8 = 2;
const DELTA: u8 = 3;
/// The parameter set of an emulator's stream, which has no avcC.
const PARAMETERS: u8 = 5;

/// Frames the page can have waiting before some are left out.
const MAX_UNREAD: usize = 30;
/// How far it has to catch up before frames come again.
const CAUGHT_UP: usize = 4;
/// After this long without reading anything, the page isn't there anymore.
const ABANDONED: Duration = Duration::from_secs(30);
/// A simulator's stream can stop while its request stays open.
const SILENT: Duration = Duration::from_secs(20);
const LARGEST_FRAME: usize = 64 * 1024 * 1024;
/// The flush between batches of input. A paste answers with 1.
const BATCH_ID: u64 = 2;

#[derive(Default)]
pub struct Streams(Mutex<HashMap<String, Handle>>);

struct Handle {
    inputs: mpsc::UnboundedSender<Vec<Input>>,
    unread: Arc<AtomicUsize>,
}

/// Shows a device live. It goes on until it's closed or fails, and says so.
/// These commands aren't async so that they run in the order they are sent.
#[tauri::command]
pub fn open_device_stream(
    app: AppHandle,
    state: State<'_, Streams>,
    stream: String,
    platform: Platform,
    id: String,
    on_event: Viewer,
) {
    let (inputs, received) = mpsc::unbounded_channel();
    let unread = Arc::new(AtomicUsize::new(0));
    let handle = Handle {
        inputs,
        unread: Arc::clone(&unread),
    };
    state.0.lock().unwrap().insert(stream.clone(), handle);
    tauri::async_runtime::spawn(async move {
        let mut feed = Feed::new(on_event, unread);
        let result = match hub::target(&app, platform, id).await {
            Ok(target) => feed.run(target, received).await,
            Err(error) => Err(error),
        };
        app.state::<Streams>().0.lock().unwrap().remove(&stream);
        if let Err(error) = result {
            feed.say(&json!({"error": error}));
        }
    });
}

#[tauri::command]
pub fn close_device_stream(state: State<'_, Streams>, stream: String) {
    state.0.lock().unwrap().remove(&stream);
}

/// Passes on touches and keys, in order.
#[tauri::command]
pub fn send_device_input(
    state: State<'_, Streams>,
    stream: String,
    inputs: Vec<Input>,
) -> Result<(), String> {
    state
        .0
        .lock()
        .unwrap()
        .get(&stream)
        .and_then(|handle| handle.inputs.send(inputs).ok())
        .ok_or_else(|| "The device isn’t connected.".into())
}

/// Says how many frames the page took, so more can come.
#[tauri::command]
pub fn read_device_stream(state: State<'_, Streams>, stream: String, frames: usize) {
    if let Some(handle) = state.0.lock().unwrap().get(&stream) {
        // Nothing else takes away from it, so it can't go below zero.
        let unread = handle.unread.load(Ordering::SeqCst);
        handle
            .unread
            .fetch_sub(frames.min(unread), Ordering::SeqCst);
    }
}

/// A simulator starts capturing its screen when someone asks for a picture.
pub async fn wake_simulator(target: &Target) {
    let look = async {
        if let Ok(mut picture) = target.get("stream.mjpeg").await {
            let _ = picture.chunk().await;
        }
    };
    let _ = tokio::time::timeout(Duration::from_secs(2), look).await;
}

struct Feed {
    viewer: Viewer,
    unread: Arc<AtomicUsize>,
    /// Frames are left out until the next key frame.
    is_behind: bool,
    /// Frames that build on one that was left out would only draw noise.
    needs_key: bool,
    /// The last parameters sent, for an emulator.
    parameters: Vec<u8>,
}

/// Input on its way to a device. A simulator takes it in batches, and the next
/// one waits until it says it's done with the last.
#[derive(Default)]
struct Outbox {
    waiting: VecDeque<Message>,
    sent: usize,
    is_full: bool,
}

impl Outbox {
    fn next(&mut self, is_ios: bool) -> Option<Message> {
        if self.is_full {
            return None;
        }
        if is_ios && self.sent == input::IOS_BATCH {
            (self.sent, self.is_full) = (0, true);
            return Some(input::flush(BATCH_ID));
        }
        let message = self.waiting.pop_front()?;
        self.sent += 1;
        Some(message)
    }
}

impl Feed {
    fn new(viewer: Viewer, unread: Arc<AtomicUsize>) -> Self {
        Self {
            viewer,
            unread,
            is_behind: false,
            needs_key: false,
            parameters: Vec::new(),
        }
    }

    async fn run(
        &mut self,
        target: Target,
        mut inputs: mpsc::UnboundedReceiver<Vec<Input>>,
    ) -> Result<(), String> {
        let platform = target.platform;
        let is_ios = matches!(platform, Platform::Ios);
        if is_ios {
            wake_simulator(&target).await;
        }
        let mut socket = target.socket().await?;
        let mut video = None;
        if is_ios {
            video = Some(target.get("stream.avcc").await?);
        }
        let mut demuxer = Demuxer::default();
        let mut tick = tokio::time::interval(Duration::from_millis(100));
        let (mut heard, mut read) = (Instant::now(), Instant::now());
        let mut last_unread = 0;
        let mut outbox = Outbox::default();
        let mut turn = Turn::default();
        let ended = || "The device stopped sending its screen.".to_owned();
        loop {
            while let Some(message) = outbox.next(is_ios) {
                socket.send(message).await.map_err(|_| ended())?;
            }
            tokio::select! {
                batch = inputs.recv() => {
                    let Some(batch) = batch else { return Ok(()) };
                    let messages = batch.iter().flat_map(|input| input.messages(platform, turn));
                    outbox.waiting.extend(messages);
                }
                message = socket.next() => {
                    match message.ok_or_else(ended)?.map_err(|_| ended())? {
                        Message::Close(_) => return Err(ended()),
                        Message::Binary(bytes) if !is_ios => self.emulator_frame(&bytes),
                        Message::Binary(bytes) => {
                            let Some((tag, body)) = bytes.split_first() else { continue };
                            let body: Value = serde_json::from_slice(body).unwrap_or_default();
                            if *tag == 0x91 && body["requestId"] == BATCH_ID {
                                outbox.is_full = false;
                            } else if *tag == 0x82 {
                                turn = Turn::read(&body);
                                self.say(&json!({"degrees": turn.degrees()}));
                            }
                        }
                        // Its screen turned or changed size, so it starts over.
                        Message::Text(text) if !is_ios && text.contains("\"video-session\"") => {
                            self.parameters.clear();
                            socket.send(key_frame()).await.map_err(|_| ended())?;
                        }
                        _ => {}
                    }
                }
                chunk = next_chunk(&mut video) => {
                    let chunk = chunk.ok().flatten().ok_or_else(ended)?;
                    heard = Instant::now();
                    demuxer.push(&chunk);
                    while let Some(frame) = demuxer.next()? {
                        self.send(frame);
                    }
                }
                _ = tick.tick() => {
                    let unread = self.unread.load(Ordering::SeqCst);
                    if unread < last_unread || unread == 0 {
                        read = Instant::now();
                    }
                    last_unread = unread;
                    if read.elapsed() > ABANDONED {
                        // A page that is still there tries again.
                        return Err(ended());
                    }
                    let has_caught_up = self.is_behind && unread <= CAUGHT_UP;
                    if is_ios && (has_caught_up || heard.elapsed() > SILENT) {
                        // A new request begins with a key frame.
                        video = Some(target.get("stream.avcc").await?);
                        demuxer = Demuxer::default();
                        heard = Instant::now();
                        self.is_behind = false;
                    } else if has_caught_up {
                        socket.send(key_frame()).await.map_err(|_| ended())?;
                        self.is_behind = false;
                        self.parameters.clear();
                    }
                }
            }
        }
    }

    fn emulator_frame(&mut self, packet: &[u8]) {
        let Some((is_key, data)) = emulator_packet(packet) else {
            return;
        };
        if is_key
            && let Some(parameters) = parameters(data)
            && parameters != self.parameters
        {
            self.parameters = parameters.to_vec();
            self.send([&[PARAMETERS], parameters].concat());
        }
        self.send([&[if is_key { KEY } else { DELTA }], data].concat());
    }

    fn say(&self, event: &Value) {
        let _ = self
            .viewer
            .send(InvokeResponseBody::Json(event.to_string()));
    }

    /// Sends one message, unless the page can't keep up.
    fn send(&mut self, message: Vec<u8>) {
        if let Some(&kind @ (KEY | DELTA)) = message.first() {
            if self.unread.load(Ordering::SeqCst) >= MAX_UNREAD {
                self.is_behind = true;
                self.needs_key = true;
            }
            if self.is_behind || (self.needs_key && kind == DELTA) {
                return;
            }
            self.needs_key = false;
            self.unread.fetch_add(1, Ordering::SeqCst);
        }
        let _ = self.viewer.send(InvokeResponseBody::Raw(message));
    }
}

fn key_frame() -> Message {
    Message::text(r#"{"type":"reset-video","ack":false}"#)
}

async fn next_chunk(
    video: &mut Option<reqwest::Response>,
) -> reqwest::Result<Option<impl AsRef<[u8]> + use<>>> {
    match video {
        Some(video) => video.chunk().await,
        None => std::future::pending().await,
    }
}

/// Splits a simulator's stream, where each message comes after its length.
#[derive(Default)]
struct Demuxer {
    buffer: Vec<u8>,
}

impl Demuxer {
    fn push(&mut self, bytes: &impl AsRef<[u8]>) {
        self.buffer.extend_from_slice(bytes.as_ref());
    }

    fn next(&mut self) -> Result<Option<Vec<u8>>, String> {
        let Some(length) = self.buffer.first_chunk::<4>() else {
            return Ok(None);
        };
        let length = u32::from_be_bytes(*length) as usize;
        if length > LARGEST_FRAME {
            return Err("The device sent video rcode can’t read.".into());
        }
        if self.buffer.len() < 4 + length {
            return Ok(None);
        }
        let rest = self.buffer.split_off(4 + length);
        let mut frame = std::mem::replace(&mut self.buffer, rest);
        frame.drain(..4);
        Ok(Some(frame))
    }
}

/// Whether an emulator's packet is a key frame, and its H.264.
fn emulator_packet(packet: &[u8]) -> Option<(bool, &[u8])> {
    let (header, data) = packet.split_at_checked(16)?;
    (header.starts_with(b"SEMU") && header[4] == 1).then_some((header[5] & 1 != 0, data))
}

/// The sequence parameters in a key frame, which say how to decode it.
fn parameters(data: &[u8]) -> Option<&[u8]> {
    let mut starts = data
        .windows(3)
        .enumerate()
        .filter(|(_, bytes)| *bytes == [0, 0, 1])
        .map(|(at, _)| at + 3);
    let start = starts.find(|start| data.get(*start).is_some_and(|unit| unit & 0x1f == 7))?;
    let end = starts.next().map_or(data.len(), |next| next - 3);
    let unit = &data[start..end];
    // The next start code can have one more zero in front.
    Some(unit.strip_suffix(&[0]).unwrap_or(unit))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// Watches a real device while a finger moves over it.
    pub async fn watch(target: Target) {
        let platform = target.platform;
        let kinds = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&kinds);
        let viewer = Channel::new(move |body| {
            if let InvokeResponseBody::Raw(bytes) = body {
                seen.lock().unwrap().push(bytes[0]);
            }
            Ok(())
        });
        let unread = Arc::new(AtomicUsize::new(0));
        let (inputs, received) = mpsc::unbounded_channel();
        let reader = Arc::clone(&unread);
        let person = async move {
            tokio::time::sleep(Duration::from_secs(3)).await;
            for step in 0..60 {
                let phase = match step {
                    0 => "begin",
                    59 => "end",
                    _ => "move",
                };
                let x = 0.8 - 0.01 * f64::from(step);
                let input = json!({"kind": "touch", "phase": phase, "x": x, "y": 0.5});
                inputs
                    .send(vec![serde_json::from_value(input).unwrap()])
                    .unwrap();
                reader.store(0, Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(16)).await;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        };
        let mut feed = Feed::new(viewer, unread);
        let (result, ()) = tokio::join!(feed.run(target, received), person);
        result.unwrap();
        let kinds = kinds.lock().unwrap();
        let count = |kind| kinds.iter().filter(|seen| **seen == kind).count();
        println!(
            "{platform:?} sent {} key and {} other frames",
            count(KEY),
            count(DELTA)
        );
        assert!(count(KEY) > 0 && count(DELTA) > 5);
        let parameters = if matches!(platform, Platform::Ios) {
            1
        } else {
            PARAMETERS
        };
        assert!(count(parameters) > 0);
    }

    #[test]
    fn splits_messages_however_they_arrive() {
        let stream = [0, 0, 0, 3, 1, 7, 8, 0, 0, 0, 2, 2, 9];
        for size in 1..=stream.len() {
            let mut demuxer = Demuxer::default();
            let mut frames = Vec::new();
            for chunk in stream.chunks(size) {
                demuxer.push(&chunk);
                while let Some(frame) = demuxer.next().unwrap() {
                    frames.push(frame);
                }
            }
            assert_eq!(frames, [vec![1, 7, 8], vec![2, 9]]);
        }
        let mut demuxer = Demuxer::default();
        demuxer.push(&[255, 255, 255, 255, 1]);
        assert!(demuxer.next().is_err());
    }

    #[test]
    fn reads_an_emulators_packets() {
        let mut packet = b"SEMU\x01\x01".to_vec();
        packet.extend([0; 10]);
        packet.extend([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x20, 0, 0, 0, 1, 0x68, 1]);
        let (is_key, data) = emulator_packet(&packet).unwrap();
        assert!(is_key);
        assert_eq!(parameters(data), Some(&[0x67, 0x42, 0xc0, 0x20][..]));
        assert_eq!(emulator_packet(b"SEMU"), None);
        assert_eq!(parameters(&[0, 0, 1, 0x41, 5]), None);
    }

    #[test]
    fn leaves_frames_out_for_a_slow_page() {
        let sent = Arc::new(AtomicUsize::new(0));
        let count = Arc::clone(&sent);
        let viewer = Channel::new(move |_| {
            count.fetch_add(1, Ordering::SeqCst);
            Ok(())
        });
        let mut feed = Feed::new(viewer, Arc::default());
        for _ in 0..MAX_UNREAD + 10 {
            feed.send(vec![DELTA]);
        }
        assert_eq!(sent.load(Ordering::SeqCst), MAX_UNREAD);
        assert!(feed.is_behind);
        // What says how to decode always goes through.
        feed.send(vec![PARAMETERS]);
        assert_eq!(sent.load(Ordering::SeqCst), MAX_UNREAD + 1);
        // Once it caught up, frames start again with a whole one.
        feed.unread.store(0, Ordering::SeqCst);
        feed.is_behind = false;
        for kind in [DELTA, KEY, DELTA] {
            feed.send(vec![kind]);
        }
        assert_eq!(sent.load(Ordering::SeqCst), MAX_UNREAD + 3);
    }

    #[test]
    fn waits_for_a_simulator_between_batches() {
        let mut outbox = Outbox::default();
        let key = Message::text("key");
        outbox
            .waiting
            .extend(vec![key.clone(); input::IOS_BATCH + 5]);
        let sent: Vec<_> = std::iter::from_fn(|| outbox.next(true)).collect();
        assert_eq!(sent.len(), input::IOS_BATCH + 1);
        assert_eq!(sent.last(), Some(&input::flush(BATCH_ID)));
        outbox.is_full = false;
        assert_eq!(std::iter::from_fn(|| outbox.next(true)).count(), 5);
        // An emulator has no such limit.
        outbox.waiting.extend(vec![key; 300]);
        assert_eq!(std::iter::from_fn(|| outbox.next(false)).count(), 300);
    }
}
