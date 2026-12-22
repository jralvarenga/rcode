import { expect, test } from "bun:test"

import {
  type AgentModels,
  newChatModelChoice,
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

const gptWithEfforts: ChatModel = {
  ...gpt,
  defaultEffort: "medium",
  efforts: [
    { id: "medium", label: "Medium", modelId: null },
    { id: "high", label: "High", modelId: null },
  ],
}

test("starts with the configured model and reasoning after another model was used", () => {
  const agents = [claude, codex("ready", [gptWithEfforts])]
  const configured = { model: gpt, effort: "high" }

  expect(newChatModelChoice(agents, configured, { model: opus })).toEqual({
    model: gptWithEfforts,
    effort: "high",
  })
})

test("uses the current model's default when the configured effort is gone", () => {
  const agents = [claude, codex("ready", [gptWithEfforts])]
  const configured = { model: gpt, effort: "removed" }

  expect(newChatModelChoice(agents, configured, { model: opus })).toEqual({
    model: gptWithEfforts,
    effort: "medium",
  })
})

test("falls back to the last-used model and effort when the configured model is unavailable", () => {
  const agents = [codex("ready", [gptWithEfforts])]
  const lastUsed = { model: gptWithEfforts, effort: "high" }

  expect(newChatModelChoice(agents, { model: opus }, lastUsed)).toEqual(
    lastUsed
  )
})
