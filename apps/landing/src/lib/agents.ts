export type AgentId =
  | "claude"
  | "openai"
  | "grok"
  | "opencode"
  | "copilot"
  | "pi"
  | "kiro"
  | "fx"
  | "muse"
  | "antigravity"
  | "gemini"

interface Agent {
  id: AgentId
  /** The CLI rcode runs. */
  name: string
  icon: string
  /** Drawn in the text's color. */
  isMonochrome?: boolean
}

/** The CLIs rcode runs, with the artwork the app uses. */
export const agents: readonly Agent[] = [
  { id: "claude", name: "Claude Code", icon: "/agents/claude.png" },
  {
    id: "openai",
    name: "Codex",
    icon: "/agents/openai.png",
    isMonochrome: true,
  },
  {
    id: "grok",
    name: "Grok Build",
    icon: "/agents/grok.svg",
    isMonochrome: true,
  },
  {
    id: "opencode",
    name: "OpenCode",
    icon: "/agents/opencode.svg",
    isMonochrome: true,
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    icon: "/agents/copilot.svg",
    isMonochrome: true,
  },
  {
    id: "pi",
    name: "Pi",
    icon: "/agents/pi.svg",
    isMonochrome: true,
  },
  { id: "kiro", name: "Kiro", icon: "/agents/kiro.svg" },
  {
    id: "fx",
    name: "fx",
    icon: "/agents/fx.svg",
    isMonochrome: true,
  },
  { id: "muse", name: "Muse", icon: "/agents/muse.svg" },
  {
    id: "antigravity",
    name: "Antigravity",
    icon: "/agents/antigravity.svg",
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    icon: "/agents/gemini.png",
  },
]

export function findAgent(id: AgentId): Agent {
  const agent = agents.find((each) => each.id === id)
  if (!agent) throw new Error(`There is no agent ${id}`)
  return agent
}
