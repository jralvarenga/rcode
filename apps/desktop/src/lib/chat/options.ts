import type { AgentId, ChatModel, Effort } from "@/models/chat"

export const agentNames: Record<AgentId, string> = {
  claude: "Claude Code",
  openai: "Codex",
  cursor: "Cursor",
  grok: "Grok Build",
  gemini: "Gemini",
  antigravity: "Antigravity",
}

const allEfforts = ["Low", "Medium", "High", "Extra high", "Max"] as const
const standardEfforts = ["Low", "Medium", "High"] as const

export const defaultModel: ChatModel = {
  id: "grok-4.7",
  agent: "grok",
  name: "Grok 4.7",
  efforts: allEfforts,
}

export const models: readonly ChatModel[] = [
  { id: "opus", agent: "claude", name: "Claude Opus 5.5", efforts: allEfforts },
  {
    id: "sonnet",
    agent: "claude",
    name: "Claude Sonnet 5.5",
    efforts: standardEfforts,
  },
  { id: "astra", agent: "openai", name: "GPT-6.3 Astra", efforts: allEfforts },
  { id: "sol", agent: "openai", name: "GPT-6.2 Sol", efforts: allEfforts },
  { id: "composer", agent: "cursor", name: "Composer 2.5", efforts: [] },
  defaultModel,
  {
    id: "gemini",
    agent: "gemini",
    name: "Gemini 4 Neon",
    efforts: standardEfforts,
  },
  {
    id: "antigravity",
    agent: "antigravity",
    name: "Gemini 4 Neon",
    efforts: standardEfforts,
  },
]

export const projects = [
  {
    name: "rcode",
    branches: [
      "feat/seamless-topbar",
      "background-agents",
      "add-desktop-app",
      "main",
      "feat/new-chat-composer",
      "feat/model-picker",
      "fix/popover-scroll",
      "docs/architecture",
    ],
  },
  { name: "rstack", branches: ["main", "feat/skill-routing", "docs/agents"] },
  { name: "berd", branches: ["main", "feat/workspaces", "docs/setup"] },
] as const

/** Keeps the current effort when supported, otherwise picks the model default. */
export function resolveEffort(
  model: ChatModel,
  effort: Effort | undefined
): Effort | undefined {
  if (effort && model.efforts.includes(effort)) return effort
  return model.efforts.includes("High") ? "High" : model.efforts[0]
}
