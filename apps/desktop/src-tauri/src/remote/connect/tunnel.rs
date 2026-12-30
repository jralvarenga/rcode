//! Keeps `cloudflared` running, and says how the tunnel is doing. It restarts
//! one that ends or loses its connections, waits longer each time it fails,
//! and changes to HTTP/2 where the network drops QUIC. What the relay has to
//! fix is asked for with `Event::Recover`, while it goes on trying.
//!
//! Adapted from T3 Code's `apps/server/src/cloud/ManagedEndpointRuntime.ts`
//! (MIT).
use super::{now_ms, relay::Runtime};
use crate::{
    app::async_runtime::{JoinHandle, spawn, spawn_blocking},
    cli::{
        environment,
        process::{self, Live},
    },
};
use serde_json::Value;
use std::{
    collections::HashSet,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex, OnceLock},
    thread,
    time::{Duration, Instant},
};
use tokio::{
    sync::mpsc::{self, UnboundedReceiver, UnboundedSender},
    time::{self, sleep},
};

const STABLE_AFTER: Duration = Duration::from_secs(30);
const FIRST_WAIT: Duration = Duration::from_secs(1);
const LONGEST_WAIT: Duration = Duration::from_secs(60);
/// A new tunnel's token can be refused for a moment while it spreads.
const REJECTIONS_BEFORE_RECOVERY: u32 = 4;
const REGISTRATION_LIMIT: Duration = Duration::from_secs(3 * 60);
const READY_EVERY: Duration = Duration::from_secs(30);
const METRICS_TIMEOUT: Duration = Duration::from_secs(5);
const NOT_READY_BEFORE_RESTART: u32 = 6;
const MOST_NOT_READY: u32 = 60;
/// How long it gets to end by itself before it's killed.
const END_PATIENCE: Duration = Duration::from_secs(5);
const LONGEST_LINE: u64 = 64 * 1024;

const STALLS_BEFORE_HTTP2: usize = 30;
const OUTAGES_BEFORE_HTTP2: usize = 3;
const OUTAGE_MS: i64 = 10_000;
const STALL_WINDOW_MS: i64 = 5 * 60 * 1000;
const STARTUP_FAILURES_BEFORE_HTTP2: u32 = 3;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    /// Cloudflare has a connection to this computer.
    Online,
    Offline,
    /// The relay may have to replace the tunnel. `is_rejected` when Cloudflare
    /// refused the tunnel itself, instead of the network failing.
    Recover {
        is_rejected: bool,
    },
}

/// The `cloudflared` to run.
#[derive(Clone, Debug)]
pub struct Program {
    pub client: PathBuf,
    /// Only rcode's names this file, which tells it from any other that runs
    /// here, like T3 Code's.
    pub pid_file: PathBuf,
}

impl Program {
    pub fn new(client: PathBuf, tools: &Path) -> Self {
        Self {
            client,
            pid_file: tools.join("tunnel.pid"),
        }
    }

    /// Ends one that still runs because rcode was killed. Called before the
    /// first one is started.
    pub async fn end_leftover(&self) {
        #[cfg(unix)]
        {
            let marker = format!("--pidfile {}", self.pid_file.display());
            let _ = spawn_blocking(move || crate::terminals::end_leftovers(&marker)).await;
        }
    }
}

/// A tunnel that runs until this is dropped.
pub struct Tunnel {
    task: JoinHandle<()>,
    metrics: Metrics,
    /// The public name Cloudflare gives it, once `cloudflared` said it.
    host: Metrics,
    /// Also held by whatever still has a process to end.
    alive: Arc<()>,
}

type Metrics = Arc<Mutex<Option<String>>>;

impl Tunnel {
    pub fn start(program: Program, runtime: Runtime, events: UnboundedSender<Event>) -> Self {
        let metrics = Metrics::default();
        let alive = Arc::new(());
        let task = spawn(keep(
            program,
            runtime,
            events,
            metrics.clone(),
            alive.clone(),
        ));
        Self {
            task,
            metrics,
            host: Metrics::default(),
            alive,
        }
    }

    /// Ends it and waits until its process is gone.
    pub async fn stop(self) {
        self.task.abort();
        let deadline = Instant::now() + END_PATIENCE + Duration::from_secs(1);
        while Arc::strong_count(&self.alive) > 1 && Instant::now() < deadline {
            sleep(Duration::from_millis(20)).await;
        }
    }

