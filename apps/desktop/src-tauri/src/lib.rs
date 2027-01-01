mod accounts;
mod agents;
mod app;
#[cfg(feature = "desktop")]
mod background;
mod browser;
mod carry;
#[cfg(feature = "desktop")]
mod chat_windows;
mod checkout_scans;
mod checkouts;
mod checkpoints;
mod cli;
mod comment_files;
mod computers;
mod descriptions;
#[cfg(feature = "desktop")]
mod devices;
#[cfg(feature = "desktop")]
mod editors;
mod git_actions;
mod github_activity;
mod history;
mod issues;
mod mcp;
#[cfg(all(feature = "desktop", target_os = "macos"))]
mod menu;
mod mole;
mod pictures;
mod private_file;
mod project_file;
mod projects;
mod pull_request_view;
mod pull_requests;
mod remote;
mod secrets;
mod server;
mod settings_sync;
mod shared_storage;
mod skills;
mod storage;
mod terminals;
mod usage;
mod watches;
#[cfg(all(feature = "desktop", target_os = "macos"))]
mod window_capture;
mod workspace_changes;
mod workspace_files;
mod workspaces;
mod worktrees;

#[cfg(feature = "desktop")]
mod desktop;
#[cfg(feature = "desktop")]
pub use desktop::run;
pub use server::cli::run as run_command;
