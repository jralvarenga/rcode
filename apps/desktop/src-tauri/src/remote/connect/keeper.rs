//! Keeps this computer reachable while T3 Connect is on: gets `cloudflared`,
//! has the relay send the tunnel here, runs it, and gets another tunnel when
//! this one stops working.
//!
//! Adapted from T3 Code's `apps/server/src/cloud/managedTunnelStartup.ts`
//! (MIT).
use super::{
    cloudflared, jose,
    link::{Connect, Phase, Trouble},
    relay::Runtime,
    tunnel::{Event, Program, Tunnel},
};
use crate::remote::hub::lock;
use std::{path::PathBuf, sync::Arc, time::Duration};
use tokio::{
    sync::mpsc::{self, UnboundedReceiver},
    time::{Instant, sleep, sleep_until},
};

const FIRST_RETRY: Duration = Duration::from_secs(1);
const LONGEST_RETRY: Duration = Duration::from_secs(5 * 60);
/// Every computer shares one relay, so one that keeps failing asks less.
const COOLDOWN: Duration = Duration::from_secs(2 * 60);
const LONGEST_COOLDOWN: Duration = Duration::from_secs(30 * 60);
/// Another request this long after the cooldown means the last one worked.
const SETTLED_AFTER: Duration = Duration::from_secs(10 * 60);
const LOOK_EVERY: Duration = Duration::from_secs(60);

/// Waits twice as long each time, or as long as the relay asks.
#[derive(Default)]
struct Retry(Duration);

impl Retry {
    fn next(&mut self, trouble: &Trouble) -> Duration {
        self.0 = (self.0 * 2).clamp(FIRST_RETRY, LONGEST_RETRY);
        let asked = match trouble {
            Trouble::Passing {
                after_ms: Some(after),
                ..
            } => Duration::from_millis(u64::try_from(*after).unwrap_or_default()),
            _ => Duration::ZERO,
        };
        self.0.mul_f64(jitter()).max(asked)
    }
}

/// Between 0.8 and 1.2, so computers don't all ask at once.
fn jitter() -> f64 {
    let byte = jose::random(1).map_or(128, |bytes| bytes[0]);
    0.8 + f64::from(byte) / 255.0 * 0.4
}

/// When the relay may be asked for another tunnel. That only helps when the
/// tunnel is what's wrong, so one request right after another waits longer.
#[derive(Default)]
struct Recovery {
    last: Option<Instant>,
    cooldown: Duration,
    /// Cloudflare refused the tunnel, and replacing it was tried.
    was_rejected: bool,
    /// When to ask, with the cooldown it starts.
    due: Option<(Instant, Duration, bool)>,
}

impl Recovery {
    fn ask(&mut self, is_rejected: bool, now: Instant) {
        let (at, cooldown) = match self.last {
            None => (now, COOLDOWN),
            Some(last) => {
                let current = self.cooldown.max(COOLDOWN);
                let is_settled = now.duration_since(last) >= current + SETTLED_AFTER;
                let cooldown = if is_settled || (is_rejected && !self.was_rejected) {
                    COOLDOWN
                } else {
                    (current * 2).min(LONGEST_COOLDOWN)
                };
                ((last + cooldown).max(now), cooldown)
            }
        };
        if self.due.is_none_or(|(due, ..)| at < due) {
            self.due = Some((at, cooldown, is_rejected));
        }
    }

    /// Notes one that ended, whether or not it worked.
    fn done(&mut self, now: Instant) {
        let (cooldown, is_rejected) = self
            .due
            .take()
            .map_or((COOLDOWN, false), |(_, cooldown, rejected)| {
                (cooldown, rejected)
            });
        if cooldown == COOLDOWN {
            self.was_rejected = is_rejected;
        }
        self.cooldown = cooldown;
        self.last = Some(now);
    }

    fn try_again(&mut self, after: Duration, now: Instant) {
        let due = now + after.max(COOLDOWN);
        self.due = Some((due, self.cooldown.max(COOLDOWN), self.was_rejected));
    }
}

