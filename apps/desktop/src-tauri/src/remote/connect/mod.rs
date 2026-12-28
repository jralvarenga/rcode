//! T3 Connect (FR-RM-1): the T3 Code apps signed in to the person's T3 Code account
//! list this computer and reach it from anywhere, without pairing.
//!
//! T3's relay only introduces them. What they say goes through a Cloudflare
//! tunnel that `cloudflared` runs here, to a listener of its own on this
//! computer, and every app proves that it has the key its session was made for.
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
use crate::app::{AppHandle, State};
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

/// Goes on when it was on, once there is a page to answer apps.
pub(super) async fn resume(app: &AppHandle, state: &Remote) -> Result<(), String> {
    connect(app, state).await?.resume().await
}

/// Ends the tunnel when rcode does. T3 keeps it for an update's restart, since
/// another takes a minute or two to be reachable.
pub async fn close(app: &AppHandle, restarts: bool) {
    let Some(connect) = app.state::<Remote>().connect.get().cloned() else {
        return;
    };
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
    let connect = connect(&app, &state).await?;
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
    let connect = connect(&app, &state).await?;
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
    let connect = connect(&app, &state).await?;
    connect.turn_off().await?;
    Ok(connect.status())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn sign_out_connect(
    app: AppHandle,
    state: State<'_, Remote>,
) -> Result<ConnectStatus, String> {
    let connect = connect(&app, &state).await?;
    connect.sign_out().await?;
    Ok(connect.status())
}
