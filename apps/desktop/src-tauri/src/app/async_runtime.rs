//! Runs work away from whoever asked for it. The desktop app has a runtime
//! already, Tauri's, and a server without it brings one.
#[cfg(feature = "desktop")]
pub use tauri::async_runtime::{JoinHandle, block_on, spawn, spawn_blocking};

#[cfg(not(feature = "desktop"))]
pub use own::{JoinHandle, block_on, spawn, spawn_blocking};

#[cfg(not(feature = "desktop"))]
mod own {
    use std::{future::Future, sync::LazyLock};
    use tokio::runtime::{Builder, Runtime};
    pub use tokio::task::JoinHandle;

    static RUNTIME: LazyLock<Runtime> = LazyLock::new(|| {
        Builder::new_multi_thread()
            .enable_all()
            .build()
            .expect("the system has no threads left for rcode")
    });

    pub fn block_on<F: Future>(work: F) -> F::Output {
        RUNTIME.block_on(work)
    }

    pub fn spawn<F>(work: F) -> JoinHandle<F::Output>
    where
        F: Future + Send + 'static,
        F::Output: Send + 'static,
    {
        RUNTIME.spawn(work)
    }

    pub fn spawn_blocking<T: Send + 'static>(
        work: impl FnOnce() -> T + Send + 'static,
    ) -> JoinHandle<T> {
        RUNTIME.spawn_blocking(work)
    }
}
