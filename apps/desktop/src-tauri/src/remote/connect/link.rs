//! This computer's link with a T3 Code account: turning T3 Connect on and off, the
//! sign-in, and what the relay asks. `keeper` keeps the tunnel going.
//!
//! Adapted from T3 Code's `apps/server/src/cloud/CloudLink.ts` (MIT).
use super::{
    activity::Activity,
    clerk::{self, ClerkError, DeviceGrant, Endpoints, Pkce, Tokens},
    jose, keeper,
    mint_keys::{Lookup, Refresh, normalize_issuer},
    proofs::{self, LINK_PROOF, Minted, Parties, RECOVERY_PROOF},
    relay::{Registration, Relay, RelayError},
    server,
    sessions::{App, Sessions, is_session},
    state::{Link, Saved},
    tunnel::Tunnel,
};
use crate::{
    app::async_runtime::{JoinHandle, spawn, spawn_blocking},
    private_file,
    remote::{
        hub::{Hub, lock},
        server::iso,
    },
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tokio::net::TcpListener;

/// How long an app can stay connected after its session ended.
const LOOK_FOR_ENDED: Duration = Duration::from_secs(10);
/// How long clearing the phones may hold turning something off.
const CLEAR_PATIENCE: Duration = Duration::from_secs(3);

/// How T3 Connect is doing, for Settings.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Phase {
    Off,
    /// Waits for the person, in the browser or with a code on any device.
    SigningIn {
        url: String,
        code: Option<String>,
    },
    SettingUp,
    Connecting,
    Online,
    /// Goes on trying by itself.
    Retrying {
        reason: String,
    },
    /// Needs the person. `needs_sign_in` when trying again starts with that.
    Stopped {
        reason: String,
        needs_sign_in: bool,
    },
}

/// Why something with T3 didn't work.
#[derive(Clone, Debug, PartialEq)]
pub enum Trouble {
    SignIn,
    /// The account has no room for another computer.
    Room(String),
    /// T3 no longer accepts this computer's link.
    Revoked,
    Refused(String),
    Passing {
        reason: String,
        after_ms: Option<i64>,
    },
}

impl Trouble {
    fn passing(reason: impl Into<String>) -> Self {
        Self::Passing {
            reason: reason.into(),
            after_ms: None,
        }
    }

    pub fn describe(&self) -> String {
        match self {
            Self::SignIn => "Sign in to T3 Code again.".into(),
            Self::Revoked => "T3 no longer accepts this computer’s link.".into(),
            Self::Room(reason) | Self::Refused(reason) | Self::Passing { reason, .. } => {
                reason.clone()
            }
        }
    }
}

impl From<ClerkError> for Trouble {
    fn from(error: ClerkError) -> Self {
        match error {
            ClerkError::SignInAgain => Self::SignIn,
            error => Self::passing(error.describe()),
        }
    }
}

impl From<RelayError> for Trouble {
    /// For what is asked with the person's sign-in.
    fn from(error: RelayError) -> Self {
        let reason = error.describe();
        match error {
            RelayError::Unauthorized => Self::SignIn,
            RelayError::Forbidden {
                max_tunnels: Some(_),
            } => Self::Room(reason),
            RelayError::Forbidden { max_tunnels: None } | RelayError::Rejected => {
                Self::Refused(reason)
            }
            RelayError::Unavailable { retry_after_ms } => Self::Passing {
                reason,
                after_ms: retry_after_ms,
            },
        }
    }
}

/// For what is asked with the link's own credential.
fn with_credential(error: RelayError) -> Trouble {
    match error {
        RelayError::Unauthorized => Trouble::Revoked,
        error => error.into(),
    }
}

/// Why the relay gets no answer.
#[derive(Debug, PartialEq, Eq)]
pub enum Unanswered {
    Refused,
    Replayed,
    NotNow,
}

/// How to sign in.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SignIn {
    /// In this computer's browser.
    Browser,
    /// With a code on any device, for a computer without a screen.
    Code,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectStatus {
    pub is_on: bool,
    /// Whom the sign-in is for.
    pub account: Option<String>,
    pub phase: Phase,
    pub apps: Vec<App>,
    /// Whether agent activity goes to the phones of the account.
    pub phone_notifications: bool,
    /// Where T3's relay takes requests to workflows' webhooks, while there is
    /// a tunnel.
    pub hook_base: Option<String>,
}

struct Running {
    listener: JoinHandle<()>,
    keeper: JoinHandle<()>,
    /// Closes the connections of sessions that end.
    guard: JoinHandle<()>,
}

struct Signing {
    is_canceled: Arc<AtomicBool>,
    task: JoinHandle<()>,
}