    /// Where Cloudflare sends what comes through the tunnel, once it says so.
    pub fn origin(&self) -> impl Future<Output = Option<String>> + use<> {
        let metrics = self.metrics.clone();
        async move { ingress(&metrics).await.map(|(service, _)| service) }
    }

    /// The name the tunnel answers at on the internet, over HTTPS, for guest
    /// links and outside agents. It stays the same while the tunnel runs.
    pub fn public_host(&self) -> impl Future<Output = Option<String>> + use<> {
        let (metrics, host) = (self.metrics.clone(), self.host.clone());
        async move {
            if let Some(known) = lock(&host).clone() {
                return Some(known);
            }
            let (_, name) = ingress(&metrics).await?;
            // Only a plain name goes into a link.
            let is_name = name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'.');
            if !is_name {
                return None;
            }
            *lock(&host) = Some(name.clone());
            Some(name)
        }
    }
}

/// The service and the public name of the first rule that has a name.
async fn ingress(metrics: &Metrics) -> Option<(String, String)> {
    let address = lock(metrics).clone()?;
    let answer = ask(&address, "config").await?;
    let config: Value = answer.json().await.ok()?;
    let rule = config["config"]["ingress"].as_array()?.iter().find(|rule| {
        rule["hostname"]
            .as_str()
            .is_some_and(|name| !name.is_empty())
    })?;
    Some((
        rule["service"].as_str()?.to_owned(),
        rule["hostname"].as_str()?.to_owned(),
    ))
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.task.abort();
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    super::super::hub::lock(mutex)
}

async fn ask(address: &str, path: &str) -> Option<reqwest::Response> {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    let client = CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .no_proxy()
            .timeout(METRICS_TIMEOUT)
            .build()
            .unwrap_or_default()
    });
    client
        .get(format!("http://{address}/{path}"))
        .send()
        .await
        .ok()
}

/// One run of `cloudflared`.
struct Connector {
    live: Option<Live>,
    lines: UnboundedReceiver<String>,
    alive: Option<Arc<()>>,
}

impl Connector {
    fn start(command: Command, alive: Arc<()>) -> std::io::Result<Self> {
        let mut live = process::spawn(command)?;
        drop(live.stdin.take());
        let (sender, lines) = mpsc::unbounded_channel();
        if let Some(output) = live.stdout.take() {
            pass_lines(output, sender.clone());
        }
        if let Some(output) = live.stderr.take() {
            pass_lines(output, sender);
        }
        Ok(Self {
            live: Some(live),
            lines,
            alive: Some(alive),
        })
    }

    fn has_ended(&mut self) -> bool {
        self.live.as_mut().is_none_or(Live::has_ended)
    }
}

impl Drop for Connector {
    /// Lets it say goodbye to Cloudflare, away from whoever drops it.
    fn drop(&mut self) {
        let (Some(mut live), alive) = (self.live.take(), self.alive.take()) else {
            return;
        };
        thread::spawn(move || {
            live.terminate();
            let deadline = Instant::now() + END_PATIENCE;
            while !live.has_ended() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(20));
            }
            // Kills what is left.
            drop(live);
            drop(alive);
        });
    }
}

fn pass_lines(output: impl Read + Send + 'static, sender: UnboundedSender<String>) {
    thread::spawn(move || {
        let mut output = BufReader::new(output);
        loop {
            let mut line = Vec::new();
            match output
                .by_ref()
                .take(LONGEST_LINE)
                .read_until(b'\n', &mut line)
            {
                Ok(0) | Err(_) => return,
                // Goes on reading when nobody listens, so it never blocks.
                Ok(_) => {
                    let _ = sender.send(String::from_utf8_lossy(&line).trim().to_owned());
                }
            }
        }
    });
}

