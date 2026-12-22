import { expect, test } from "bun:test"

import {
  type AgentModels,
  pickDefaultModel,
} from "@/hooks/agents/use-agent-models"
import type { AgentId, ChatModel } from "@/models/chat"

const model = (agent: AgentId, name: string, isDefault = false): ChatModel => ({
  id: `${agent}:${name}`,
  agent,
  cliId: name,
  name,
  note: null,
  isDefault,
  efforts: [],
  defaultEffort: null,
})

const opus = model("claude", "opus", true)
const gpt = model("openai", "gpt")
const claude: AgentModels = { id: "claude", state: "ready", models: [opus] }
const codex = (
  state: AgentModels["state"],
  models: ChatModel[] = []
): AgentModels => ({ id: "openai", state, models })

test("starts with the last model used, also while it's still loading", () => {
  expect(pickDefaultModel([claude, codex("ready", [gpt])], gpt)).toBe(gpt)
  expect(pickDefaultModel([claude, codex("loading")], gpt)).toBe(gpt)
})

test("falls back to the default when the last model can't be used", () => {
  const other = model("openai", "newer")
  expect(pickDefaultModel([claude, codex("ready", [other])], gpt)).toBe(opus)
  expect(pickDefaultModel([claude, codex("signedOut")], gpt)).toBe(opus)
  expect(pickDefaultModel([claude])).toBe(opus)
})
