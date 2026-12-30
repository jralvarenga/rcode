//! The loopback port of an SSH computer, which rcode holds for as long as the
//! computer is connected. OpenSSH only forwards a Unix socket in a private
//! folder, so no other process can take the port between two connections and
//! be handed the computer's token.
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

pub(in crate::computers) struct Relay {
    pub port: u16,
    #[cfg(unix)]
    target: tokio::sync::watch::Sender<Option<PathBuf>>,
    #[cfg(unix)]
    task: crate::app::async_runtime::JoinHandle<()>,
}

#[cfg(unix)]
impl Relay {
    /// Listens on loopback, passing each connection to the current forward.
    pub async fn bind() -> Result<Arc<Self>, String> {
        use tokio::{
            io::copy_bidirectional,
            net::{TcpListener, UnixStream},
            task::JoinSet,
        };
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
            .await
            .map_err(|_| "Couldn’t open a loopback port for SSH.")?;
        let port = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        let (target, current) = tokio::sync::watch::channel::<Option<PathBuf>>(None);
        let task = crate::app::async_runtime::spawn(async move {
            let mut streams = JoinSet::new();
            loop {
                tokio::select! {
                    accepted = listener.accept() => {
                        let Ok((mut local, _)) = accepted else {
                            // Out of descriptors, for one: it passes.
                            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                            continue;
                        };
                        // Between two forwards, the connection is refused.
                        let Some(path) = current.borrow().clone() else { continue };
                        streams.spawn(async move {
                            if let Ok(mut remote) = UnixStream::connect(path).await {
                                let _ = copy_bidirectional(&mut local, &mut remote).await;
                            }
                        });
                    }
                    Some(_) = streams.join_next(), if !streams.is_empty() => {}
                }
            }
        });
        Ok(Arc::new(Self { port, target, task }))
    }

    /// Where connections go from now on, or nowhere.
    pub fn route(&self, path: Option<&Path>) {
        self.target.send_replace(path.map(Path::to_path_buf));
    }
}

#[cfg(unix)]
impl Drop for Relay {
    fn drop(&mut self) {
        // The streams it relays end with it.
        self.task.abort();
    }
}

#[cfg(not(unix))]
impl Relay {
    pub async fn bind() -> Result<Arc<Self>, String> {
        Err("SSH computers need Unix socket forwarding, which Windows doesn’t have. Add them from macOS or Linux.".into())
    }

    pub fn route(&self, _: Option<&Path>) {}
}

/// A private folder for one forward's socket, removed with it.
pub(super) struct Socket {
    _folder: tempfile::TempDir,
    pub path: PathBuf,
}

impl Socket {
    pub fn new() -> Result<Self, String> {
        // macOS has 104 bytes for a socket's whole path, and its temporary
        // folder can take most of them, so it goes in /tmp.
        let folder = tempfile::Builder::new()
            .prefix("rcode-ssh-")
            .tempdir_in("/tmp")
            .map_err(|_| "Couldn’t make a private folder for SSH.")?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(folder.path(), std::fs::Permissions::from_mode(0o700))
                .map_err(|_| "Couldn’t make a private folder for SSH.")?;
        }
        let path = folder.path().join("forward");
        Ok(Self {
            _folder: folder,
            path,
        })
    }

    /// Asks through the socket itself, before the relay sends anything there.
    pub fn client(&self, patience: std::time::Duration) -> Result<reqwest::Client, String> {
        #[cfg(unix)]
        return super::super::client_builder(patience)
            .unix_socket(self.path.clone())
            .build()
            .map_err(|error| error.to_string());
        #[cfg(not(unix))]
        {
            let _ = patience;
            Err("SSH computers need Unix socket forwarding.".into())
        }
    }
}
