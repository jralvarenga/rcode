import { expect, test } from "bun:test"

import {
  changeEffort,
  comparedModels,
  comparedState,
  comparedWorkspace,
  listCompared,
  toggleModel,
} from "@/lib/chat/comparison"
import type { ChatModel, Comparison } from "@/models/chat"

function model(id: string, agent: ChatModel["agent"] = "claude"): ChatModel {
  return {
    id,
    agent,
    cliId: id,
    name: id.toUpperCase(),
    note: null,
    isDefault: false,
    efforts: [
      { id: "low", label: "Low", modelId: id },
      { id: "high", label: "High", modelId: id },
    ],
    defaultEffort: null,
  }
}

test("adds a model, and takes it out when chosen again", () => {
  const added = toggleModel([{ model: model("a") }], model("b", "openai"))
  expect(added.map((choice) => choice.model.id)).toEqual(["a", "b"])
  const removed = toggleModel(added, model("a"))
  expect(removed.map((choice) => choice.model.id)).toEqual(["b"])
})

test("always keeps one model chosen", () => {
  const chosen = [{ model: model("a") }]
  expect(toggleModel(chosen, model("a"))).toEqual(chosen)
})

test("adds no more than four models", () => {
  const four = ["a", "b", "c", "d"].map((id) => ({ model: model(id) }))
  expect(toggleModel(four, model("e"))).toHaveLength(4)
})

test("changes the effort of one model only", () => {
  const chosen = [
    { model: model("a"), effort: "low" },
    { model: model("b"), effort: "low" },
  ]
  const changed = changeEffort(chosen, "b", "high")
  expect(changed.map((choice) => choice.effort)).toEqual(["low", "high"])
})

test("compares only two models or more", () => {
  expect(comparedModels(undefined)).toBeUndefined()
  expect(comparedModels([{ model: model("a") }])).toBeUndefined()
  expect(
    comparedModels([{ model: model("a") }, { model: model("b") }])
  ).toHaveLength(2)
})

test("gives every chat a new worktree, keeping a chosen base but not its branch", () => {
  expect(comparedWorkspace(undefined)).toEqual({ kind: "new" })
  expect(comparedWorkspace({ kind: "checkout" })).toEqual({ kind: "new" })
  expect(
    comparedWorkspace({ kind: "worktree", path: "/w", branch: "x" })
  ).toEqual({ kind: "new" })
  expect(
    comparedWorkspace({
      kind: "new",
      base: "dev",
      branch: "mine",
      isLocal: true,
    })
  ).toEqual({ kind: "new", base: "dev", isLocal: true })
})

test("says how a chat stands", () => {
  expect(comparedState({ activity: "waiting" })).toBe("waiting")
  expect(comparedState({ activity: "running" })).toBe("working")
  expect(comparedState({ status: "completed" })).toBe("done")
  expect(comparedState({ status: "failed" })).toBe("failed")
  expect(comparedState({ status: "interrupted" })).toBe("stopped")
  expect(comparedState({})).toBe("working")
})

const comparison: Comparison = {
  id: "g",
  chats: [
    { chatId: "1", agent: "claude", model: "Opus" },
    { chatId: "2", agent: "openai", model: "GPT" },
    { chatId: "3", agent: "grok", model: "Grok" },
  ],
}

test("leaves out a deleted chat and marks an archived one", () => {
  const rows = listCompared(comparison, (chatId) =>
    chatId === "2"
      ? undefined
      : {
          status: "completed",
          archivedAt: chatId === "3" ? new Date() : undefined,
        }
  )
  expect(rows.map((row) => [row.chatId, row.isArchived])).toEqual([
    ["1", false],
    ["3", true],
  ])
})

test("shows the model a chat has now, after it changed", () => {
  const [first] = listCompared(comparison, (chatId) =>
    chatId === "1"
      ? { activity: "running", model: { agent: "openai", name: "GPT-5" } }
      : undefined
  )
  expect(first).toMatchObject({
    agent: "openai",
    model: "GPT-5",
    state: "working",
  })
})
