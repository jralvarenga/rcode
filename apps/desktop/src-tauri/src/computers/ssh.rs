//! Owns the system SSH processes used by paired computers (FR-RM-3).
mod command;
mod relay;

use super::{client, identity, still_paired};
use crate::app::{AppHandle, async_runtime};
use relay::Socket;
use serde::Deserialize;
use std::{
    collections::HashMap,
    ffi::OsString,
    path::PathBuf,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::{Notify, watch};

pub(super) use command::{aliases, host};
pub(super) use relay::Relay;

#[derive(Default)]
pub struct Ssh {
    entries: Mutex<HashMap<String, Arc<Entry>>>,
    pub(super) quitting: Arc<AtomicBool>,
    /// Held only while `computers.json` and the forwards change together.
    registry: Mutex<()>,
    pending: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

#[derive(Clone)]
enum Status {
    Connecting,
    Ready(u16),
    Failed(String),
}

pub(super) struct Entry {
    status: watch::Sender<Status>,
    stopped: Arc<AtomicBool>,
    wake: Notify,
    finished: Notify,
}

impl Entry {
    fn new() -> Self {
        Self {
            status: watch::Sender::new(Status::Connecting),
            stopped: Arc::new(AtomicBool::new(false)),
            wake: Notify::new(),
            finished: Notify::new(),
        }
    }

    fn stop(&self) {
        self.stopped.store(true, Ordering::Relaxed);
        self.wake.notify_one();
    }

    pub(super) async fn address(&self) -> Result<String, String> {
        let mut status = self.status.subscribe();
        let wait = async {
            loop {
                match status.borrow_and_update().clone() {
                    Status::Ready(port) => return Ok(address(port)),
                    Status::Failed(problem) => return Err(problem),
                    Status::Connecting => {}
                }
                status
                    .changed()
                    .await
                    .map_err(|_| "The SSH connection ended.")?;
            }
        };
        tokio::time::timeout(Duration::from_secs(12), wait)
            .await
            .map_err(|_| "SSH is still connecting. Try again in a moment.")?
    }
}

/// A host being added. Dropping it lets the host be added again.
pub(super) struct Adding<'a> {
    ssh: &'a Ssh,
    host: String,
    cancelled: Arc<AtomicBool>,
}

impl Adding<'_> {
    pub fn cancelled(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }

    /// Forgetting the host or quitting stops the add.
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed) || self.ssh.quitting.load(Ordering::Relaxed)
    }

    pub async fn until_cancelled(&self) {
        while !self.is_cancelled() {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
}

impl Drop for Adding<'_> {
    fn drop(&mut self) {
        self.ssh.pending.lock().unwrap().remove(&self.host);
    }
}

