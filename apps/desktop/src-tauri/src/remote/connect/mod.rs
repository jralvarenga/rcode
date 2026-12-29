//! T3 Connect (FR-RM-1): the T3 Code apps signed in to the person's T3 Code account
//! list this computer and reach it from anywhere, without pairing.
//!
//! T3's relay only introduces them. What they say goes through a Cloudflare
//! tunnel that `cloudflared` runs here, to a listener of its own on this
//! computer, and every app proves that it has the key its session was made for.
mod activity;
mod clerk;
mod cloudflared;
mod dpop;
mod http;
mod jose;
mod keeper;
mod link;
mod mint_keys;
mod proofs;
mod relay;
mod server;
mod sessions;
mod state;
#[cfg(all(test, unix))]
mod tests;
mod tunnel;

use super::{Remote, hub};
use crate::{
    app::{AppHandle, State},
    server::place::Lock,
};
pub use activity::ChatActivity;
use clerk::Endpoints;
pub use link::{Connect, ConnectStatus, SignIn};
pub use sessions::is_session;
use std::{sync::Arc, time::Duration};

/// How long letting the tunnel go may hold rcode when it quits.
const RELEASE_PATIENCE: Duration = Duration::from_secs(8);

/// Milliseconds since 1970.
fn now_ms() -> i64 {
    super::now()
}

async fn connect(app: &AppHandle, state: &Remote) -> Result<Arc<Connect>, String> {
    let hub = hub(app, state).await?;
    state
        .connect
        .get_or_try_init(|| async {
            let data = app.path().app_data_dir()?;
            Connect::new(
                hub,
                data.join("t3-connect.json"),
                data.join("tools/cloudflared"),
                Endpoints::default(),
            )
            .map(Arc::new)
        })
        .await
        .cloned()
}

/// The name T3 Connect's tunnel answers at on the internet, while it runs.
pub(super) async fn public_host(state: &Remote) -> Option<String> {
    let connect = state.connect.get()?;
    let hostname = super::hub::lock(&connect.tunnel)
        .as_ref()
        .map(tunnel::Tunnel::hostname)?;
    let hostname = hostname.await?;
    // Only a plain name goes into a link.
    let is_name = !hostname.is_empty()
        && hostname
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'.');
    is_name.then_some(hostname)
}

/// Goes on when it was on, once there is a page to answer apps.
pub(super) async fn resume(app: &AppHandle, state: &Remote) -> Result<(), String> {
    let connect = connect(app, state).await?;
    if !has_data(app)? {
        connect.leave_to_another(ANOTHER);
        return Ok(());
    }
    connect.resume().await
}

const ANOTHER: &str =
    "Another rcode is open with the same data. Close it, then open this one again.";

/// Two that run it would each end the other's tunnel, and write over its file.
fn has_data(app: &AppHandle) -> Result<bool, String> {
    Ok(Lock::is_ours(&app.path().app_data_dir()?))
}

/// The same as `connect`, for what changes something.
async fn own_connect(app: &AppHandle, state: &Remote) -> Result<Arc<Connect>, String> {
    if !has_data(app)? {
        return Err(ANOTHER.into());
    }
    connect(app, state).await
}

/// Ends the tunnel when rcode does. T3 keeps it for an update's restart, since
/// another takes a minute or two to be reachable.
pub async fn close(app: &AppHandle, restarts: bool) {
    let Some(connect) = app.state::<Remote>().connect.get().cloned() else {
        return;
    };
    // The tunnel is another rcode's then.
    if !has_data(app).unwrap_or(false) {
        return;
    }
    connect.release(!restarts, RELEASE_PATIENCE).await;
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn connect_status(
    app: AppHandle,
    state: State<'_, Remote>,
) -> Result<ConnectStatus, String> {
    Ok(connect(&app, &state).await?.status())
}

/// Turns T3 Connect on, or tries again. The status says where to sign in when
/// that comes first.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn turn_on_connect(
    app: AppHandle,
    state: State<'_, Remote>,
    how: SignIn,
) -> Result<ConnectStatus, String> {
    let connect = own_connect(&app, &state).await?;
    connect.turn_on(how).await?;
    Ok(connect.status())
}

/// Signs in to T3 and leaves T3 Connect as it is.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sign_in_connect(
    app: AppHandle,
    state: State<'_, Remote>,
    how: SignIn,
) -> Result<ConnectStatus, String> {
    let connect = own_connect(&app, &state).await?;
    connect.sign_in(how).await?;
    Ok(connect.status())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn cancel_connect_sign_in(
    app: AppHandle,
    state: State<'_, Remote>,
) -> Result<ConnectStatus, String> {
    let connect = connect(&app, &state).await?;
    connect.cancel_sign_in().await;
    Ok(connect.status())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn turn_off_connect(
    app: AppHandle,
    state: State<'_, Remote>,
) -> Result<ConnectStatus, String> {
    let connect = own_connect(&app, &state).await?;
    connect.turn_off().await?;
    Ok(connect.status())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sign_out_connect(
    app: AppHandle,
    state: State<'_, Remote>,
) -> Result<ConnectStatus, String> {
    let connect = own_connect(&app, &state).await?;
    connect.sign_out().await?;
    Ok(connect.status())
}

/// Turns agent activity on the phones of the account on or off. Turning it off
/// clears what they show.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn set_phone_notifications(
    app: AppHandle,
    state: State<'_, Remote>,
    on: bool,
) -> Result<ConnectStatus, String> {
    let connect = own_connect(&app, &state).await?;
    connect.set_phone_notifications(on).await?;
    Ok(connect.status())
}

/// What each chat's agent is doing, from the page that runs the chats. Only
/// the one that holds the data sends it on.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn set_phone_activity(
    app: AppHandle,
    state: State<'_, Remote>,
    chats: Vec<ChatActivity>,
) -> Result<(), String> {
    if has_data(&app)? {
        connect(&app, &state).await?.tell_activity(chats);
    }
    Ok(())
}
