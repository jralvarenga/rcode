//! Records a tab as a video, encoded by a hidden page of the same browser.
use super::connection::Connection;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};

const RECORDER: &str = include_str!("recorder.js");
/// Largest video kept, the same as T3 Code's.
const MAX_BYTES: u64 = 50 * 1024 * 1024;
const FRAME_RATE: u32 = 30;
/// How long the agent's cursor takes to get somewhere, as in the app.
const GLIDE_MS: u32 = 700;
const PATIENCE: Duration = Duration::from_secs(20);

/// The hidden page that encodes one recording.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Encoder {
    pub session: String,
    pub target: String,
}

pub struct Video {
    pub bytes: Vec<u8>,
    pub extension: &'static str,
}

pub async fn start(browser: &Arc<Connection>, session: &str) -> Result<Encoder, String> {
    let page = json!({ "url": "about:blank", "background": true });
    let created = browser
        .call(None, "Target.createTarget", page, PATIENCE)
        .await?;
    let target = text(&created["targetId"])?;
    let attach = json!({ "targetId": target, "flatten": true });
    let attached = browser
        .call(None, "Target.attachToTarget", attach, PATIENCE)
        .await?;
    let encoder = Encoder {
        session: text(&attached["sessionId"])?,
        target,
    };
    let options = json!({ "frameRate": FRAME_RATE, "glideMs": GLIDE_MS, "maxBytes": MAX_BYTES });
    let script = RECORDER.replace("__options__", &options.to_string());
    if let Err(error) = evaluate(browser, &encoder, &script).await {
        close(browser, &encoder).await;
        return Err(error);
    }
    browser
        .frames
        .record(session, Some(encoder.session.clone()));
    Ok(encoder)
}

/// Ends a recording. There is no video when nothing was drawn meanwhile.
pub async fn stop(
    browser: &Arc<Connection>,
    session: &str,
    encoder: &Encoder,
) -> Result<Option<Video>, String> {
    browser.frames.record(session, None);
    let video = collect(browser, encoder).await;
    close(browser, encoder).await;
    video
}

async fn collect(browser: &Arc<Connection>, encoder: &Encoder) -> Result<Option<Video>, String> {
    let done = evaluate(browser, encoder, "rcodeRecorder.stop()").await?;
    let count = done["count"].as_u64().unwrap_or(0);
    let mut bytes = Vec::new();
    for index in 0..count {
        let chunk = evaluate(browser, encoder, &format!("rcodeRecorder.chunk({index})")).await?;
        let chunk = STANDARD
            .decode(chunk.as_str().unwrap_or_default())
            .map_err(|_| "The recording couldn't be read.")?;
        bytes.extend(chunk);
    }
    let is_mp4 = done["mimeType"]
        .as_str()
        .is_some_and(|kind| kind.starts_with("video/mp4"));
    Ok((!bytes.is_empty()).then_some(Video {
        bytes,
        extension: if is_mp4 { "mp4" } else { "webm" },
    }))
}

pub(super) async fn close(browser: &Arc<Connection>, encoder: &Encoder) {
    let target = json!({ "targetId": encoder.target });
    let _ = browser
        .call(None, "Target.closeTarget", target, PATIENCE)
        .await;
}

async fn evaluate(
    browser: &Arc<Connection>,
    encoder: &Encoder,
    script: &str,
) -> Result<Value, String> {
    let params = json!({ "expression": script, "awaitPromise": true, "returnByValue": true });
    let mut answer = browser
        .call(Some(&encoder.session), "Runtime.evaluate", params, PATIENCE)
        .await?;
    match answer["exceptionDetails"]["exception"]["description"].as_str() {
        Some(error) => Err(format!("The recording failed. {error}")),
        None => Ok(answer["result"]["value"].take()),
    }
}

fn text(value: &Value) -> Result<String, String> {
    value
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "The browser gave no answer.".into())
}