impl Ssh {
    pub(super) fn registry(&self) -> std::sync::MutexGuard<'_, ()> {
        self.registry.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn begin(&self, host: &str) -> Result<Adding<'_>, String> {
        let mut pending = self.pending.lock().unwrap();
        if self.quitting.load(Ordering::Relaxed) {
            return Err("rcode is closing.".into());
        }
        if pending.contains_key(host) {
            return Err("This SSH host is already being added.".into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        pending.insert(host.to_owned(), cancelled.clone());
        Ok(Adding {
            ssh: self,
            host: host.to_owned(),
            cancelled,
        })
    }

    pub(super) fn cancel_add(&self, host: &str) {
        if let Some(cancel) = self.pending.lock().unwrap().get(host) {
            cancel.store(true, Ordering::Relaxed);
        }
    }

    /// Synchronizes starts and removes so just one forward owns an alias.
    pub(super) fn paired(&self, app: &AppHandle, host: &str, id: &str) -> Arc<Entry> {
        let mut entries = self.entries.lock().unwrap();
        if let Some(entry) = entries.get(host)
            && !entry.stopped.load(Ordering::Relaxed)
        {
            return entry.clone();
        }
        let entry = Arc::new(Entry::new());
        if self.quitting.load(Ordering::Relaxed) {
            entry
                .status
                .send_replace(Status::Failed("rcode is closing.".into()));
            return entry;
        }
        entries.insert(host.to_owned(), entry.clone());
        spawn(app, host.to_owned(), id.to_owned(), entry.clone(), None);
        entry
    }

    pub(super) fn adopt(&self, app: &AppHandle, host: String, id: String, tunnel: Tunnel) {
        let entry = Arc::new(Entry::new());
        entry.status.send_replace(Status::Ready(tunnel.relay.port));
        self.entries
            .lock()
            .unwrap()
            .insert(host.clone(), entry.clone());
        spawn(app, host, id, entry, Some(tunnel));
    }

    pub(super) fn remove(&self, host: &str) {
        if let Some(entry) = self.entries.lock().unwrap().remove(host) {
            entry.stop();
        }
    }

    /// Ends the forwards before either the desktop app or server exits.
    pub async fn shutdown(&self) {
        self.quitting.store(true, Ordering::Relaxed);
        let entries = {
            let _turn = self.registry();
            for cancel in self.pending.lock().unwrap().values() {
                cancel.store(true, Ordering::Relaxed);
            }
            std::mem::take(&mut *self.entries.lock().unwrap())
        };
        for entry in entries.values() {
            entry.stop();
        }
        for entry in entries.into_values() {
            entry.finished.notified().await;
        }
    }
}

fn spawn(app: &AppHandle, host: String, id: String, entry: Arc<Entry>, tunnel: Option<Tunnel>) {
    let app = app.clone();
    async_runtime::spawn(async move {
        keep(app, host, id, entry.clone(), tunnel).await;
        entry.stopped.store(true, Ordering::Relaxed);
        entry
            .status
            .send_replace(Status::Failed("The SSH connection closed.".into()));
        entry.finished.notify_one();
    });
}

pub(super) struct Tunnel {
    forward: command::Forward,
    relay: Arc<Relay>,
    _socket: Socket,
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        self.relay.route(None);
    }
}

impl Tunnel {
    pub(super) fn address(&self) -> String {
        address(self.relay.port)
    }

    async fn watch(
        &mut self,
        app: &AppHandle,
        host: &str,
        id: &str,
        entry: &Entry,
    ) -> Result<(), String> {
        let client = client(Duration::from_secs(3))?;
        loop {
            tokio::select! {
                () = entry.wake.notified() => return Ok(()),
                () = tokio::time::sleep(Duration::from_secs(3)) => {}
            }
            if !still_paired(app, id, host) {
                return Ok(());
            }
            if self.forward.live.has_ended() {
                return Err(self.forward.problem().await);
            }
            if !identity(&client, &self.address())
                .await
                .is_ok_and(|(there, _)| there == id)
            {
                return Err("The SSH server stopped answering. Reconnecting…".into());
            }
        }
    }
}

