import { expect, test } from "bun:test"

import {
  folderChatOf,
  readSideQuestion,
  settleTurn,
  sideContext,
  turnsUntil,
} from "@/lib/side-chats/context"
import type { ChatModel, ChatTurn, Conversation } from "@/models/chat"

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

test("knows the chat up to the turn it started at", () => {
  const turns = [turn("a"), turn("b"), turn("c")]
  expect(turnsUntil(turns, "b").map(({ id }) => id)).toEqual(["a", "b"])
  // One that was edited away since leaves what is there now.
  expect(turnsUntil(turns, "gone")).toHaveLength(3)
  expect(turnsUntil(turns, undefined)).toHaveLength(3)
})

test("a side chat's context is its chat up to it, and no other chat has one", () => {
  const parent = { turns: [turn("a"), turn("b"), turn("c")] } as Conversation
  const sideOf = { chatId: "p", turnId: "b" }
  const known = sideContext({ sideOf }, { p: parent })
  expect(known.map(({ id }) => id)).toEqual(["a", "b"])
  expect(sideContext({}, { p: parent })).toEqual([])
  expect(sideContext({ sideOf }, {})).toEqual([])
})

test("a copied reply that was being written ends there", () => {
  const running = turn("a", { status: "running", endedAt: undefined })
  expect(settleTurn(running, 5)).toMatchObject({
    status: "interrupted",
    endedAt: 5,
  })
  const over = turn("b")
  expect(settleTurn(over, 5)).toBe(over)
})

test("a side chat without a project works in its chat's folder", () => {
  expect(
    folderChatOf({ id: "s", folder: undefined, sideOf: { chatId: "c" } })
  ).toBe("c")
  expect(
    folderChatOf({ id: "s", folder: "/app", sideOf: { chatId: "c" } })
  ).toBe("s")
  expect(folderChatOf({ id: "c", folder: undefined })).toBe("c")
})