fn command(program: &Program, runtime: &Runtime, is_http2: bool) -> Command {
    let environment = environment::get(false);
    let mut command = environment.command(&program.client);
    command.args([
        "tunnel",
        "--no-autoupdate",
        "--loglevel",
        "info",
        "--output",
        "default",
        "--metrics",
        "127.0.0.1:0",
    ]);
    command.arg("--pidfile").arg(&program.pid_file);
    if is_http2 {
        command.args(["--protocol", "http2"]);
    }
    command.arg("run");
    if environment
        .var("TUNNEL_POST_QUANTUM")
        .is_none_or(|value| value.trim().is_empty())
    {
        command.env("TUNNEL_POST_QUANTUM", "true");
    }
    // It doesn't start when this names a setting its Go no longer has. The
    // token goes here because every user of the computer can read arguments.
    command
        .env("GODEBUG", "")
        .env("TUNNEL_TOKEN", &runtime.connector_token);
    command
}

/// Something `cloudflared` says that matters here.
#[derive(Debug, PartialEq, Eq)]
enum Said {
    Connected,
    Rejected,
    /// QUIC went quiet, on this connection.
    QuicTimeout(Option<String>),
    /// QUIC never got through, and `cloudflared` is about to end.
    QuicStartup,
    Metrics(String),
}

fn read_line(line: &str) -> Option<Said> {
    let lower = line.to_ascii_lowercase();
    if lower.contains("registered tunnel connection")
        && !lower.contains("unregistered tunnel connection")
    {
        return Some(Said::Connected);
    }
    if let Some((_, rest)) = line.split_once("Starting metrics server on ") {
        let address = rest.split("/metrics").next()?.trim();
        // Only this computer's own.
        let port = address.strip_prefix("127.0.0.1:")?.parse::<u16>().ok()?;
        return Some(Said::Metrics(format!("127.0.0.1:{port}")));
    }
    if lower.contains("timeout: no recent network activity")
        || lower.contains("timeout: handshake did not complete in time")
    {
        let index = line
            .split_once("connIndex=")
            .map(|(_, rest)| rest.chars().take_while(char::is_ascii_digit).collect());
        return Some(Said::QuicTimeout(index));
    }
    if line.contains("initial tunnel connection failed")
        && (line.contains("context deadline exceeded") || line.contains("rpc: connection closed"))
    {
        return Some(Said::QuicStartup);
    }
    is_rejection(&lower).then_some(Said::Rejected)
}

/// The wording varies, but any refusal to register for lack of permission, or
/// of a tunnel, is one.
fn is_rejection(lower: &str) -> bool {
    lower.contains("register tunnel error from server side")
        && [
            "error=\"unauthorized:",
            "error=\"failed to get tunnel\"",
            "error=\"tunnel not found\"",
            "error=\"record for tunnel not found\"",
            "error=\"invalid tunnel secret\"",
        ]
        .iter()
        .any(|reason| lower.contains(reason))
}

struct Outage {
    start: i64,
    indexes: HashSet<String>,
}

/// Decides between QUIC, which `cloudflared` prefers, and HTTP/2.
#[derive(Default)]
struct Transport {
    is_http2: bool,
    /// The person chose one in their environment.
    is_chosen: bool,
    startup_failures: u32,
    stalls: Vec<i64>,
    outages: Vec<Outage>,
    is_out: bool,
}

impl Transport {
    fn connected(&mut self) {
        self.startup_failures = 0;
        self.is_out = false;
    }

    /// The next run uses HTTP/2 after a few that never got through.
    fn startup_failed(&mut self) {
        if self.is_chosen || self.is_http2 {
            return;
        }
        self.startup_failures += 1;
        if self.startup_failures >= STARTUP_FAILURES_BEFORE_HTTP2 {
            self.startup_failures = 0;
            self.is_http2 = true;
        }
    }

    /// Notes a timeout, and says whether to change to HTTP/2 now. A stall ends
    /// every connection at once, so timeouts close together are one outage.
    fn timed_out(&mut self, index: Option<String>, is_registered: bool, now: i64) -> bool {
        if self.is_chosen || self.is_http2 {
            return false;
        }
        self.stalls.retain(|at| now - at < STALL_WINDOW_MS);
        self.stalls.push(now);
        self.outages
            .retain(|outage| now - outage.start < STALL_WINDOW_MS);
        let is_out = is_registered && self.is_out;
        match self.outages.last_mut() {
            Some(last) if now - last.start < OUTAGE_MS || is_out => last.indexes.extend(index),
            _ => self.outages.push(Outage {
                start: now,
                indexes: index.into_iter().collect(),
            }),
        }
        self.is_out = true;
        let outages = self
            .outages
            .iter()
            .filter(|outage| !is_registered || outage.indexes.len() >= 2)
            .count();
        if outages < OUTAGES_BEFORE_HTTP2 && self.stalls.len() < STALLS_BEFORE_HTTP2 {
            return false;
        }
        self.outages.clear();
        self.stalls.clear();
        self.is_http2 = true;
        true
    }

