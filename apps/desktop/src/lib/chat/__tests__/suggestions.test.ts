import { beforeEach, describe, expect, test } from "bun:test"

import { parseEvents } from "@/lib/agents/session"
import { endTurn, startTurn } from "@/lib/chat/events"
import {
  clearSuggestion,
  noteSuggestion,
  offeredSuggestion,
  useSuggestions,
} from "@/lib/chat/suggestions"
import type { ChatModel, Conversation, Prompt } from "@/models/chat"

const model: ChatModel = {
  id: "claude:m",
  agent: "claude",
  cliId: "m",
  name: "M",
  note: null,
  isDefault: true,
  efforts: [],
  defaultEffort: null,
}

function prompt(fields: Partial<Prompt> = {}): Prompt {
  return {
    id: "p1",
    text: "Fix it",
    attachments: [],
    model,
    access: "ask",
    ...fields,
  }
}

function replied(
  outcome: "completed" | "interrupted" = "completed",
  sent: Prompt | null = prompt()
): Conversation {
  const chat: Conversation = {
    id: "chat",
    title: "Chat",
    updatedAt: new Date(0),
    folder: undefined,
    turns: [startTurn(model, 0, sent ?? undefined)],
    queue: [],
    requests: [],
  }
  return endTurn(chat, outcome, undefined, 1)
}

const suggested = (text: string) => parseEvents([{ type: "suggestion", text }])

describe("suggestions", () => {
  beforeEach(() => clearSuggestion("chat"))

  test("a completed reply to the person offers it in the empty composer", () => {
    const chat = replied()
    noteSuggestion("chat", chat, suggested("yes, ship it"))
    const kept = useSuggestions.getState().chat
    expect(offeredSuggestion(kept, chat, "")).toBe("yes, ship it")
    // Writing hides it, and it comes back once the field is empty again.
    expect(offeredSuggestion(kept, chat, "n")).toBeUndefined()
  })

  test("a watch, the agent's own work or a stopped reply offers nothing", () => {
    const watch = prompt({
      watch: { id: "w", kind: "checks", subject: "#1", title: "Passed" },
    })
    for (const chat of [
      replied("completed", watch),
      replied("completed", null),
      replied("interrupted"),
    ]) {
      noteSuggestion("chat", chat, suggested("Merge it"))
      expect(useSuggestions.getState().chat).toBeUndefined()
    }
  })

  test("an empty one takes the last back", () => {
    const chat = replied()
    noteSuggestion("chat", chat, suggested("Merge it"))
    noteSuggestion("chat", chat, suggested(""))
    expect(useSuggestions.getState().chat).toBeUndefined()
  })

  test("it belongs to its reply, not the next one", () => {
    const chat = replied()
    noteSuggestion("chat", chat, suggested("Merge it"))
    const kept = useSuggestions.getState().chat
    const next = {
      ...chat,
      turns: [...chat.turns, startTurn(model, 2, prompt({ id: "p2" }))],
    }
    expect(offeredSuggestion(kept, next, "")).toBeUndefined()
    const queued = { ...chat, queue: [prompt({ id: "p3" })] }
    expect(offeredSuggestion(kept, queued, "")).toBeUndefined()
  })
})
