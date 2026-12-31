import { expect, test } from "bun:test"
import { shallow } from "zustand/shallow"

// What it imports listens to the window.
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: () => undefined,
})
const { readHead } = await import("@/hooks/chat/use-chat-head")
const { readDraftHead } = await import("@/hooks/chat/use-draft-head")
const { applyEvents, startTurn } = await import("@/lib/chat/events")

import type { ChatModel, Conversation, Draft } from "@/models/chat"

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

function running(): Conversation {
  return {
    id: "chat",
    title: "Chat",
    updatedAt: new Date(0),
    folder: "/work/app",
    turns: [startTurn(model, 0)],
    queue: [],
    requests: [],
  }
}

test("a streaming reply leaves what the page shows of the chat the same", () => {
  let chat = running()
  const before = readHead(chat)
  for (const delta of ["Hel", "lo", " there"]) {
    chat = applyEvents(chat, [{ type: "text", id: "a", delta }], 1)
    expect(shallow(readHead(chat), before)).toBe(true)
  }
})

test("a reply that ends changes what the page shows", () => {
  const chat = running()
  const ended = applyEvents(
    chat,
    [{ type: "turnEnded", outcome: "completed", message: null }],
    2
  )
  expect(shallow(readHead(ended), readHead(chat))).toBe(false)
  expect(readHead(ended)?.status).toBe("completed")
})

test("typing leaves what the page reads of the draft the same", () => {
  const draft: Draft = { text: "Hi", attachments: [], updatedAt: 1 }
  const typed = { ...draft, text: "Hi there", updatedAt: 2 }
  expect(shallow(readDraftHead(typed), readDraftHead(draft))).toBe(true)
})

test("emptying the draft changes what the page reads of it", () => {
  const draft: Draft = { text: "Hi", attachments: [], updatedAt: 1 }
  const emptied = { ...draft, text: " " }
  expect(readDraftHead(emptied)?.hasText).toBe(false)
  expect(shallow(readDraftHead(emptied), readDraftHead(draft))).toBe(false)
})