/// Where the relay takes a hook's requests, as T3 Code's `relayHookBaseUrl`
/// (MIT) makes it: the tunnel's name ends with its endpoint key.
pub fn hook_base(relay: &str, tunnel_name: &str) -> Option<String> {
    let key = tunnel_name.rsplit('-').next()?;
    let is_key = key.len() == 16
        && key
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte));
    let relay = relay.trim_end_matches('/');
    (is_key && !relay.is_empty()).then(|| format!("{relay}/v1/hooks/{key}"))
}

pub struct Connect {
    pub hub: Arc<Hub>,
    pub endpoints: Endpoints,
    path: PathBuf,
    /// Where a downloaded `cloudflared` goes.
    pub tools: PathBuf,
    saved: Mutex<Saved>,
    /// Whether the file is behind `saved`, because it couldn't be written.
    is_behind: AtomicBool,
    sessions: Mutex<Sessions>,
    phase: Mutex<Phase>,
    pub tunnel: Mutex<Option<Tunnel>>,
    running: Mutex<Option<Running>>,
    signing: Mutex<Option<Signing>>,
    /// Whether T3 Connect turns on once the person signed in. A sign-in that
    /// didn't work leaves it for the next one.
    turns_on: AtomicBool,
    /// Turning it on and off, one at a time.
    switch: tokio::sync::Mutex<()>,
    /// Renewing the sign-in, one at a time, since its token works once.
    renewal: tokio::sync::Mutex<()>,
    refresh: tokio::sync::Mutex<Refresh>,
    pub activity: Activity,
}

impl Connect {
    pub fn new(
        hub: Arc<Hub>,
        path: PathBuf,
        tools: PathBuf,
        endpoints: Endpoints,
    ) -> Result<Self, String> {
        Ok(Self {
            hub,
            endpoints,
            saved: Mutex::new(private_file::read(&path)?.unwrap_or_default()),
            is_behind: AtomicBool::new(false),
            path,
            tools,
            sessions: Mutex::default(),
            phase: Mutex::new(Phase::Off),
            tunnel: Mutex::default(),
            running: Mutex::default(),
            signing: Mutex::default(),
            turns_on: AtomicBool::new(false),
            switch: tokio::sync::Mutex::default(),
            renewal: tokio::sync::Mutex::default(),
            refresh: tokio::sync::Mutex::default(),
            activity: Activity::default(),
        })
    }

    /// The tunnel's name on the internet, while there is one.
    pub async fn public_host(&self) -> Option<String> {
        let host = lock(&self.tunnel).as_ref().map(Tunnel::public_host);
        host?.await
    }

    pub fn sessions<T>(&self, work: impl FnOnce(&mut Sessions) -> T) -> T {
        work(&mut lock(&self.sessions))
    }

    pub fn saved(&self) -> Saved {
        lock(&self.saved).clone()
    }

    /// Changes what is kept. It stays changed when it can't be saved, since a
    /// sign-in or a tunnel that was replaced no longer works, and each later
    /// change tries to save it again.
    pub fn change<T>(&self, work: impl FnOnce(&mut Saved) -> T) -> Result<T, String> {
        let mut saved = lock(&self.saved);
        let before = saved.clone();
        let result = work(&mut saved);
        if *saved != before || self.is_behind.load(Ordering::Relaxed) {
            let written = private_file::write(&self.path, &*saved);
            self.is_behind.store(written.is_err(), Ordering::Relaxed);
            written?;
        }
        Ok(result)
    }

    /// The same for what nobody waits for.
    pub fn keep(&self, work: impl FnOnce(&mut Saved)) {
        if let Err(message) = self.change(work) {
            eprintln!("rcode couldn't save T3 Connect's state: {message}");
        }
    }

    pub fn set_phase(&self, phase: Phase) {
        let mut current = lock(&self.phase);
        if *current != phase {
            *current = phase;
            drop(current);
            self.hub.changed();
        }
    }

    pub fn status(&self) -> ConnectStatus {
        let (is_on, account, phone_notifications, hook_base) = {
            let saved = lock(&self.saved);
            let tunnel = saved.link.as_ref().and_then(|link| link.runtime.as_ref());
            let hook_base = tunnel
                .and_then(|runtime| runtime.tunnel_name.as_deref())
                .filter(|_| saved.is_wanted)
                .and_then(|name| hook_base(&self.endpoints.relay, name));
            let account = saved.tokens.as_ref().map(|tokens| {
                let name = tokens.identity.clone();
                name.unwrap_or_else(|| "T3 Code account".into())
            });
            (
                saved.is_wanted,
                account,
                saved.is_wanted && saved.phone_notifications,
                hook_base,
            )
        };
        let connected = self.hub.connected_devices();
        ConnectStatus {
            is_on,
            account,
            phase: lock(&self.phase).clone(),
            apps: self.sessions(|sessions| sessions.apps(&connected, super::now_ms())),
            phone_notifications,
            hook_base,
        }
    }