/// Waits for a time that may not be set.
async fn at(time: Option<Instant>) {
    match time {
        Some(time) => sleep_until(time).await,
        None => std::future::pending().await,
    }
}

pub async fn keep(connect: Arc<Connect>, port: u16) {
    if let Err(trouble) = run(&connect, port).await {
        let tunnel = lock(&connect.tunnel).take();
        if let Some(tunnel) = tunnel {
            tunnel.stop().await;
        }
        connect.set_phase(Phase::Stopped {
            needs_sign_in: trouble == Trouble::SignIn,
            reason: trouble.describe(),
        });
    }
}

/// Runs until something needs the person.
async fn run(connect: &Arc<Connect>, port: u16) -> Result<(), Trouble> {
    let program = Program::new(get_client(connect).await?, &connect.tools);
    program.end_leftover().await;
    let mut keeper = Keeper {
        program,
        connect,
        port,
        runtime: None,
        events: mpsc::unbounded_channel().1,
    };
    let mut recovery = Recovery::default();
    let mut retry = Retry::default();
    let mut confirm_at = Some(Instant::now());
    let mut look_wait = LOOK_EVERY;
    let mut look_at = Instant::now() + look_wait;
    // One the relay already sends here can start before it's asked.
    keeper.start_tunnel().await;
    loop {
        tokio::select! {
            Some(event) = keeper.events.recv() => match event {
                Event::Online => {
                    recovery.due = None;
                    connect.set_phase(Phase::Online);
                }
                Event::Offline => connect.set_phase(Phase::Retrying {
                    reason: "Cloudflare can’t be reached.".into(),
                }),
                Event::Recover { is_rejected } => recovery.ask(is_rejected, Instant::now()),
            },
            () = at(confirm_at) => match connect.confirm(port).await {
                Ok(is_recovered) => {
                    confirm_at = None;
                    retry = Retry::default();
                    if is_recovered {
                        recovery.done(Instant::now());
                    }
                    keeper.start_tunnel().await;
                }
                Err(trouble) => confirm_at = Some(Instant::now() + keeper.wait(trouble, &mut retry)?),
            },
            () = at(recovery.due.map(|(at, ..)| at)) => {
                let recovered = connect.recover(port).await;
                recovery.done(Instant::now());
                match recovered {
                    Ok(()) => {
                        retry = Retry::default();
                        keeper.start_tunnel().await;
                    }
                    // Linking again gets another tunnel too.
                    Err(Trouble::Refused(_)) => confirm_at = Some(Instant::now()),
                    Err(trouble) => {
                        let wait = keeper.wait(trouble, &mut retry)?;
                        recovery.try_again(wait, Instant::now());
                    }
                }
            }
            () = sleep_until(look_at) => {
                let origin = lock(&connect.tunnel).as_ref().map(Tunnel::origin);
                let origin = match origin {
                    Some(origin) => origin.await,
                    None => None,
                };
                // One that can't be read says nothing.
                if let Some(origin) = origin {
                    if is_ours(&origin, port) {
                        look_wait = LOOK_EVERY;
                    } else {
                        confirm_at = Some(Instant::now());
                        look_wait = (look_wait * 2).min(LONGEST_COOLDOWN);
                    }
                }
                look_at = Instant::now() + look_wait;
            }
        }
    }
}

fn is_ours(origin: &str, port: u16) -> bool {
    reqwest::Url::parse(origin).is_ok_and(|url| {
        url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port_or_known_default() == Some(port)
    })
}

/// Finds or downloads `cloudflared`, again while there is no network.
async fn get_client(connect: &Connect) -> Result<PathBuf, Trouble> {
    let mut retry = Retry::default();
    loop {
        let error = match cloudflared::get(&connect.tools).await {
            Ok(client) => {
                cloudflared::prune(&connect.tools);
                return Ok(client);
            }
            Err(error) => error,
        };
        let reason = error.describe();
        if !error.is_passing() {
            return Err(Trouble::Refused(reason));
        }
        let trouble = Trouble::Passing {
            reason: reason.clone(),
            after_ms: None,
        };
        connect.set_phase(Phase::Retrying { reason });
        sleep(retry.next(&trouble)).await;
    }
}

