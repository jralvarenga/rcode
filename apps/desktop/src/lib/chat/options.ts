import type { AgentId, ChatModel } from "@/models/chat"

export const agentNames: Record<AgentId, string> = {
  claude: "Claude Code",
  openai: "Codex",
  grok: "Grok Build",
  gemini: "Gemini",
  antigravity: "Antigravity",
}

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

/** Placeholder docs vaults: a personal one and one per project (FR-DO-1). */
export const docsVaults = [
  "Personal",
  "rcode docs",
  "rstack docs",
  "berd docs",
] as const

/** Keeps the current effort when supported, otherwise uses the model's own. */
export function resolveEffort(
  model: ChatModel,
  effort: string | undefined
): string | undefined {
  const supports = (id: string | null | undefined): id is string =>
    model.efforts.some((option) => option.id === id)

  if (supports(effort)) return effort
  if (supports(model.defaultEffort)) return model.defaultEffort
  return supports("high") ? "high" : model.efforts[0]?.id
}
