import type { z } from "zod"

import type { agentModelSchema } from "@/models/agents/connection"
import type { AgentId, ChatModel } from "@/models/chat"

type CliModel = z.input<typeof agentModelSchema>

const efforts = ["low", "medium", "high"].map((id) => ({
  id,
  label: `${id.charAt(0).toUpperCase()}${id.slice(1)}`,
  modelId: null,
}))

function model(
  id: string,
  name: string,
  isDefault = false,
  note: string | null = null
): CliModel {
  return { id, name, note, isDefault, efforts, defaultEffort: "high" }
}

/** What each CLI lists. */
export const cliModels: Record<AgentId, CliModel[]> = {
  claude: [
    model("opus", "Opus 5.6", true),
    model("sonnet", "Sonnet 5.6"),
    model("haiku", "Haiku 5.5"),
  ],
  openai: [
    model("gpt-6.2-sol", "GPT-6.2 Sol", true),
    model("gpt-6.1-sol", "GPT-6.1 Sol"),
  ],
  grok: [model("grok-4.7", "Grok 4.7", true)],
  opencode: [
    model(
      "anthropic/claude-sonnet-5-6",
      "Claude Sonnet 5.6",
      true,
      "Anthropic"
    ),
    model("opencode/big-pickle", "Big Pickle", false, "OpenCode Zen"),
  ],
  copilot: [model("auto", "Auto", true), model("gpt-6.1-sol", "GPT-6.1 Sol")],
  pi: [],
  kiro: [],
  fx: [],
  muse: [],
  antigravity: [],
  gemini: [],
}

/** A model as the app keeps it with a message. */
function chosen(agent: AgentId, id: string): ChatModel {
  const found = cliModels[agent].find((each) => each.id === id)
  if (!found) throw new Error(`${agent} has no ${id}`)
  return { ...found, id: `${agent}:${id}`, agent, cliId: id }
}

export const models = {
  opus: chosen("claude", "opus"),
  codex: chosen("openai", "gpt-6.2-sol"),
  grok: chosen("grok", "grok-4.7"),
}
