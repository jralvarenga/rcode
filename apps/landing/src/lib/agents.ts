export type AgentId = "claude" | "openai" | "grok" | "antigravity" | "gemini"

interface Agent {
  id: AgentId
  /** The CLI rcode runs. */
  name: string
  icon: string
  /** Drawn in the text's color. */
  isMonochrome?: boolean
  /** Not tried much with the real CLI yet. */
  isEarly?: boolean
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
    id: "antigravity",
    name: "Antigravity",
    icon: "/agents/antigravity.svg",
    isEarly: true,
  },
  {
    id: "gemini",
    name: "Gemini CLI",
    icon: "/agents/gemini.png",
    isEarly: true,
  },
]

export function findAgent(id: AgentId): Agent {
  const agent = agents.find((each) => each.id === id)
  if (!agent) throw new Error(`There is no agent ${id}`)
  return agent
}
