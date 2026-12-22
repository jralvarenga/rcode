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
