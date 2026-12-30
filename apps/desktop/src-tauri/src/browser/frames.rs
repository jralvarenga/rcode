//! Carries the pictures of a tab to everyone who shows it: the panel, a tab of
//! its own, the floating player, its window and a recording.
use super::connection::{Sender, lock};
use crate::app::{Channel, InvokeResponseBody, async_runtime};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

/// The browser draws the next frame only after this one is confirmed, so this
/// keeps an animated page at about 30 a second.
const PACE: Duration = Duration::from_millis(30);
const QUALITY: u32 = 80;
/// The browser can drop the last frame of a burst, so once a page is still for
/// this long it's pictured again, as T3 Code does.
const SETTLE: Duration = Duration::from_millis(200);
const CAPTURE_PATIENCE: Duration = Duration::from_secs(60);
/// Longest side of a frame, enough for a large window on a sharp screen.
const MAX_SIDE: u32 = 4096;

pub type Picture = Channel<InvokeResponseBody>;

struct Viewer {
    channel: Picture,
    /// Whether it's still drawing the last frame it got.
    is_busy: bool,
    /// The latest frame that came meanwhile. Older ones are of no use.
    next: Option<Arc<Vec<u8>>>,
}

impl Viewer {
    fn show(&mut self, frame: &Arc<Vec<u8>>) {
        if self.is_busy {
            self.next = Some(Arc::clone(frame));
        } else {
            self.is_busy = true;
            let _ = self
                .channel
                .send(InvokeResponseBody::Raw(frame.as_ref().clone()));
        }
    }
}

struct Recorder {
    /// The hidden page that encodes the video.
    session: String,
    is_busy: bool,
    /// The latest frame, and how wide the page is, that came meanwhile.
    next: Option<(String, f64)>,
}

#[derive(Default)]
struct Stream {
    viewers: HashMap<String, Viewer>,
    recorder: Option<Recorder>,
    /// What a new viewer sees until something changes in the page.
    last: Option<Arc<Vec<u8>>>,
    /// The latest frame as it came. The same one again doesn't get another
    /// still, since taking a still can itself make a frame.
    frame: String,
    /// How many frames came.
    count: u64,
}

impl Stream {
    fn is_watched(&self) -> bool {
        !self.viewers.is_empty() || self.recorder.is_some()
    }
}

