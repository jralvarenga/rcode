//! Requests to T3's services. None follows a redirect, since each can carry a
//! credential, every one has a time limit, and answers are read only up to
//! 1 MiB.
use reqwest::{Client, RequestBuilder, Response, redirect};
use serde_json::Value;
use std::{sync::OnceLock, time::Duration};

pub const LARGEST_ANSWER: usize = 1024 * 1024;

pub fn client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .redirect(redirect::Policy::none())
            .connect_timeout(Duration::from_secs(10))
            .user_agent(concat!("rcode/", env!("CARGO_PKG_VERSION")))
            .build()
            .unwrap_or_default()
    })
}

/// An answer: its status, its `Retry-After` header and its JSON body, which
/// is `Null` when it isn't JSON.
pub struct Answer {
    pub status: u16,
    pub retry_after: Option<String>,
    pub body: Value,
}

/// Sends a request and reads its answer, all within `limit`. `None` means it
/// couldn't be sent, or the answer didn't come or was too long.
pub async fn send(request: RequestBuilder, limit: Duration) -> Option<Answer> {
    tokio::time::timeout(limit, async {
        let response = request
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .ok()?;
        read(response).await
    })
    .await
    .ok()
    .flatten()
}

async fn read(mut response: Response) -> Option<Answer> {
    let status = response.status().as_u16();
    let retry_after = response
        .headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    if response
        .content_length()
        .is_some_and(|length| length > LARGEST_ANSWER as u64)
    {
        return None;
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if body.len() + chunk.len() > LARGEST_ANSWER {
            return None;
        }
        body.extend_from_slice(&chunk);
    }
    Some(Answer {
        status,
        retry_after,
        body: serde_json::from_slice(&body).unwrap_or(Value::Null),
    })
}
