//! Lets Tauri hand rcode's own types to commands and send back what they
//! answer.
use super::{
    AppHandle, State,
    ipc::{Channel, IntoBody, InvokeResponseBody, Response, Upload},
};
use std::borrow::Cow;
use tauri::{
    Manager, Runtime,
    ipc::{self, CommandArg, CommandItem, InvokeBody, InvokeError, IpcResponse},
};

fn handle<R: Runtime>(command: &CommandItem<'_, R>) -> Result<AppHandle, InvokeError> {
    command
        .message
        .webview_ref()
        .try_state::<AppHandle>()
        .map(|app| app.inner().clone())
        .ok_or_else(|| InvokeError::from("rcode is still starting."))
}

impl<'de, R: Runtime> CommandArg<'de, R> for AppHandle {
    fn from_command(command: CommandItem<'de, R>) -> Result<Self, InvokeError> {
        handle(&command)
    }
}

impl<'de, T: Send + Sync + 'static, R: Runtime> CommandArg<'de, R> for State<'de, T> {
    fn from_command(command: CommandItem<'de, R>) -> Result<Self, InvokeError> {
        Ok(handle(&command)?.state::<T>())
    }
}

impl<'de, T: IntoBody, R: Runtime> CommandArg<'de, R> for Channel<T> {
    fn from_command(command: CommandItem<'de, R>) -> Result<Self, InvokeError> {
        let channel = ipc::Channel::<ipc::InvokeResponseBody>::from_command(command)?;
        Ok(Self::new(move |body| {
            channel.send(body.into()).map_err(|error| error.to_string())
        }))
    }
}

impl<'de, R: Runtime> CommandArg<'de, R> for Upload<'de> {
    fn from_command(command: CommandItem<'de, R>) -> Result<Self, InvokeError> {
        let headers = command
            .message
            .headers()
            .iter()
            .filter_map(|(name, value)| Some((name.to_string(), value.to_str().ok()?.to_owned())))
            .collect();
        let bytes = match command.message.payload() {
            InvokeBody::Raw(bytes) => Some(Cow::Borrowed(bytes.as_slice())),
            InvokeBody::Json(_) => None,
        };
        Ok(Self { headers, bytes })
    }
}

impl From<InvokeResponseBody> for ipc::InvokeResponseBody {
    fn from(body: InvokeResponseBody) -> Self {
        match body {
            InvokeResponseBody::Json(text) => Self::Json(text),
            InvokeResponseBody::Raw(bytes) => Self::Raw(bytes),
        }
    }
}

impl IpcResponse for Response {
    fn body(self) -> tauri::Result<ipc::InvokeResponseBody> {
        Ok(ipc::InvokeResponseBody::Raw(self.0))
    }
}