    /// HTTP/2 didn't get through either, so it goes back to choosing.
    fn roll_back(&mut self) {
        *self = Self {
            is_chosen: self.is_chosen,
            ..Self::default()
        };
    }
}

/// The wait before each new run: none after one that held, and otherwise
/// twice the last one.
#[derive(Default)]
struct Backoff(Duration);

impl Backoff {
    fn next(&mut self, was_stable: bool) -> Duration {
        if was_stable {
            self.0 = FIRST_WAIT;
            return Duration::ZERO;
        }
        let wait = self.0;
        self.0 = (wait * 2).clamp(FIRST_WAIT, LONGEST_WAIT);
        wait
    }
}

async fn keep(
    program: Program,
    runtime: Runtime,
    events: UnboundedSender<Event>,
    metrics: Metrics,
    alive: Arc<()>,
) {
    let is_chosen = spawn_blocking(|| environment::get(false).var("TUNNEL_TRANSPORT_PROTOCOL"))
        .await
        .is_ok_and(|protocol| protocol.is_some_and(|protocol| !protocol.is_empty()));
    let mut transport = Transport {
        is_chosen,
        ..Transport::default()
    };
    let mut backoff = Backoff::default();
    let mut not_ready_limit = NOT_READY_BEFORE_RESTART;
    loop {
        let started = Instant::now();
        let (path, settings, is_http2) = (program.clone(), runtime.clone(), transport.is_http2);
        let held = alive.clone();
        let connector =
            spawn_blocking(move || Connector::start(command(&path, &settings, is_http2), held))
                .await;
        let mut is_registered = false;
        if let Ok(Ok(mut connector)) = connector {
            let watch = Watch {
                events: &events,
                metrics: &metrics,
                transport: &mut transport,
                not_ready_limit: &mut not_ready_limit,
                is_registered: &mut is_registered,
            };
            watch.until_it_ends(&mut connector).await;
        }
        *lock(&metrics) = None;
        // Only what this run turned on is taken back.
        if is_http2 && !is_registered {
            transport.roll_back();
        }
        let _ = events.send(Event::Offline);
        let _ = events.send(Event::Recover { is_rejected: false });
        sleep(backoff.next(is_registered && started.elapsed() >= STABLE_AFTER)).await;
        // The last one's process has to be gone, or there would be two.
        while Arc::strong_count(&alive) > 2 {
            sleep(Duration::from_millis(20)).await;
        }
    }
}

struct Watch<'a> {
    events: &'a UnboundedSender<Event>,
    metrics: &'a Metrics,
    transport: &'a mut Transport,
    not_ready_limit: &'a mut u32,
    is_registered: &'a mut bool,
}

