//! CLI-owned agent connections (FR-AG-1, FR-AG-3, NFR-6).
mod extras;
pub(crate) mod import;
mod locate;
mod models;
mod probe;
pub(crate) mod sessions;
pub(crate) mod tasks;
pub(crate) mod tools;
mod usage;

use crate::cli::{environment, process};
use serde::{Deserialize, Serialize};
pub use tasks::TaskState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProviderId {
    Openai,
    Claude,
    Grok,
    Antigravity,
    Gemini,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Auth {
    SignedIn,
    SignedOut,
    Unknown,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Account {
    email: Option<String>,
    plan: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Source {
    Native,
    Homebrew,
    Npm,
    Bun,
    Pnpm,
    App,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    id: ProviderId,
    installed: bool,
    path: Option<String>,
    version: Option<String>,
    latest_version: Option<String>,
    update_available: bool,
    auth: Auth,
    account: Option<Account>,
    install_command: String,
    sign_in_command: String,
    update_command: Option<String>,
    source: Option<Source>,
    /// Whether it edits files even when told to ask first.
    edits_without_asking: bool,
    message: Option<String>,
}

struct Provider {
    id: ProviderId,
    binary: &'static str,
    install: &'static str,
    login: &'static [&'static str],
    brew: Option<&'static str>,
    npm: Option<&'static str>,
    handshake: &'static [&'static str],
    protocol: &'static str,
    /// Where its earlier conversations are, to bring them into rcode.
    history: import::History,
}

static PROVIDERS: [Provider; 5] = [
    Provider {
        id: ProviderId::Openai,
        binary: "codex",
        install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
        login: &["login"],
        brew: Some("codex"),
        npm: Some("@openai/codex"),
        handshake: &["app-server"],
        protocol: "Codex app-server",
        history: import::History::Codex,
    },
    Provider {
        id: ProviderId::Claude,
        binary: "claude",
        install: "curl -fsSL https://claude.ai/install.sh | bash",
        login: &["auth", "login"],
        brew: Some("claude-code"),
        npm: Some("@anthropic-ai/claude-code"),
        handshake: &[
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--strict-mcp-config",
            "--no-session-persistence",
        ],
        protocol: "stream-json",
        history: import::History::Claude,
    },
    Provider {
        id: ProviderId::Grok,
        binary: "grok",
        install: "curl -fsSL https://x.ai/cli/unified/install.sh | bash",
        login: &["login"],
        brew: None,
        npm: None,
        handshake: &["--no-auto-update", "agent", "stdio"],
        protocol: "ACP",
        history: import::History::Acp,
    },
    Provider {
        id: ProviderId::Antigravity,
        binary: "agy",
        install: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        login: &["login"],
        brew: None,
        npm: None,
        handshake: &["acp"],
        protocol: "ACP",
        history: import::History::Acp,
    },
    Provider {
        id: ProviderId::Gemini,
        binary: "gemini",
        install: "npm install -g @google/gemini-cli",
        login: &[],
        brew: Some("gemini-cli"),
        npm: Some("@google/gemini-cli"),
        handshake: &["--acp"],
        protocol: "ACP",
        history: import::History::Gemini,
    },
];

impl ProviderId {
    fn definition(self) -> &'static Provider {
        PROVIDERS
            .iter()
            .find(|provider| provider.id == self)
            .unwrap()
    }
}

impl ProviderId {
    /// The executables it can be, the CLIs that Grok Build replaced included.
    pub(crate) fn binaries(self) -> &'static [&'static str] {
        match self {
            Self::Openai => &["codex"],
            Self::Claude => &["claude"],
            Self::Grok => &["grok", "cursor-agent"],
            Self::Antigravity => &["agy"],
            Self::Gemini => &["gemini"],
        }
    }
}

impl Provider {
    fn sign_in_command(&self) -> String {
        [&[self.binary], self.login].concat().join(" ")
    }
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn agent_status(id: ProviderId, refresh_env: bool) -> AgentStatus {
    crate::app::async_runtime::spawn_blocking(move || {
        probe::status(id, &environment::get(refresh_env))
    })
    .await
    .unwrap_or_else(|_| AgentStatus {
        message: Some("rcode couldn't check this CLI. Refresh to try again.".into()),
        ..probe::empty_status(id)
    })
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn test_agent_connection(id: ProviderId) -> probe::ConnectionResult {
    crate::app::async_runtime::spawn_blocking(move || probe::test_connection(id))
        .await
        .unwrap_or_else(|_| probe::ConnectionResult::failed(id, 0))
}

/// Lists every model the provider's CLI offers this account.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn agent_models(id: ProviderId) -> Result<Vec<models::Model>, String> {
    crate::app::async_runtime::spawn_blocking(move || models::list(id))
        .await
        .map_err(|_| "Could not read the models. Try again.".to_owned())?
}

/// Reads how much of its plan limits the provider's account has used. `None`
/// means its CLI doesn't report them.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn agent_usage(id: ProviderId) -> Result<Option<Vec<usage::UsageLimit>>, String> {
    crate::app::async_runtime::spawn_blocking(move || usage::read(id))
        .await
        .map_err(|_| "Could not read the limits. Try again.".to_owned())?
}

/// Lists the skills, plugins and MCP servers the provider's CLI has in a
/// folder, for the composer's menu.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn agent_extras(
    id: ProviderId,
    folder: Option<String>,
) -> Result<extras::Extras, String> {
    crate::app::async_runtime::spawn_blocking(move || extras::list(id, folder.as_deref()))
        .await
        .map_err(|_| "Could not read the skills and plugins. Try again.".to_owned())?
}

/// Lists the MCP servers of the provider's CLI. It's apart from the rest
/// because some CLIs connect to every server first.
#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn agent_servers(
    id: ProviderId,
    folder: Option<String>,
) -> Result<Vec<extras::Server>, String> {
    crate::app::async_runtime::spawn_blocking(move || extras::servers(id, folder.as_deref()))
        .await
        .map_err(|_| "Could not read the MCP servers. Try again.".to_owned())?
}

pub fn shutdown() {
    process::shutdown();
    sessions::snapshot::clean_up();
}