fn address(port: u16) -> String {
    format!("http://127.0.0.1:{port}")
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Remote {
    port: u16,
    code: Option<String>,
    environment_id: String,
}

/// Looks up the target using the same login shell as the installed agent CLIs.
pub(super) type Executable = (PathBuf, Option<OsString>);

pub(super) async fn executable() -> Result<Executable, String> {
    async_runtime::spawn_blocking(|| {
        let env = crate::cli::environment::get(false);
        let name = if cfg!(windows) { "ssh.exe" } else { "ssh" };
        env.resolve(name)
            .map(|path| (path, env.var("SSH_AUTH_SOCK").map(OsString::from)))
            .ok_or_else(|| "Install OpenSSH and make sure ssh is on your PATH.".into())
    })
    .await
    .map_err(|_| "Couldn’t look for OpenSSH.")?
}

/// Establishes the forward and checks the remote ID before anyone uses a token.
pub(super) async fn connect(
    ssh: Executable,
    host: String,
    pair: bool,
    expected: Option<&str>,
    relay: Arc<Relay>,
    stopped: Arc<AtomicBool>,
) -> Result<(Tunnel, Option<String>), String> {
    let remote_command = command::Ssh::new(ssh.clone(), host.clone());
    let cancel = stopped.clone();
    let remote = async_runtime::spawn_blocking(move || remote_command.server(pair, &cancel))
        .await
        .map_err(|_| "Couldn’t start the SSH server.")??;
    if expected.is_some_and(|id| id != remote.environment_id) {
        return Err(
            "The SSH alias now points to a different rcode. Remove it and add it again.".into(),
        );
    }
    let socket = Socket::new()?;
    if stopped.load(Ordering::Relaxed) {
        return Err("The SSH connection was removed.".into());
    }
    let mut forward = command::Ssh::new(ssh, host).forward(&socket.path, remote.port)?;
    let client = socket.client(Duration::from_millis(600))?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(12) && !stopped.load(Ordering::Relaxed) {
        if forward.live.has_ended() {
            return Err(forward.problem().await);
        }
        if identity(&client, "http://localhost")
            .await
            .is_ok_and(|(id, _)| id == remote.environment_id)
            && !forward.live.has_ended()
        {
            relay.route(Some(&socket.path));
            return Ok((
                Tunnel {
                    forward,
                    relay,
                    _socket: socket,
                },
                remote.code,
            ));
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    Err("The SSH port forward couldn’t reach rcode. Check that TCP forwarding is allowed.".into())
}

async fn keep(
    app: AppHandle,
    host: String,
    id: String,
    entry: Arc<Entry>,
    mut tunnel: Option<Tunnel>,
) {
    let mut relay = tunnel.as_ref().map(|tunnel| tunnel.relay.clone());
    let mut delay = Duration::from_secs(1);
    let mut last_problem = None;
    while !entry.stopped.load(Ordering::Relaxed) && still_paired(&app, &id, &host) {
        let result = match tunnel.take() {
            Some(tunnel) => Ok(tunnel),
            None => {
                async {
                    let relay = match &mut relay {
                        Some(relay) => relay.clone(),
                        slot => {
                            let bound = Relay::bind().await?;
                            *slot = Some(bound.clone());
                            bound
                        }
                    };
                    connect(
                        executable().await?,
                        host.clone(),
                        false,
                        Some(&id),
                        relay,
                        entry.stopped.clone(),
                    )
                    .await
                    .map(|(tunnel, _)| tunnel)
                }
                .await
            }
        };
        let problem = match result {
            Ok(mut tunnel) => {
                entry.status.send_replace(Status::Ready(tunnel.relay.port));
                last_problem = None;
                delay = Duration::from_secs(1);
                match tunnel.watch(&app, &host, &id, &entry).await {
                    Ok(()) => return,
                    Err(problem) => problem,
                }
            }
            Err(problem) => problem,
        };
        if entry.stopped.load(Ordering::Relaxed) {
            return;
        }
        entry.status.send_replace(Status::Failed(problem.clone()));
        if last_problem.as_ref() != Some(&problem) {
            let _ = app.emit(
                "ssh-computer-error",
                serde_json::json!({ "host": host, "problem": problem }),
            );
            last_problem = Some(problem);
        }
        tokio::select! {
            () = entry.wake.notified() => return,
            () = tokio::time::sleep(delay) => {}
        }
        delay = (delay * 2).min(Duration::from_secs(60));
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use axum::{Json, Router, routing::get};
    use std::{fs, os::unix::fs::PermissionsExt};
    use tokio::{
        net::UnixListener,
        time::{sleep, timeout},
    };

    #[tokio::test]
    async fn establishes_the_forward_again_and_reaps_fake_ssh() {
        let folder = tempfile::tempdir().unwrap();
        let fake = folder.path().join("ssh");
        fs::write(
            &fake,
            r#"#!/bin/sh
set -eu
case " $* " in
  *' -L '*)
    while [ "$1" != -L ]; do shift; done
    shift
    printf '%s\n%s\n' "$1" "$$" > "${0%/*}/forward"
    exec sh -c 'cat >/dev/null'
    ;;
  *)
    printf '%s\n' 'RCODE_SSH {"port":12345,"code":"FAKECODE","environmentId":"test-host"}'
    ;;
esac
"#,
        )
        .unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o700)).unwrap();
        let relay = Relay::bind().await.unwrap();
        let port = relay.port;
        for _ in 0..2 {
            let record = folder.path().join("forward");
            let observation = record.clone();
            let serve = tokio::spawn(async move {
                let (mapping, pid) = timeout(Duration::from_secs(5), async {
                    loop {
                        if let Ok(data) = fs::read_to_string(&observation) {
                            let mut lines = data.lines();
                            if let (Some(mapping), Some(pid)) = (lines.next(), lines.next()) {
                                break (mapping.to_owned(), pid.parse::<i32>().unwrap());
                            }
                        }
                        sleep(Duration::from_millis(10)).await;
                    }
                })
                .await
                .unwrap();
                let parts: Vec<_> = mapping.split(':').collect();
                assert_eq!(&parts[1..], ["127.0.0.1", "12345"]);
                let socket = UnixListener::bind(parts[0]).unwrap();
                let app = Router::new().route(
                    "/.well-known/t3/environment",
                    get(|| async {
                        Json(
                            serde_json::json!({ "environmentId": "test-host", "label": "Fixture" }),
                        )
                    }),
                );
                (pid, tokio::spawn(axum::serve(socket, app).into_future()))
            });
            let (tunnel, code) = connect(
                (fake.clone(), None),
                "fixture".into(),
                true,
                Some("test-host"),
                relay.clone(),
                Default::default(),
            )
            .await
            .unwrap();
            let (pid, server) = serve.await.unwrap();
            assert_eq!(code.as_deref(), Some("FAKECODE"));
            assert_eq!(tunnel.relay.port, port);
            assert!(
                identity(&client(Duration::from_secs(2)).unwrap(), &tunnel.address())
                    .await
                    .is_ok()
            );
            drop(tunnel);
            // SAFETY: signal 0 queries the fake subprocess that just ran.
            assert_eq!(unsafe { libc::kill(pid, 0) }, -1);
            server.abort();
            let _ = server.await;
            fs::remove_file(record).unwrap();
        }
    }

    #[test]
    fn adds_a_host_once_at_a_time_and_stops_when_forgotten() {
        let ssh = Ssh::default();
        let adding = ssh.begin("lab").unwrap();
        assert!(ssh.begin("lab").is_err());
        let other = ssh.begin("other").unwrap();
        ssh.cancel_add("lab");
        assert!(adding.is_cancelled() && !other.is_cancelled());
        drop(adding);
        assert!(!ssh.begin("lab").unwrap().is_cancelled());
        ssh.quitting.store(true, Ordering::Relaxed);
        assert!(other.is_cancelled() && ssh.begin("new").is_err());
    }

    /// Runs as a child process of `forward_ends_when_rcode_is_killed`.
    #[test]
    #[ignore = "run by forward_ends_when_rcode_is_killed"]
    fn forward_child() {
        let Some(folder) = std::env::var_os("RCODE_FORWARD_CHILD") else {
            return;
        };
        let fake = PathBuf::from(folder).join("ssh");
        let _forward = command::Ssh::new((fake, None), "fixture".into())
            .forward(&PathBuf::from("/nonexistent/forward"), 1)
            .unwrap();
        std::thread::sleep(Duration::from_secs(60));
    }

    #[test]
    fn forward_ends_when_rcode_is_killed() {
        let folder = tempfile::tempdir().unwrap();
        let fake = folder.path().join("ssh");
        // Like OpenSSH running `cat >/dev/null` there, it ends at the end of input.
        fs::write(
            &fake,
            "#!/bin/sh\nprintf '%s\\n' \"$$\" > \"${0%/*}/pid\"\nexec cat >/dev/null\n",
        )
        .unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o700)).unwrap();
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "computers::ssh::tests::forward_child",
                "--ignored",
                "--nocapture",
            ])
            .env("RCODE_FORWARD_CHILD", folder.path())
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let record = folder.path().join("pid");
        let started = Instant::now();
        let pid = loop {
            if let Some(pid) = fs::read_to_string(&record)
                .ok()
                .and_then(|text| text.trim().parse::<i32>().ok())
            {
                break pid;
            }
            assert!(
                started.elapsed() < Duration::from_secs(20),
                "the forward never started"
            );
            std::thread::sleep(Duration::from_millis(20));
        };
        // SAFETY: signal 0 only asks whether the fake forward is there.
        assert_eq!(unsafe { libc::kill(pid, 0) }, 0);
        child.kill().unwrap();
        child.wait().unwrap();
        let killed = Instant::now();
        // SAFETY: as above.
        while unsafe { libc::kill(pid, 0) } == 0 {
            assert!(
                killed.elapsed() < Duration::from_secs(5),
                "the forward outlived rcode"
            );
            std::thread::sleep(Duration::from_millis(20));
        }
    }
}