impl Watch<'_> {
    /// Returns when the process ended or has to be started again.
    async fn until_it_ends(self, connector: &mut Connector) {
        let mut rejections = 0;
        let mut not_ready = 0;
        let mut register_by = Instant::now() + REGISTRATION_LIMIT;
        let mut look = time::interval(Duration::from_millis(500));
        let mut check = time::interval(READY_EVERY);
        check.reset();
        loop {
            tokio::select! {
                Some(line) = connector.lines.recv() => match read_line(&line) {
                    Some(Said::Connected) => {
                        rejections = 0;
                        *self.is_registered = true;
                        self.transport.connected();
                        let _ = self.events.send(Event::Online);
                    }
                    Some(Said::Rejected) => {
                        rejections += 1;
                        if rejections >= REJECTIONS_BEFORE_RECOVERY {
                            rejections = 0;
                            let _ = self.events.send(Event::Recover { is_rejected: true });
                        }
                    }
                    Some(Said::QuicTimeout(index)) => {
                        if self.transport.timed_out(index, *self.is_registered, now_ms()) {
                            return;
                        }
                    }
                    Some(Said::QuicStartup) => self.transport.startup_failed(),
                    Some(Said::Metrics(address)) => *lock(self.metrics) = Some(address),
                    None => {}
                },
                _ = look.tick() => {
                    if connector.has_ended() {
                        return;
                    }
                    if !*self.is_registered && Instant::now() >= register_by {
                        if self.transport.is_http2 {
                            return;
                        }
                        register_by = Instant::now() + REGISTRATION_LIMIT;
                        let _ = self.events.send(Event::Recover { is_rejected: false });
                    }
                }
                _ = check.tick() => {
                    let address = lock(self.metrics).clone();
                    let Some(address) = address else { continue };
                    // Only an explicit "no" counts.
                    match ask(&address, "ready").await.map(|answer| answer.status().as_u16()) {
                        Some(200) => {
                            not_ready = 0;
                            *self.not_ready_limit = NOT_READY_BEFORE_RESTART;
                            if *self.is_registered {
                                let _ = self.events.send(Event::Online);
                            }
                        }
                        Some(503) => {
                            not_ready += 1;
                            let _ = self.events.send(Event::Offline);
                            if not_ready >= *self.not_ready_limit {
                                *self.not_ready_limit =
                                    (*self.not_ready_limit * 2).min(MOST_NOT_READY);
                                return;
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_the_public_name_cloudflared_got() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let config = axum::Router::new().route(
            "/config",
            axum::routing::get(|| async {
                axum::Json(serde_json::json!({ "config": { "ingress": [
                    { "hostname": "", "service": "http_status:403" },
                    { "hostname": "quiet-river-0123456789abcdef.t3.example", "service": "http://127.0.0.1:4153" },
                    { "service": "http_status:404" },
                ] } }))
            }),
        );
        tokio::spawn(async move { axum::serve(listener, config).await.unwrap() });
        let metrics = Metrics::new(Mutex::new(Some(address)));
        assert_eq!(
            ingress(&metrics).await,
            Some((
                "http://127.0.0.1:4153".to_owned(),
                "quiet-river-0123456789abcdef.t3.example".to_owned()
            ))
        );
    }

    #[test]
    fn reads_what_cloudflared_says() {
        let read = |line| read_line(line);
        assert_eq!(
            read("INF Registered tunnel connection connIndex=0 protocol=quic"),
            Some(Said::Connected)
        );
        assert_eq!(read("INF Unregistered tunnel connection connIndex=0"), None);
        assert_eq!(
            read("INF Starting metrics server on 127.0.0.1:20241/metrics"),
            Some(Said::Metrics("127.0.0.1:20241".into()))
        );
        assert_eq!(
            read("INF Starting metrics server on 10.0.0.1:1/metrics"),
            None
        );
        assert_eq!(
            read(
                r#"ERR Register tunnel error from server side error="Unauthorized: Invalid tunnel secret" connIndex=0"#
            ),
            Some(Said::Rejected)
        );
        assert_eq!(
            read(r#"ERR Register tunnel error from server side error="Too many requests""#),
            None
        );
        assert_eq!(
            read(
                "ERR Serve tunnel error error=\"timeout: no recent network activity\" connIndex=2 ip=x"
            ),
            Some(Said::QuicTimeout(Some("2".into())))
        );
        assert_eq!(
            read("ERR initial tunnel connection failed error=\"context deadline exceeded\""),
            Some(Said::QuicStartup)
        );
    }

    #[test]
    fn changes_to_http2_when_quic_keeps_stalling() {
        let mut transport = Transport::default();
        // Every connection stalls at once, and comes back.
        for outage in 0..3 {
            let at = outage * 60_000;
            assert!(!transport.timed_out(Some("0".into()), true, at));
            assert_eq!(
                transport.timed_out(Some("1".into()), true, at + 1),
                outage == 2
            );
            if outage < 2 {
                transport.connected();
            }
        }
        assert!(transport.is_http2);
        transport.roll_back();
        assert!(!transport.is_http2);
        // One bad connection isn't the network.
        for outage in 0..5 {
            assert!(!transport.timed_out(Some("0".into()), true, outage * 20_000));
            transport.connected();
        }
        let mut chosen = Transport {
            is_chosen: true,
            ..Transport::default()
        };
        for _ in 0..STARTUP_FAILURES_BEFORE_HTTP2 {
            transport.startup_failed();
            chosen.startup_failed();
        }
        assert!(transport.is_http2 && !chosen.is_http2);
    }

    #[test]
    fn waits_longer_each_time_it_fails() {
        let mut backoff = Backoff::default();
        let waits: Vec<u64> = (0..9).map(|_| backoff.next(false).as_secs()).collect();
        assert_eq!(waits, [0, 1, 2, 4, 8, 16, 32, 60, 60]);
        assert_eq!(backoff.next(true), Duration::ZERO);
        assert_eq!(backoff.next(false), FIRST_WAIT);
    }

    #[cfg(unix)]
    pub fn fake_client(folder: &Path, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = folder.join("cloudflared");
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    pub fn runtime(token: &str) -> Runtime {
        Runtime {
            provider_kind: "cloudflare_tunnel".into(),
            connector_token: token.into(),
            tunnel_id: Some("tunnel".into()),
            tunnel_name: None,
        }
    }

    #[cfg(unix)]
    async fn next(events: &mut UnboundedReceiver<Event>) -> Event {
        time::timeout(Duration::from_secs(20), events.recv())
            .await
            .unwrap()
            .unwrap()
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn starts_again_and_ends_with_its_process() {
        let folder = tempfile::tempdir().unwrap();
        let log = folder.path().join("log");
        let body = format!(
            "echo \"$$ $* [$TUNNEL_TOKEN]\" >> '{0}'\n\
             runs=$(wc -l < '{0}')\n\
             trap 'echo bye >> \"{0}\"; exit 0' TERM\n\
             echo 'INF Registered tunnel connection connIndex=0' >&2\n\
             [ $runs -ge 2 ] || exit 1\n\
             while :; do sleep 0.05; done",
            log.display()
        );
        let client = fake_client(folder.path(), &body);
        let (sender, mut events) = mpsc::unbounded_channel();
        let tunnel = Tunnel::start(
            Program::new(client, folder.path()),
            runtime("secret-token"),
            sender,
        );
        assert_eq!(next(&mut events).await, Event::Online);
        assert_eq!(next(&mut events).await, Event::Offline);
        assert_eq!(
            next(&mut events).await,
            Event::Recover { is_rejected: false }
        );
        assert_eq!(next(&mut events).await, Event::Online);
        tunnel.stop().await;
        let log = std::fs::read_to_string(log).unwrap();
        let lines: Vec<&str> = log.lines().collect();
        assert_eq!(lines.len(), 3, "{log}");
        assert_eq!(lines[2], "bye");
        // The token is only in the environment.
        assert!(lines[0].ends_with("tunnel.pid run [secret-token]"), "{log}");
        assert_eq!(log.matches("secret-token").count(), 2);
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn ends_what_a_killed_rcode_left() {
        let folder = tempfile::tempdir().unwrap();
        let client = fake_client(folder.path(), "while :; do sleep 0.05; done");
        let ours = Program::new(client.clone(), folder.path());
        let other = Program::new(client, &folder.path().join("another"));
        let start = |program| {
            let mut child = command(program, &runtime("t"), false).spawn().unwrap();
            thread::sleep(Duration::from_millis(200));
            assert!(child.try_wait().unwrap().is_none());
            child
        };
        let (mut left, mut kept) = (start(&ours), start(&other));
        // Its parent collects it, as the system does for one without any.
        let ended = thread::spawn(move || left.wait().unwrap());
        ours.end_leftover().await;
        assert!(!ended.join().unwrap().success());
        assert!(kept.try_wait().unwrap().is_none());
        kept.kill().unwrap();
        kept.wait().unwrap();
    }

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn asks_for_help_when_cloudflare_refuses_the_tunnel() {
        let folder = tempfile::tempdir().unwrap();
        let line = r#"ERR Register tunnel error from server side error="Unauthorized: nope""#;
        let body = format!("for i in 1 2 3 4; do echo '{line}' >&2; done\nsleep 60");
        let client = fake_client(folder.path(), &body);
        let (sender, mut events) = mpsc::unbounded_channel();
        let tunnel = Tunnel::start(Program::new(client, folder.path()), runtime("t"), sender);
        assert_eq!(
            next(&mut events).await,
            Event::Recover { is_rejected: true }
        );
        tunnel.stop().await;
    }
}
