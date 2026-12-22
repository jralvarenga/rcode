import { describe, expect, test } from "bun:test"

import { matchesModel } from "@/lib/chat/model-search"
import type { ChatModel } from "@/models/chat"

const model: ChatModel = {
  id: "openai:gpt-6.2-sol-fast",
  agent: "openai",
  cliId: "gpt-6.2-sol-fast",
  name: "GPT-6.2 Sol Fast",
  note: null,
  isDefault: false,
  efforts: [],
  defaultEffort: null,
}

describe("matchesModel", () => {
  test("matches every model for an empty query", () => {
    expect(matchesModel(model, "  ")).toBe(true)
  })

  test("matches words in any order, across hyphens", () => {
    expect(matchesModel(model, "fast gpt 6.2")).toBe(true)
  })

  test("matches the provider's name", () => {
    expect(matchesModel(model, "codex sol")).toBe(true)
  })

  test("needs every word", () => {
    expect(matchesModel(model, "gpt claude")).toBe(false)
  })
})