pub struct Frames {
    sender: Arc<Sender>,
    /// By the session of each tab.
    streams: Mutex<HashMap<String, Stream>>,
    /// Held by session while a picture is taken. Two at once leave a page that
    /// no longer takes clicks.
    captures: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl Frames {
    pub fn new(sender: Arc<Sender>) -> Self {
        Self {
            sender,
            streams: Mutex::default(),
            captures: Mutex::default(),
        }
    }

    /// What is held while a picture of the session's page is taken.
    pub(super) fn turn(&self, session: &str) -> Arc<tokio::sync::Mutex<()>> {
        Arc::clone(lock(&self.captures).entry(session.to_owned()).or_default())
    }

    /// Takes a picture of the view once no other is being taken of it.
    pub async fn capture(&self, session: &str, params: Value) -> Result<Value, String> {
        let turn = self.turn(session);
        let _turn = turn.lock().await;
        let reply = self
            .sender
            .ask(Some(session), "Page.captureScreenshot", params);
        // While a dialog is open it only answers after that.
        tokio::time::timeout(CAPTURE_PATIENCE, reply)
            .await
            .map_err(|_| "The page didn't give a picture in time.")?
            .map_err(|_| "The browser closed.")?
    }

    fn start(&self, session: &str) {
        let params = json!({
            "format": "jpeg",
            "quality": QUALITY,
            "maxWidth": MAX_SIDE,
            "maxHeight": MAX_SIDE,
        });
        self.sender.tell(session, "Page.startScreencast", params);
    }

    pub fn watch(&self, session: &str, viewer: String, channel: Picture) {
        let mut streams = lock(&self.streams);
        let stream = streams.entry(session.to_owned()).or_default();
        let was_watched = stream.is_watched();
        let mut added = Viewer {
            channel,
            is_busy: false,
            next: None,
        };
        if let Some(last) = &stream.last {
            added.show(last);
        }
        stream.viewers.insert(viewer, added);
        if !was_watched {
            self.start(session);
        }
    }

    /// Notes that a viewer drew its frame, so it can get the next one.
    pub fn drawn(&self, viewer: &str) {
        for stream in lock(&self.streams).values_mut() {
            if let Some(viewer) = stream.viewers.get_mut(viewer) {
                viewer.is_busy = false;
                if let Some(next) = viewer.next.take() {
                    viewer.show(&next);
                }
            }
        }
    }

    pub fn leave(&self, viewer: &str) {
        self.leave_where(|name| name == viewer);
    }

    pub fn leave_where(&self, is_leaving: impl Fn(&str) -> bool) {
        lock(&self.streams).retain(|session, stream| {
            let was_watched = stream.is_watched();
            stream.viewers.retain(|name, _| !is_leaving(name));
            if was_watched && !stream.is_watched() {
                self.sender.tell(session, "Page.stopScreencast", json!({}));
                return false;
            }
            true
        });
    }

    pub fn forget_session(&self, session: &str) {
        lock(&self.streams).remove(session);
        lock(&self.captures).remove(session);
    }

    /// Sends the frames of a tab to the page that encodes them, or stops.
    pub fn record(&self, session: &str, encoder: Option<String>) {
        let mut streams = lock(&self.streams);
        let stream = streams.entry(session.to_owned()).or_default();
        let was_watched = stream.is_watched();
        stream.recorder = encoder.map(|session| Recorder {
            session,
            is_busy: false,
            next: None,
        });
        let is_watched = stream.is_watched();
        if is_watched && stream.recorder.is_some() {
            // Started again, it sends the page as it is now, even when still.
            if was_watched {
                self.sender.tell(session, "Page.stopScreencast", json!({}));
            }
            self.start(session);
        } else if !is_watched {
            if was_watched {
                self.sender.tell(session, "Page.stopScreencast", json!({}));
            }
            streams.remove(session);
        }
    }

    pub fn receive(self: &Arc<Self>, mut message: Value) {
        let Some(session) = message["sessionId"].as_str().map(str::to_owned) else {
            return;
        };
        let number = message["params"]["sessionId"].clone();
        let width = message["params"]["metadata"]["deviceWidth"]
            .as_f64()
            .unwrap_or(0.0);
        let Value::String(data) = message["params"]["data"].take() else {
            return;
        };
        let news = lock(&self.streams).get_mut(&session).and_then(|stream| {
            let is_new = stream.frame != data;
            if is_new {
                stream.frame.clone_from(&data);
                stream.count += 1;
            }
            self.show(&session, stream, data, width);
            is_new.then_some(stream.count)
        });
        if let Some(count) = news {
            let (frames, session) = (Arc::clone(self), session.clone());
            async_runtime::spawn(async move {
                tokio::time::sleep(SETTLE).await;
                frames.settle(&session, count, width).await;
            });
        }
        let sender = Arc::clone(&self.sender);
        async_runtime::spawn(async move {
            tokio::time::sleep(PACE).await;
            sender.tell(
                &session,
                "Page.screencastFrameAck",
                json!({ "sessionId": number }),
            );
        });
    }

    /// Shows a still of the page, unless a frame came after the one it's for.
    async fn settle(self: &Arc<Self>, session: &str, count: u64, width: f64) {
        let is_latest = |stream: &&mut Stream| stream.count == count;
        if lock(&self.streams)
            .get_mut(session)
            .filter(is_latest)
            .is_none()
        {
            return;
        }
        let params = json!({ "format": "jpeg", "quality": QUALITY, "optimizeForSpeed": true });
        let Ok(mut still) = self.capture(session, params).await else {
            return;
        };
        let Value::String(data) = still["data"].take() else {
            return;
        };
        if let Some(stream) = lock(&self.streams).get_mut(session).filter(is_latest) {
            self.show(session, stream, data, width);
        }
    }

    fn show(self: &Arc<Self>, session: &str, stream: &mut Stream, data: String, width: f64) {
        if let Ok(picture) = STANDARD.decode(&data) {
            let picture = Arc::new(picture);
            for viewer in stream.viewers.values_mut() {
                viewer.show(&picture);
            }
            stream.last = Some(picture);
        }
        if let Some(recorder) = &mut stream.recorder {
            if recorder.is_busy {
                recorder.next = Some((data, width));
            } else {
                recorder.is_busy = true;
                self.encode(session, recorder.session.clone(), data, width);
            }
        }
    }

    /// Hands frames to the encoder one at a time, skipping what it can't keep
    /// up with.
    fn encode(self: &Arc<Self>, session: &str, encoder: String, data: String, width: f64) {
        let (frames, session) = (Arc::clone(self), session.to_owned());
        async_runtime::spawn(async move {
            let mut frame = Some((data, width));
            while let Some((data, width)) = frame {
                let params = json!({
                    // Base64 needs no escaping.
                    "expression": format!("rcodeRecorder.frame(\"{data}\",{width})"),
                    "awaitPromise": true,
                });
                let reply = frames
                    .sender
                    .ask(Some(&encoder), "Runtime.evaluate", params);
                let _ = tokio::time::timeout(Duration::from_secs(5), reply).await;
                let mut streams = lock(&frames.streams);
                let recorder = streams
                    .get_mut(&session)
                    .and_then(|stream| stream.recorder.as_mut())
                    .filter(|recorder| recorder.session == encoder);
                frame = recorder.and_then(|recorder| {
                    let next = recorder.next.take();
                    recorder.is_busy = next.is_some();
                    next
                });
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    fn frame(data: &[u8]) -> Arc<Vec<u8>> {
        Arc::new(data.to_vec())
    }

    #[test]
    fn a_slow_viewer_skips_to_the_latest_frame() {
        let (sent, got) = mpsc::channel();
        let mut viewer = Viewer {
            channel: Channel::new(move |body| {
                if let InvokeResponseBody::Raw(bytes) = body {
                    sent.send(bytes).unwrap();
                }
                Ok(())
            }),
            is_busy: false,
            next: None,
        };
        for data in [b"1", b"2", b"3"] {
            viewer.show(&frame(data));
        }
        assert_eq!(got.try_iter().collect::<Vec<_>>(), [b"1"]);
        viewer.is_busy = false;
        let next = viewer.next.take().unwrap();
        viewer.show(&next);
        assert_eq!(got.try_iter().collect::<Vec<_>>(), [b"3"]);
    }

    #[test]
    fn nobody_watching_stops_the_pictures() {
        let written = Arc::new(Mutex::new(Vec::new()));
        struct Pipe(Arc<Mutex<Vec<u8>>>);
        impl std::io::Write for Pipe {
            fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(bytes);
                Ok(bytes.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        let frames = Frames::new(Arc::new(Sender::new(Pipe(Arc::clone(&written)))));
        let count = |method: &str| {
            let text = String::from_utf8(written.lock().unwrap().clone()).unwrap();
            text.matches(method).count()
        };
        frames.watch("s", "a".into(), Channel::new(|_| Ok(())));
        frames.watch("s", "b".into(), Channel::new(|_| Ok(())));
        assert_eq!(count("startScreencast"), 1);
        frames.leave("a");
        assert_eq!(count("stopScreencast"), 0);
        frames.leave("b");
        assert_eq!(count("stopScreencast"), 1);
    }
}
