//! What passes between a command and the page besides plain arguments.
use serde::Serialize;
use std::{borrow::Cow, collections::HashMap, marker::PhantomData, sync::Arc};

/// What a command answers, as JSON or as the bytes of a file.
#[derive(Clone, Debug, PartialEq)]
pub enum InvokeResponseBody {
    Json(String),
    Raw(Vec<u8>),
}

/// Bytes that reach the page as they are.
pub struct Response(pub Vec<u8>);

impl Response {
    pub fn new(bytes: Vec<u8>) -> Self {
        Self(bytes)
    }
}

/// Something that can be sent to the page.
pub trait IntoBody {
    fn into_body(self) -> Result<InvokeResponseBody, String>;
}

impl<T: Serialize> IntoBody for T {
    fn into_body(self) -> Result<InvokeResponseBody, String> {
        serde_json::to_string(&self)
            .map(InvokeResponseBody::Json)
            .map_err(|error| error.to_string())
    }
}

impl IntoBody for InvokeResponseBody {
    fn into_body(self) -> Result<InvokeResponseBody, String> {
        Ok(self)
    }
}

impl IntoBody for Response {
    fn into_body(self) -> Result<InvokeResponseBody, String> {
        Ok(InvokeResponseBody::Raw(self.0))
    }
}

type Sender = dyn Fn(InvokeResponseBody) -> Result<(), String> + Send + Sync;

/// Sends the page one thing after another, in order.
pub struct Channel<T = InvokeResponseBody> {
    send: Arc<Sender>,
    kind: PhantomData<fn(T)>,
}

impl<T> Clone for Channel<T> {
    fn clone(&self) -> Self {
        Self {
            send: Arc::clone(&self.send),
            kind: PhantomData,
        }
    }
}

impl<T: IntoBody> Channel<T> {
    pub fn new(
        send: impl Fn(InvokeResponseBody) -> Result<(), String> + Send + Sync + 'static,
    ) -> Self {
        Self {
            send: Arc::new(send),
            kind: PhantomData,
        }
    }

    /// Fails when the page is gone.
    pub fn send(&self, message: T) -> Result<(), String> {
        (self.send)(message.into_body()?)
    }
}

/// A file from the page: its bytes, and headers that say what it is.
pub struct Upload<'a> {
    pub headers: HashMap<String, String>,
    pub bytes: Option<Cow<'a, [u8]>>,
}