    pub(super) fn environment_id(&self) -> String {
        self.hub
            .access(|access| access.saved.environment_id.clone())
    }

    fn relay(&self) -> Relay<'_> {
        Relay {
            url: &self.endpoints.relay,
        }
    }

    // Turning it on and off.

    /// Goes on with what was on when rcode closed.
    pub async fn resume(self: &Arc<Self>) -> Result<(), String> {
        let _turn = self.switch.lock().await;
        if lock(&self.saved).is_wanted {
            self.start().await?;
        }
        Ok(())
    }

    /// Says that another rcode runs it, when it's on.
    pub fn leave_to_another(&self, reason: &str) {
        if lock(&self.saved).is_wanted {
            self.stopped(reason.into(), false);
        }
    }

    fn stopped(&self, reason: String, needs_sign_in: bool) {
        self.set_phase(Phase::Stopped {
            reason,
            needs_sign_in,
        });
    }

    /// Turns it on, signing in first when that is needed. Also tries again
    /// after it stopped. One that runs goes on, along with its apps.
    pub async fn turn_on(self: &Arc<Self>, how: SignIn) -> Result<(), String> {
        let _turn = self.switch.lock().await;
        let phase = lock(&self.phase).clone();
        let is_running = lock(&self.running).is_some();
        if is_running && !matches!(phase, Phase::Stopped { .. }) {
            return Ok(());
        }
        if self.shows_code(how) {
            self.turns_on.store(true, Ordering::Relaxed);
            return Ok(());
        }
        self.stop_signing();
        self.stop().await;
        let needs_sign_in = self.change(|saved| {
            let mut needs_sign_in = false;
            if let Phase::Stopped {
                needs_sign_in: is_asked,
                ..
            } = phase
            {
                needs_sign_in = is_asked;
                // What T3 refused isn't tried again as it is.
                saved.link = None;
            }
            let has_tunnel = saved
                .link
                .as_ref()
                .is_some_and(|link| link.runtime.is_some());
            needs_sign_in |= saved.tokens.is_none() && !has_tunnel;
            if !needs_sign_in {
                saved.is_wanted = true;
            }
            needs_sign_in
        });
        let needs_sign_in = needs_sign_in.inspect_err(|reason| {
            // It no longer runs, whatever it said before.
            self.stopped(reason.clone(), false);
        })?;
        if needs_sign_in {
            self.start_sign_in(how, true).await
        } else {
            self.start().await
        }
    }

    /// Signs in without turning T3 Connect on, since that lets apps in from
    /// anywhere. A sign-in that is under way, or one T3 Connect waits for,
    /// still turns it on.
    pub async fn sign_in(self: &Arc<Self>, how: SignIn) -> Result<(), String> {
        let _turn = self.switch.lock().await;
        if self.shows_code(how) {
            return Ok(());
        }
        self.stop_signing();
        let is_wanted = lock(&self.saved).is_wanted;
        if is_wanted {
            self.stop().await;
            // What T3 refused isn't tried again as it is.
            self.change(|saved| saved.link = None)
                .inspect_err(|reason| self.stopped(reason.clone(), true))?;
        }
        let turns_on = is_wanted || self.turns_on.load(Ordering::Relaxed);
        self.start_sign_in(how, turns_on).await
    }

    /// Stops waiting for the person to sign in.
    pub async fn cancel_sign_in(&self) {
        let _turn = self.switch.lock().await;
        self.stop_signing();
        self.turns_on.store(false, Ordering::Relaxed);
        let is_signing_in = matches!(*lock(&self.phase), Phase::SigningIn { .. });
        if is_signing_in {
            let is_wanted = lock(&self.saved).is_wanted;
            self.set_phase(if is_wanted {
                // It was on, and only waited for another sign-in.
                Phase::Stopped {
                    reason: Trouble::SignIn.describe(),
                    needs_sign_in: true,
                }
            } else {
                Phase::Off
            });
        }
    }

    /// Sends agent activity to the phones of the account, or stops and clears
    /// what they show. Only while T3 Connect is on.
    pub async fn set_phone_notifications(self: &Arc<Self>, on: bool) -> Result<(), String> {
        let _turn = self.switch.lock().await;
        if on && !lock(&self.saved).is_wanted {
            return Err("Turn on T3 Connect first.".into());
        }
        let changed = self.change(|saved| saved.phone_notifications = on);
        self.hub.changed();
        changed?;
        if on {
            self.activity.restart(super::now_ms());
        } else {
            self.clear_activity(CLEAR_PATIENCE).await;
        }
        Ok(())
    }

    /// Turns it off and takes this computer out of the account.
    pub async fn turn_off(self: &Arc<Self>) -> Result<(), String> {
        let _turn = self.switch.lock().await;
        self.unlink().await
    }

    /// Turns it off and forgets the sign-in.
    pub async fn sign_out(self: &Arc<Self>) -> Result<(), String> {
        let _turn = self.switch.lock().await;
        let unlinked = self.unlink().await;
        // One that is being renewed would come back.
        let _renewal = self.renewal.lock().await;
        let forgotten = self.change(|saved| saved.tokens = None);
        self.hub.changed();
        match (unlinked, forgotten) {
            // Saving fails the same way for both.
            (Err(first), Err(second)) if !first.contains(&second) => {
                Err(format!("{first} {second}"))
            }
            (unlinked, forgotten) => unlinked.and(forgotten),
        }
    }

    async fn unlink(self: &Arc<Self>) -> Result<(), String> {
        self.stop_signing();
        self.turns_on.store(false, Ordering::Relaxed);
        // While the link still works. Phones stop with T3 Connect.
        let was_sending = lock(&self.saved).phone_notifications;
        self.keep(|saved| saved.phone_notifications = false);
        if was_sending {
            self.clear_activity(CLEAR_PATIENCE).await;
        }
        // The link can have been made just before this stopped it.
        let was_running = self.stop().await;
        let mut link = None;
        let saved = self
            .change(|saved| {
                saved.is_wanted = false;
                link = saved.link.take();
                // The relay shows nothing of a link that is gone.
                saved.phone_rows.clear();
            })
            .map_err(|message| {
                format!("T3 Connect is off, but that couldn’t be saved, so it can turn on again when rcode opens. {message}")
            });
        self.set_phase(Phase::Off);
        if link.is_none() && !was_running {
            return saved;
        }
        let told = async {
            let token = self.access_token().await?;
            let environment = self.environment_id();
            self.relay().unlink(&token, &environment).await?;
            Ok::<_, Trouble>(())
        };
        let told = told.await.map_err(|trouble| {
            format!(
                "T3 Connect is off here, but T3 may still list this computer. You can remove it in T3 Code’s app. {}",
                trouble.describe()
            )
        });
        match (saved, told) {
            (Err(first), Err(second)) => Err(format!("{first} {second}")),
            (saved, told) => saved.and(told),
        }
    }

    /// Stops for good, as rcode ends. `lets_go` gives the tunnel back while
    /// rcode is closed, since T3 counts it, and the next launch links again.
    pub async fn release(self: &Arc<Self>, lets_go: bool, limit: Duration) {
        let work = async {
            let _turn = self.switch.lock().await;
            self.stop_signing();
            self.stop().await;
            // The last chance to save what couldn't be.
            self.keep(|_| ());
            let saved = self.saved();
            let runtime = saved.link.and_then(|link| link.runtime);
            if !lets_go || !saved.is_wanted || saved.tokens.is_none() || runtime.is_none() {
                return;
            }
            let Ok(token) = self.access_token().await else {
                return;
            };
            let environment = self.environment_id();
            let released = self.relay().release(&token, &environment, limit).await;
            if released != Ok(true) {
                return;
            }
            self.keep(|saved| {
                if let Some(link) = &mut saved.link
                    && link.runtime == runtime
                {
                    link.runtime = None;
                    link.confirmed_port = None;
                }
            });
        };
        // What isn't let go is used again by the next launch.
        let _ = tokio::time::timeout(limit, work).await;
    }

    /// Runs it, or says why it can't.
    async fn start(self: &Arc<Self>) -> Result<(), String> {
        if lock(&self.running).is_some() {
            return Ok(());
        }
        self.listen()
            .await
            .inspect_err(|reason| self.stopped(reason.clone(), false))
    }

    async fn listen(self: &Arc<Self>) -> Result<(), String> {
        let bind = |port: u16| TcpListener::bind((Ipv4Addr::LOCALHOST, port));
        let wanted = lock(&self.saved).port.unwrap_or(0);
        let listener = match bind(wanted).await {
            Ok(listener) => listener,
            Err(_) => bind(0)
                .await
                .map_err(|error| format!("rcode can’t listen for T3 Connect: {error}"))?,
        };
        let port = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        self.change(|saved| {
            saved.make_key()?;
            saved.port = Some(port);
            Ok::<_, String>(())
        })??;
        self.set_phase(Phase::SettingUp);
        let router =
            server::router(self.clone()).into_make_service_with_connect_info::<SocketAddr>();
        let listener = spawn(async move {
            if let Err(error) = axum::serve(listener, router).await {
                eprintln!("rcode stopped listening for T3 Connect: {error}");
            }
        });
        let keeper = spawn(keeper::keep(self.clone(), port));
        let this = self.clone();
        let guard = spawn(async move {
            loop {
                tokio::time::sleep(LOOK_FOR_ENDED).await;
                this.close_ended(super::now_ms());
            }
        });
        *lock(&self.running) = Some(Running {
            listener,
            keeper,
            guard,
        });
        Ok(())
    }

    /// Closes the connections of apps whose sessions ended. One that renewed
    /// its session in time keeps its socket.
    pub fn close_ended(&self, now: i64) {
        let has_ended = self.sessions(|sessions| sessions.forget_ended(now));
        self.hub.disconnect_all(|device| {
            is_session(device) && !self.sessions(|sessions| sessions.allows(device, now))
        });
        if has_ended {
            self.hub.changed();
        }
    }

    /// Ends the tunnel and everyone who came through it. Says whether it ran.
    async fn stop(&self) -> bool {
        let running = lock(&self.running).take();
        let was_running = running.is_some();
        if let Some(running) = running {
            running.keeper.abort();
            // Until it's gone it could still start a tunnel.
            let _ = running.keeper.await;
            running.listener.abort();
            running.guard.abort();
        }
        let tunnel = lock(&self.tunnel).take();
        // Forgotten first, so none gets in between.
        self.sessions(Sessions::clear);
        self.hub.disconnect_all(is_session);
        if let Some(tunnel) = tunnel {
            tunnel.stop().await;
        }
        was_running
    }

    // Signing in.

    /// Whether the person already has a code to sign in with, which another
    /// one would make useless.
    fn shows_code(&self, how: SignIn) -> bool {
        how == SignIn::Code
            && lock(&self.signing).is_some()
            && matches!(*lock(&self.phase), Phase::SigningIn { code: Some(_), .. })
    }

    async fn start_sign_in(self: &Arc<Self>, how: SignIn, turns_on: bool) -> Result<(), String> {
        self.turns_on.store(turns_on, Ordering::Relaxed);
        let is_canceled = Arc::new(AtomicBool::new(false));
        let work = match how {
            SignIn::Browser => self.open_browser(is_canceled.clone()).await,
            SignIn::Code => self.show_code(is_canceled.clone()).await,
        };
        match work {
            Ok(task) => {
                *lock(&self.signing) = Some(Signing { is_canceled, task });
                Ok(())
            }
            Err(reason) => {
                // An earlier sign-in was stopped for this one.
                if turns_on {
                    self.stopped(reason.clone(), true);
                } else {
                    self.set_phase(Phase::Off);
                }
                Err(reason)
            }
        }
    }

    async fn open_browser(
        self: &Arc<Self>,
        is_canceled: Arc<AtomicBool>,
    ) -> Result<JoinHandle<()>, String> {
        let pkce = Pkce::new(&self.endpoints)?;
        let mut listener = clerk::listen(&self.endpoints);
        // One that was just canceled takes a moment to let the port go.
        for _ in 0..10 {
            if listener.is_ok() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
            listener = clerk::listen(&self.endpoints);
        }
        let listener = listener.map_err(|error| error.describe())?;
        self.set_phase(Phase::SigningIn {
            url: pkce.url.clone(),
            code: None,
        });
        let this = self.clone();
        Ok(spawn(async move {
            let canceled = is_canceled.clone();
            let state = pkce.state.clone();
            let code = spawn_blocking(move || clerk::wait(&listener, &state, &canceled)).await;
            let tokens = match code {
                Ok(Ok(code)) => clerk::exchange(&this.endpoints, &code, &pkce.verifier).await,
                Ok(Err(error)) => Err(error),
                Err(_) => Err(ClerkError::Unavailable),
            };
            this.signed_in(tokens, &is_canceled).await;
        }))
    }

    async fn show_code(
        self: &Arc<Self>,
        is_canceled: Arc<AtomicBool>,
    ) -> Result<JoinHandle<()>, String> {
        let grant: DeviceGrant = clerk::start_device_grant(&self.endpoints)
            .await
            .map_err(|error| error.describe())?;
        let address = grant.verification_uri_complete.as_ref();
        self.set_phase(Phase::SigningIn {
            url: address.unwrap_or(&grant.verification_uri).clone(),
            code: Some(grant.user_code.clone()),
        });
        let this = self.clone();
        Ok(spawn(async move {
            let tokens = clerk::finish_device_grant(&this.endpoints, &grant, &is_canceled).await;
            this.signed_in(tokens, &is_canceled).await;
        }))
    }

    async fn signed_in(
        self: &Arc<Self>,
        tokens: Result<Tokens, ClerkError>,
        canceled: &AtomicBool,
    ) {
        let _turn = self.switch.lock().await;
        if canceled.load(Ordering::Relaxed) {
            return;
        }
        // So nothing cancels it from here on.
        lock(&self.signing).take();
        let tokens = match tokens {
            Ok(tokens) => tokens,
            Err(error) => return self.stopped(error.describe().to_owned(), true),
        };
        let turns_on = self.turns_on.swap(false, Ordering::Relaxed);
        let kept = self.change(|saved| {
            saved.tokens = Some(tokens);
            saved.is_wanted |= turns_on;
        });
        if let Err(reason) = kept {
            self.stopped(reason, !turns_on);
        } else if turns_on {
            // It says so itself when it can't.
            let _ = self.start().await;
        } else {
            self.set_phase(Phase::Off);
        }
    }

    fn stop_signing(&self) {
        if let Some(signing) = lock(&self.signing).take() {
            signing.is_canceled.store(true, Ordering::Relaxed);
            signing.task.abort();
        }
    }

    /// The person's token, renewed when it's about to end. Renewing goes on by
    /// itself, because a new refresh token that isn't kept ends the sign-in.
    async fn access_token(self: &Arc<Self>) -> Result<String, ClerkError> {
        let this = self.clone();
        spawn(async move { this.renew().await })
            .await
            .unwrap_or(Err(ClerkError::Unavailable))
    }

    async fn renew(&self) -> Result<String, ClerkError> {
        let _renewal = self.renewal.lock().await;
        let tokens = lock(&self.saved)
            .tokens
            .clone()
            .ok_or(ClerkError::SignInAgain)?;
        if !tokens.needs_renewal(super::now_ms()) {
            return Ok(tokens.access_token);
        }
        let renewed = clerk::renew(&self.endpoints, &tokens).await?;
        let token = renewed.access_token.clone();
        self.keep(|saved| {
            // Someone else may have signed in meanwhile.
            if saved.tokens.as_ref() == Some(&tokens) {
                saved.tokens = Some(renewed);
            }
        });
        Ok(token)
    }

    // The link and its tunnel.

    fn origin(port: u16) -> Value {
        json!({ "localHttpHost": "127.0.0.1", "localHttpPort": port })
    }

    /// Links this computer to the account, with a tunnel to `port`.
    pub async fn make_link(self: &Arc<Self>, port: u16) -> Result<(), Trouble> {
        let token = self.access_token().await?;
        let challenge = self.relay().challenge(&token).await?;
        let proof = self
            .link_proof(&challenge, port)
            .map_err(Trouble::Refused)?;
        let linked = self.relay().link(&token, &proof).await?;
        let is_usable = linked.environment_id == self.environment_id()
            && jose::RelayKey::from_pem(&linked.cloud_mint_public_key).is_some()
            && linked
                .endpoint_runtime
                .as_ref()
                .is_some_and(|runtime| runtime.provider_kind == "cloudflare_tunnel");
        if !is_usable {
            return Err(Trouble::Refused(
                "T3 linked this computer in a way this version of rcode can’t use.".into(),
            ));
        }
        let link = Link::new(linked, port);
        let is_another = lock(&self.saved)
            .link
            .as_ref()
            .is_some_and(|old| old.user_id != link.user_id);
        self.keep(|saved| saved.link = Some(link));
        if is_another {
            self.sessions(Sessions::clear);
            self.hub.disconnect_all(is_session);
        }
        *self.refresh.lock().await = Refresh::default();
        Ok(())
    }

    fn link_proof(&self, challenge: &str, port: u16) -> Result<String, String> {
        let key = lock(&self.saved).make_key()?;
        let environment = self.environment_id();
        // The relay's own clock, when this computer's is off.
        let issued_at = challenge
            .split('.')
            .nth(1)
            .and_then(jose::decode)
            .and_then(|claims| serde_json::from_slice::<Value>(&claims).ok())
            .and_then(|claims| claims["iat"].as_i64())
            .filter(|at| *at > 0)
            .unwrap_or_else(|| super::now_ms().div_euclid(1000));
        Ok(key.sign(
            LINK_PROOF,
            &json!({
                "iss": format!("t3-env:{environment}"),
                "aud": normalize_issuer(&self.endpoints.relay),
                "sub": environment,
                "jti": jose::uuid()?,
                "iat": issued_at,
                "exp": issued_at + 5 * 60,
                "challenge": challenge,
                "descriptor": self.hub.descriptor(),
                "environmentId": environment,
                "environmentPublicKey": key.public_pem()?,
                "endpoint": {
                    "httpBaseUrl": format!("http://127.0.0.1:{port}"),
                    "wsBaseUrl": format!("ws://127.0.0.1:{port}"),
                    "providerKind": "cloudflare_tunnel",
                },
                "origin": Self::origin(port),
                "scopes": ["agent_activity_notifications", "managed_tunnels"],
                "mintKeyAlgorithms": ["EdDSA"],
            }),
        ))
    }

    /// A signed request about the tunnel. The proof repeats what is asked.
    fn tunnel_request(&self, link: &Link, mut asked: Value) -> Result<Value, Trouble> {
        let sign = || {
            let key = lock(&self.saved).make_key()?;
            let environment = self.environment_id();
            let now = super::now_ms().div_euclid(1000);
            let mut claims = json!({
                "iss": format!("t3-env:{environment}"),
                "aud": normalize_issuer(&link.issuer),
                "sub": environment,
                "jti": jose::uuid()?,
                "iat": now,
                "exp": now + 60,
                "environmentId": environment,
                "cloudUserId": link.user_id,
            });
            for (name, value) in asked.as_object().into_iter().flatten() {
                claims[name] = value.clone();
            }
            Ok::<_, String>(key.sign(RECOVERY_PROOF, &claims))
        };
        let proof = sign().map_err(Trouble::Refused)?;
        if let Some(asked) = asked.as_object_mut() {
            // Only the proof says what it's for.
            asked.remove("action");
            asked.insert("cloudUserId".into(), link.user_id.clone().into());
            asked.insert("proof".into(), proof.into());
        }
        Ok(asked)
    }

    /// Has the relay send the tunnel to `port`, making the link or the tunnel
    /// again when it has to. Says whether it had to recover the tunnel.
    pub async fn confirm(self: &Arc<Self>, port: u16) -> Result<bool, Trouble> {
        let link = lock(&self.saved).link.clone();
        let Some(link) = link.filter(|link| link.runtime.is_some()) else {
            return self.make_link(port).await.map(|()| false);
        };
        let confirmed = match self.register(&link, port).await {
            Ok(Registration::Ready) => {
                self.keep(|saved| {
                    if let Some(current) = &mut saved.link
                        && current.credential == link.credential
                        && current.runtime == link.runtime
                    {
                        current.confirmed_port = Some(port);
                    }
                });
                Ok(false)
            }
            Ok(Registration::RecoveryRequired) => self.recover(port).await.map(|()| true),
            Err(trouble) => Err(trouble),
        };
        match confirmed {
            // The relay forgot it, so it's made from the start, once.
            Err(Trouble::Refused(_)) if lock(&self.saved).tokens.is_some() => {
                self.make_link(port).await.map(|()| false)
            }
            confirmed => confirmed,
        }
    }

    async fn register(&self, link: &Link, port: u16) -> Result<Registration, Trouble> {
        let tunnel = link.runtime.as_ref().and_then(|one| one.tunnel_id.as_ref());
        let Some(tunnel) = tunnel else {
            return Ok(Registration::RecoveryRequired);
        };
        let body = self.tunnel_request(
            link,
            json!({ "action": "register", "tunnelId": tunnel, "origin": Self::origin(port) }),
        )?;
        self.relay()
            .register(&link.credential, &self.environment_id(), body)
            .await
            .map_err(with_credential)
    }

    /// Gets another tunnel from the relay.
    pub async fn recover(&self, port: u16) -> Result<(), Trouble> {
        let link = lock(&self.saved).link.clone();
        let link = link.ok_or(Trouble::Revoked)?;
        let body = self.tunnel_request(
            &link,
            json!({ "action": "recover", "origin": Self::origin(port) }),
        )?;
        let (_, runtime) = self
            .relay()
            .recover(&link.credential, &self.environment_id(), body)
            .await
            .map_err(with_credential)?;
        if runtime.provider_kind != "cloudflare_tunnel" {
            return Err(Trouble::Refused(
                "T3 gave this computer a tunnel this version of rcode can’t use.".into(),
            ));
        }
        self.keep(|saved| {
            // The link can have been replaced meanwhile.
            if let Some(current) = &mut saved.link
                && current.credential == link.credential
                && current.runtime == link.runtime
            {
                current.runtime = Some(runtime);
                current.confirmed_port = Some(port);
            }
        });
        Ok(())
    }

    // What the relay asks.

    /// Checks a request of the relay and uses it up.
    pub async fn check(self: &Arc<Self>, token: &str, typ: &str) -> Result<Value, Unanswered> {
        let link = lock(&self.saved).link.clone();
        let mut link = link.ok_or(Unanswered::NotNow)?;
        let header = jose::header(token).ok_or(Unanswered::Refused)?;
        let find = |link: &Link| {
            let keys = link.keys().ok_or(Unanswered::NotNow)?;
            Ok(keys.lookup(header["kid"].as_str()))
        };
        let mut found = find(&link)?;
        if found == Lookup::Unknown {
            // The relay may have moved to a key this computer hasn't seen.
            self.refresh_keys(false).await;
            let now = lock(&self.saved).link.clone();
            link = now.ok_or(Unanswered::NotNow)?;
            found = find(&link)?;
        }
        let key = match found {
            Lookup::Found(key) => key,
            Lookup::Unknown => return Err(Unanswered::NotNow),
            Lookup::Refused => return Err(Unanswered::Refused),
        };
        let environment = self.environment_id();
        let now = super::now_ms();
        let claims = proofs::check(
            token,
            &key,
            typ,
            &Self::parties(&link, &environment),
            now.div_euclid(1000),
        )
        .ok_or(Unanswered::Refused)?;
        let marks = proofs::request_marks(typ, &claims);
        let taken = self.change(|saved| {
            // Turned off or linked again while this was checked.
            let is_same = saved
                .link
                .as_ref()
                .is_some_and(|current| current.credential == link.credential);
            is_same.then(|| saved.marks.take(&marks, now))
        });
        match taken {
            Ok(Some(true)) => {}
            Ok(Some(false)) => return Err(Unanswered::Replayed),
            Ok(None) => return Err(Unanswered::NotNow),
            Err(message) => {
                eprintln!("rcode couldn't note a request of T3's relay: {message}");
                return Err(Unanswered::NotNow);
            }
        }
        let this = self.clone();
        spawn(async move { this.keep_keys_fresh().await });
        Ok(claims)
    }

    fn parties<'a>(link: &'a Link, environment: &'a str) -> Parties<'a> {
        Parties {
            environment_id: environment,
            cloud_user_id: &link.user_id,
            issuer: &link.issuer,
        }
    }

    pub fn answer_health(&self, claims: &Value) -> Result<Value, Unanswered> {
        let saved = self.saved();
        let (Some(link), Some(key)) = (&saved.link, saved.key()) else {
            return Err(Unanswered::NotNow);
        };
        let now = super::now_ms();
        let environment = self.environment_id();
        proofs::health_answer(
            &key,
            &Self::parties(link, &environment),
            claims["nonce"].as_str().unwrap_or_default(),
            &self.hub.descriptor(),
            &iso(now),
            now.div_euclid(1000),
        )
        .map_err(|_| Unanswered::NotNow)
    }

    /// Makes a credential for the app the relay asks for.
    pub fn answer_mint(&self, claims: &Value) -> Result<Value, Unanswered> {
        let saved = self.saved();
        let (Some(link), Some(key)) = (&saved.link, saved.key()) else {
            return Err(Unanswered::NotNow);
        };
        let now = super::now_ms();
        let environment = self.environment_id();
        let thumbprint = claims["clientProofKeyThumbprint"]
            .as_str()
            .ok_or(Unanswered::Refused)?;
        let (credential, expires_at) = self
            .sessions(|sessions| sessions.issue(thumbprint, now))
            .map_err(|_| Unanswered::NotNow)?;
        proofs::mint_answer(
            &key,
            &Self::parties(link, &environment),
            &Minted {
                credential: &credential,
                thumbprint,
                nonce: claims["nonce"].as_str().unwrap_or_default(),
                expires_at_ms: expires_at,
                expires_at: &iso(expires_at),
            },
            now.div_euclid(1000),
        )
        .map_err(|_| Unanswered::NotNow)
    }

    /// Asks the relay for keys it has moved to, unless it was just asked.
    async fn refresh_keys(&self, is_daily: bool) {
        let mut refresh = self.refresh.lock().await;
        let now = super::now_ms();
        if !refresh.can_try(now) || (is_daily && !refresh.is_stale(now)) {
            return;
        }
        let link = lock(&self.saved).link.clone();
        let Some((link, keys)) = link.and_then(|link| link.keys().map(|keys| (link, keys))) else {
            return;
        };
        match self.relay().mint_keys(keys.generation).await {
            Ok(manifests) => {
                refresh.succeeded(super::now_ms());
                self.follow(&link, &manifests);
            }
            Err(_) => refresh.failed(super::now_ms()),
        }
    }

    fn follow(&self, link: &Link, manifests: &[Value]) {
        if manifests.is_empty() {
            return;
        }
        self.keep(|saved| {
            if let Some(current) = &mut saved.link
                && current.credential == link.credential
                && let Some(keys) = current.keys()
            {
                current.mint_keys = Some(keys.follow(&current.issuer, manifests));
            }
        });
    }

    /// Looks for new keys once a day, and tells the relay which ones this
    /// computer can check while it moves from one to another.
    async fn keep_keys_fresh(&self) {
        self.refresh_keys(true).await;
        let mut refresh = self.refresh.lock().await;
        let now = super::now_ms();
        let link = lock(&self.saved).link.clone();
        let Some((link, keys)) = link.and_then(|link| link.keys().map(|keys| (link, keys))) else {
            return;
        };
        if keys.usable_count() < 2 || now < refresh.readiness_at {
            return;
        }
        refresh.readiness_at = now + super::mint_keys::READINESS_FAILURE_MS;
        let told = self
            .relay()
            .readiness(
                &link.credential,
                &self.environment_id(),
                keys.generation,
                &keys.kids(),
            )
            .await;
        if let Ok((manifests, wait)) = told {
            refresh.readiness_at = super::now_ms() + Refresh::readiness_wait(wait);
            self.follow(&link, &manifests);
        }
    }
}