struct Keeper<'a> {
    connect: &'a Arc<Connect>,
    program: Program,
    port: u16,
    /// What the tunnel that is running was started with.
    runtime: Option<Runtime>,
    events: UnboundedReceiver<Event>,
}

impl Keeper<'_> {
    /// Runs the link's tunnel, in place of an older one. Only one the relay
    /// sends to this port, since another program can have any other.
    async fn start_tunnel(&mut self) {
        let link = self.connect.saved().link;
        let Some(runtime) = link
            .filter(|link| link.confirmed_port == Some(self.port))
            .and_then(|link| link.runtime)
        else {
            return;
        };
        if self.runtime.as_ref() == Some(&runtime) {
            return;
        }
        let old = lock(&self.connect.tunnel).take();
        if let Some(old) = old {
            old.stop().await;
        }
        self.connect.set_phase(Phase::Connecting);
        let (sender, events) = mpsc::unbounded_channel();
        let tunnel = Tunnel::start(self.program.clone(), runtime.clone(), sender);
        *lock(&self.connect.tunnel) = Some(tunnel);
        self.events = events;
        self.runtime = Some(runtime);
    }

    /// How long to wait after what passes. The rest ends the keeper.
    fn wait(&self, trouble: Trouble, retry: &mut Retry) -> Result<Duration, Trouble> {
        let Trouble::Passing { reason, .. } = &trouble else {
            return Err(trouble);
        };
        // A tunnel that works doesn't need the relay.
        if self.runtime.is_none() {
            self.connect.set_phase(Phase::Retrying {
                reason: reason.clone(),
            });
        }
        Ok(retry.next(&trouble))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn passing(after_ms: Option<i64>) -> Trouble {
        Trouble::Passing {
            reason: String::new(),
            after_ms,
        }
    }

    #[test]
    fn waits_longer_up_to_a_limit_and_as_long_as_its_asked() {
        let mut retry = Retry::default();
        assert!(retry.next(&passing(None)) <= Duration::from_millis(1200));
        for _ in 0..12 {
            retry.next(&passing(None));
        }
        assert!(retry.next(&passing(None)) <= LONGEST_RETRY.mul_f64(1.2));
        let asked = retry.next(&passing(Some(900_000)));
        assert_eq!(asked, Duration::from_secs(900));
    }

    #[test]
    fn asks_for_another_tunnel_less_often_when_that_does_not_help() {
        let start = Instant::now();
        let after = |seconds| start + Duration::from_secs(seconds);
        let mut recovery = Recovery::default();
        recovery.ask(false, start);
        assert_eq!(recovery.due.unwrap().0, start);
        recovery.done(start);

        // Right after it, the wait is longer each time.
        recovery.ask(false, after(1));
        assert_eq!(recovery.due.unwrap().0, after(240));
        // Unless Cloudflare refuses the tunnel, which was not tried yet.
        recovery.ask(true, after(2));
        assert_eq!(recovery.due.unwrap().0, after(120));
        recovery.done(after(120));
        recovery.ask(true, after(121));
        assert_eq!(recovery.due.unwrap().0, after(120 + 240));
        recovery.done(after(360));

        // One that held for long starts over.
        recovery.ask(false, after(360 + 240 + 600));
        assert_eq!(recovery.due.unwrap().1, COOLDOWN);
    }

    #[test]
    fn knows_its_own_address() {
        assert!(is_ours("http://127.0.0.1:4100", 4100));
        assert!(is_ours("http://127.0.0.1:4100/", 4100));
        assert!(!is_ours("http://127.0.0.1:4101", 4100));
        assert!(!is_ours("http://localhost.example:4100", 4100));
    }
}
