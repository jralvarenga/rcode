//! CLI-owned agent connections (FR-AG-1, FR-AG-3, NFR-6).
mod extras;
pub(crate) mod import;
pub(crate) mod keys;
mod locate;
mod models;
mod probe;
pub(crate) mod sessions;
pub(crate) mod tasks;
pub(crate) mod tools;
mod usage;

use crate::cli::{environment, process};
use keys::{CODEX_KEY, Key};
use serde::{Deserialize, Serialize};
pub use tasks::TaskState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProviderId {
    Openai,
    Claude,
    Grok,
    Opencode,
    Copilot,
    Pi,
    Kiro,
    Fx,
    Muse,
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
    /// Whether signing in asks things, so it needs a real terminal.
    login_asks: bool,
    /// The CLI's own updater, for an installation of its own.
    update: Option<&'static [&'static str]>,
    brew: Option<&'static str>,
    npm: Option<&'static str>,
    handshake: &'static [&'static str],
    protocol: &'static str,
    /// Where its earlier conversations are, to bring them into rcode.
    history: import::History,
    /// The API keys it takes, by the variable it reads each from.
    keys: &'static [keys::Key],
}

static PROVIDERS: [Provider; 11] = [
    Provider {
        id: ProviderId::Openai,
        binary: "codex",
        install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
        login: &["login"],
        login_asks: false,
        update: Some(&["update"]),
        brew: Some("codex"),
        npm: Some("@openai/codex"),
        handshake: &["app-server"],
        protocol: "Codex app-server",
        history: import::History::Codex,
        keys: &[Key::new(CODEX_KEY, "OpenAI API key")],
    },
    Provider {
        id: ProviderId::Claude,
        binary: "claude",
        install: "curl -fsSL https://claude.ai/install.sh | bash",
        login: &["auth", "login"],
        login_asks: false,
        update: Some(&["update"]),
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
        keys: &[Key::new("ANTHROPIC_API_KEY", "Anthropic API key")],
    },
    Provider {
        id: ProviderId::Grok,
        binary: "grok",
        install: "curl -fsSL https://x.ai/cli/unified/install.sh | bash",
        login: &["login"],
        login_asks: false,
        update: Some(&["update"]),
        brew: None,
        npm: None,
        handshake: &["--no-auto-update", "agent", "stdio"],
        protocol: "ACP",
        history: import::History::Acp,
        keys: &[
            Key::new("XAI_API_KEY", "xAI API key"),
            Key::new("CURSOR_API_KEY", "Cursor API key"),
        ],
    },
    Provider {
        id: ProviderId::Opencode,
        binary: "opencode",
        install: "npm install -g @opencode/cli",
        login: &["auth", "login"],
        login_asks: true,
        update: Some(&["upgrade"]),
        brew: Some("opencode"),
        npm: Some("@opencode/cli"),
        handshake: &["acp"],
        protocol: "ACP",
        history: import::History::Acp,
        keys: &[
            Key::new("OPENCODE_API_KEY", "OpenCode Zen API key"),
            Key::new("ANTHROPIC_API_KEY", "Anthropic API key"),
            Key::new("OPENAI_API_KEY", "OpenAI API key"),
            Key::new("GEMINI_API_KEY", "Gemini API key"),
            Key::new("OPENROUTER_API_KEY", "OpenRouter API key"),
            Key::new("XAI_API_KEY", "xAI API key"),
            Key::new("DEEPSEEK_API_KEY", "DeepSeek API key"),
            Key::new("GROQ_API_KEY", "Groq API key"),
        ],
    },
    Provider {
        id: ProviderId::Copilot,
        binary: "copilot",
        install: "npm install -g @github/copilot",
        login: &["login"],
        login_asks: false,
        update: Some(&["update"]),
        brew: Some("copilot-cli"),
        npm: Some("@github/copilot"),
        handshake: &["--acp"],
        protocol: "ACP",
        history: import::History::Acp,
        keys: &[Key::new("COPILOT_GITHUB_TOKEN", "GitHub token")],
    },
    Provider {
        id: ProviderId::Pi,
        binary: "pi",
        install: "npm install -g --ignore-scripts @earendil-works/pi-coding-agent",
        login: &[],
        login_asks: true,
        update: Some(&["update"]),
        brew: None,
        npm: Some("@earendil-works/pi-coding-agent"),
        handshake: &["--mode", "rpc"],
        protocol: "Pi RPC",
        history: import::History::Pi,
        keys: &[
            Key::new("ANTHROPIC_API_KEY", "Anthropic API key"),
            Key::new("OPENAI_API_KEY", "OpenAI API key"),
            Key::new("GEMINI_API_KEY", "Gemini API key"),
            Key::new("OPENROUTER_API_KEY", "OpenRouter API key"),
            Key::new("AI_GATEWAY_API_KEY", "Vercel AI Gateway key"),
            Key::new("XAI_API_KEY", "xAI API key"),
            Key::new("DEEPSEEK_API_KEY", "DeepSeek API key"),
            Key::new("MISTRAL_API_KEY", "Mistral API key"),
            Key::new("GROQ_API_KEY", "Groq API key"),
        ],
    },
    Provider {
        id: ProviderId::Kiro,
        binary: "kiro-cli",
        install: "curl -fsSL https://cli.kiro.dev/install | bash",
        login: &["login"],
        login_asks: true,
        // It updates itself.
        update: None,
        brew: Some("kiro-cli"),
        npm: None,
        handshake: &["acp", "--agent-engine=v3", "--auth-method=cli"],
        protocol: "ACP",
        history: import::History::Acp,
        keys: &[Key::new("KIRO_API_KEY", "Kiro API key")],
    },
    Provider {
        id: ProviderId::Fx,
        binary: "fx",
        install: "curl -fsSL https://fx.sh/setup.sh | bash",
        login: &["login"],
        login_asks: true,
        update: Some(&["upgrade"]),
        brew: Some("fx-agent"),
        npm: None,
        handshake: &["acp", "--ask"],
        protocol: "ACP",
        history: import::History::Acp,
        keys: &[Key::new("AI_GATEWAY_API_KEY", "Vercel AI Gateway key")],
    },
    Provider {
        id: ProviderId::Muse,
        binary: "muse",
        install: "curl -fsSL https://dev.meta.ai/install.sh | bash",
        login: &["login"],
        login_asks: true,
        // It updates itself.
        update: None,
        brew: None,
        npm: None,
        // Not `--trust-workspace`: it starts the servers a project brings.
        handshake: &["acp"],
        protocol: "ACP",
        history: import::History::Acp,
        keys: &[Key::new("META_API_KEY", "Meta API key")],
    },
    Provider {
        id: ProviderId::Antigravity,
        binary: "agy",
        install: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
        login: &["login"],
        login_asks: false,
        update: Some(&["update"]),
        brew: None,
        npm: None,
        handshake: &["acp"],
        protocol: "ACP",
        history: import::History::Acp,
        keys: &[Key::new("GEMINI_API_KEY", "Gemini API key")],
    },
    Provider {
        id: ProviderId::Gemini,
        binary: "gemini",
        install: "npm install -g @google/gemini-cli",
        login: &[],
        login_asks: true,
        update: None,
        brew: Some("gemini-cli"),
        npm: Some("@google/gemini-cli"),
        handshake: &["--acp"],
        protocol: "ACP",
        history: import::History::Gemini,
        keys: &[Key::new("GEMINI_API_KEY", "Gemini API key")],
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
            Self::Opencode => &["opencode"],
            Self::Copilot => &["copilot"],
            Self::Pi => &["pi"],
            Self::Kiro => &["kiro-cli"],
            Self::Fx => &["fx"],
            Self::Muse => &["muse"],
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
        probe::status(id, &keys::environment(id, refresh_env))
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
