import type { AgentId } from "@/models/chat"

export type AgentProvider = {
  id: AgentId
  name: string
  /** The CLI rcode runs for this provider. */
  cli: string
  docsUrl: string
  /** Which CLI is behind it, or what to know before connecting. */
  note: string
}

/** Every provider rcode connects to, in the order Settings lists them. */
export const agentProviders: readonly AgentProvider[] = [
  {
    id: "openai",
    name: "ChatGPT",
    cli: "Codex",
    docsUrl: "https://learn.chatgpt.com/docs/codex/cli",
    note: "Runs through Codex, OpenAI’s coding CLI.",
  },
  {
    id: "claude",
    name: "Claude",
    cli: "Claude Code",
    docsUrl: "https://code.claude.com/docs/en/setup",
    note: "Runs through Claude Code, Anthropic’s coding CLI.",
  },
  {
    id: "grok",
    name: "Grok Build",
    cli: "Grok Build",
    docsUrl: "https://docs.grok.com/build/overview",
    note: "Runs through the Grok Build CLI, which replaced Cursor’s.",
  },
  {
    id: "opencode",
    name: "OpenCode",
    cli: "OpenCode",
    docsUrl: "https://opencode.ai/docs",
    note: "Runs through the OpenCode CLI. It has free models that need no account, and takes accounts or keys of many providers.",
  },
  {
    id: "copilot",
    name: "Copilot",
    cli: "Copilot CLI",
    docsUrl: "https://docs.github.com/en/copilot/how-tos/copilot-cli",
    note: "Runs through Copilot CLI, on your GitHub Copilot plan.",
  },
  {
    id: "pi",
    name: "Pi",
    cli: "Pi",
    docsUrl: "https://pi.dev",
    note: "Runs through the Pi CLI, with the accounts and keys you give it. Pi never asks by itself, so rcode asks for it.",
  },
  {
    id: "kiro",
    name: "Kiro",
    cli: "Kiro CLI",
    docsUrl: "https://kiro.dev/docs/cli",
    note: "Runs through Kiro CLI, Amazon’s coding CLI.",
  },
  {
    id: "fx",
    name: "fx",
    cli: "fx",
    docsUrl: "https://fx.sh/docs",
    note: "Runs through the fx CLI, with Vercel AI Gateway or an account of another provider.",
  },
  {
    id: "muse",
    name: "Muse",
    cli: "Muse CLI",
    docsUrl: "https://dev.meta.ai",
    note: "Runs through Muse, Meta’s coding CLI.",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    cli: "Antigravity CLI",
    docsUrl: "https://antigravity.google/docs/install",
    note: "Runs through Antigravity CLI, Google’s coding CLI.",
  },
  {
    id: "gemini",
    name: "Gemini",
    cli: "Gemini CLI",
    docsUrl: "https://geminicli.com/docs/get-started/installation/",
    note: "Google moved personal accounts to Antigravity. Gemini CLI still works with Code Assist Standard or Enterprise, or a paid API key.",
  },
]
