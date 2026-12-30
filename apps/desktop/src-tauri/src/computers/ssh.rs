//! Owns the system SSH processes used by paired computers (FR-RM-3).
mod command;

use super::{client, identity, still_paired};
use crate::app::{AppHandle, async_runtime};
use serde::Deserialize;
use std::{
    collections::HashMap,
    ffi::OsString,
    net::{Ipv4Addr, TcpListener},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::sync::{Notify, watch};

pub(super) use command::{aliases, host};

#[derive(Default)]
pub struct Ssh {
    entries: Mutex<HashMap<String, Arc<Entry>>>,
    pub(super) quitting: Arc<AtomicBool>,
    pub(super) adding: tokio::sync::Mutex<()>,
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

impl Ssh {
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
        entry.status.send_replace(Status::Ready(tunnel.port));
        self.entries
            .lock()
            .unwrap()
            .insert(host.clone(), entry.clone());
        spawn(app, host, id, entry, Some(tunnel));
    }

    pub(super) async fn remove(&self, host: &str) {
        let entry = self.entries.lock().unwrap().remove(host);
        if let Some(entry) = entry {
            entry.stop();
            entry.finished.notified().await;
        }
    }

    /// Ends the forwards before either the desktop app or server exits.
    pub async fn shutdown(&self) {
        self.quitting.store(true, Ordering::Relaxed);
        let _turn = self.adding.lock().await;
        let entries = std::mem::take(&mut *self.entries.lock().unwrap());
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
    port: u16,
}

impl Tunnel {
    pub(super) fn address(&self) -> String {
        address(self.port)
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
    preferred_port: Option<u16>,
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
    let socket = TcpListener::bind((Ipv4Addr::LOCALHOST, preferred_port.unwrap_or(0)))
        .map_err(|_| "Couldn’t reserve a loopback port for SSH.")?;
    let port = socket
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    drop(socket);
    if stopped.load(Ordering::Relaxed) {
        return Err("The SSH connection was removed.".into());
    }
    let mut forward = command::Ssh::new(ssh, host).forward(port, remote.port)?;
    let client = client(Duration::from_millis(600))?;
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(12) && !stopped.load(Ordering::Relaxed) {
        if forward.live.has_ended() {
            return Err(forward.problem().await);
        }
        if identity(&client, &address(port))
            .await
            .is_ok_and(|(id, _)| id == remote.environment_id)
            && !forward.live.has_ended()
        {
            return Ok((Tunnel { forward, port }, remote.code));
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
    let mut port = tunnel.as_ref().map(|tunnel| tunnel.port);
    let mut delay = Duration::from_secs(1);
    let mut last_problem = None;
    while !entry.stopped.load(Ordering::Relaxed) && still_paired(&app, &id, &host) {
        let result = match tunnel.take() {
            Some(tunnel) => Ok(tunnel),
            None => match executable().await {
                Ok(ssh) => connect(
                    ssh,
                    host.clone(),
                    false,
                    Some(&id),
                    port,
                    entry.stopped.clone(),
                )
                .await
                .map(|(tunnel, _)| tunnel),
                Err(problem) => Err(problem),
            },
        };
        let problem = match result {
            Ok(mut tunnel) => {
                port = Some(tunnel.port);
                entry.status.send_replace(Status::Ready(tunnel.port));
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
        net::TcpListener,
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
  *' -N '*)
    while [ "$1" != -L ]; do shift; done
    shift
    printf '%s\n%s\n' "$1" "$$" > "${0%/*}/forward"
    exec sleep 60
    ;;
  *)
    printf '%s\n' 'RCODE_SSH {"port":12345,"code":"FAKECODE","environmentId":"test-host"}'
    ;;
esac
"#,
        )
        .unwrap();
        fs::set_permissions(&fake, fs::Permissions::from_mode(0o700)).unwrap();
        let mut prior_port = None;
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
                assert_eq!(parts[0], "127.0.0.1");
                assert_eq!(&parts[2..], ["127.0.0.1", "12345"]);
                let socket =
                    TcpListener::bind((Ipv4Addr::LOCALHOST, parts[1].parse::<u16>().unwrap()))
                        .await
                        .unwrap();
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
                prior_port.is_none(),
                Some("test-host"),
                prior_port,
                Default::default(),
            )
            .await
            .unwrap();
            let (pid, server) = serve.await.unwrap();
            assert_eq!(code.as_deref(), Some("FAKECODE"));
            if let Some(prior) = prior_port {
                assert_eq!(tunnel.port, prior);
            }
            prior_port = Some(tunnel.port);
            drop(tunnel);
            // SAFETY: signal 0 queries the fake subprocess that just ran.
            assert_eq!(unsafe { libc::kill(pid, 0) }, -1);
            server.abort();
            let _ = server.await;
            fs::remove_file(record).unwrap();
        }
    }
}
