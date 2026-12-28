import { expect, test } from "bun:test"

import {
  keptTurns,
  readSideQuestion,
  sidePrompt,
  sideTitle,
  turnsUntil,
} from "@/lib/side-chats/context"
import type { ChatModel, ChatTurn, SideChat } from "@/models/chat"

const model = {
  id: "claude:m",
  agent: "claude",
  cliId: "m",
  name: "Opus",
  efforts: [],
} as unknown as ChatModel

function turn(id: string, overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id,
    prompt: { id, text: `asked ${id}`, attachments: [], model, access: "ask" },
    model,
    parts: [{ type: "text", id: `${id}-r`, text: `said ${id}`, startedAt: 1 }],
    status: "completed",
    startedAt: 1,
    endedAt: 2,
    ...overrides,
  }
}

test("reads the question after /btw, and an empty one when nothing follows", () => {
  expect(readSideQuestion("/btw why is it slow?")).toBe("why is it slow?")
  expect(readSideQuestion("  /BTW\n what changed ")).toBe("what changed")
  expect(readSideQuestion("/btw")).toBe("")
  expect(readSideQuestion("/btw   ")).toBe("")
})

test("leaves anything that isn't /btw to the chat", () => {
  expect(readSideQuestion("/btwx no")).toBeUndefined()
  expect(readSideQuestion("by the way /btw")).toBeUndefined()
  expect(readSideQuestion("/plan /btw")).toBeUndefined()
})

test("names a side chat after its first question, on one line", () => {
  expect(sideTitle("why\n  this?")).toBe("why this?")
  const long = sideTitle("a".repeat(200))
  expect(long).toHaveLength(80)
  expect(long.endsWith("…")).toBe(true)
})

test("knows the chat up to the turn it started at", () => {
  const turns = [turn("a"), turn("b"), turn("c")]
  expect(turnsUntil(turns, "b").map(({ id }) => id)).toEqual(["a", "b"])
  // One that was edited away since leaves what is there now.
  expect(turnsUntil(turns, "gone")).toHaveLength(3)
  expect(turnsUntil(turns, undefined)).toHaveLength(3)
})

test("tells a new agent to only read, then the chat, then the question", () => {
  const text = sidePrompt({
    question: "what is left?",
    chatTurns: [
      turn("a"),
      turn("b", { status: "running", endedAt: undefined }),
    ],
    sideTurns: [turn("s")],
    folder: undefined,
  })
  expect(text).toContain("Only read")
  expect(text.indexOf("said a")).toBeLessThan(text.indexOf("said b"))
  expect(text.indexOf("said b")).toBeLessThan(text.indexOf("asked s"))
  expect(text.endsWith("what is left?")).toBe(true)
})

test("a kept side chat starts with the chat up to it, and nothing runs", () => {
  const side: SideChat = {
    id: "side",
    title: "why",
    startedAt: 1,
    fromTurnId: "b",
    turns: [turn("s", { status: "running", endedAt: undefined })],
  }
  const chat = [
    turn("a"),
    turn("b", { status: "running", endedAt: undefined }),
    turn("c"),
  ]
  const { fromChat, fromSide } = keptTurns(chat, side, 5)
  expect(fromChat.map(({ id }) => id)).toEqual(["a", "b"])
  expect(fromChat[1]).toMatchObject({ status: "interrupted", endedAt: 5 })
  expect(fromSide[0]).toMatchObject({ id: "s", status: "interrupted" })
})
