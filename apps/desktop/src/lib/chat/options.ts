import type { AgentId, ChatModel } from "@/models/chat"

export const agentNames: Record<AgentId, string> = {
  claude: "Claude Code",
  openai: "Codex",
  grok: "Grok Build",
  opencode: "OpenCode",
  copilot: "GitHub Copilot",
  pi: "Pi",
  kiro: "Kiro",
  fx: "fx",
  muse: "Muse",
  gemini: "Gemini",
  antigravity: "Antigravity",
}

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
