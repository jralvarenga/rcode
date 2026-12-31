import { expect, test } from "bun:test"

import type { TurnRow } from "@/lib/chat/thread-rows"
import type { ChatModel, ChatTurn, Conversation } from "@/models/chat"

// What it imports listens to the window.
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: () => undefined,
  localStorage: { getItem: () => null, setItem: () => undefined },
})
const { applyEvents, startTurn } = await import("@/lib/chat/events")
const { describeTurns, isSameTurnRow } = await import("@/lib/chat/thread-rows")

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

function turn(index: number, status: ChatTurn["status"]): ChatTurn {
  return {
    ...startTurn(model, index),
    id: `t${index}`,
    status,
    prompt: {
      id: `p${index}`,
      text: `Message ${index}`,
      attachments: [],
      model,
      access: "ask",
    },
  }
}

function chatWith(turns: ChatTurn[]): Conversation {
  return {
    id: "chat",
    title: "Chat",
    updatedAt: new Date(0),
    folder: undefined,
    turns,
    queue: [],
    requests: [],
  }
}

/** The rows that show something else than before, by index. */
function changed(before: TurnRow[], after: TurnRow[]): number[] {
  return before.flatMap((row, index) => {
    const next = after[index]
    return next && isSameTurnRow(row, next) ? [] : [index]
  })
}

const finished = [0, 1, 2, 3, 4].map((index) => turn(index, "completed"))

test("a streaming reply changes only its own row", () => {
  let chat = chatWith([...finished, turn(5, "running")])
  const before = describeTurns(chat)
  for (const delta of ["Hel", "lo"]) {
    chat = applyEvents(chat, [{ type: "text", id: "a", delta }], 9)
  }
  expect(changed(before, describeTurns(chat))).toEqual([5])
})

test("a reply that ends changes only its own row", () => {
  const chat = chatWith([...finished, turn(5, "running")])
  const ended = applyEvents(
    chat,
    [{ type: "turnEnded", outcome: "completed", message: null }],
    9
  )
  expect(changed(describeTurns(chat), describeTurns(ended))).toEqual([5])
})

test("a new message changes the row that stops being last, and the one before only lets its edges cut", () => {
  const chat = chatWith(finished)
  const before = describeTurns(chat)
  const after = describeTurns(chatWith([...finished, turn(5, "running")]))
  expect(changed(before, after)).toEqual([3, 4])
  expect({ ...before[3], isNearEnd: false }).toEqual({
    ...after[3],
    isNearEnd: false,
  } as TurnRow)
})

test("a message from another model is marked with a checkpoint", () => {
  const other = { ...model, id: "openai:x", agent: "openai" as const }
  const switched = { ...turn(1, "completed"), model: other }
  const rows = describeTurns(chatWith([turn(0, "completed"), switched]))
  expect(rows.map(({ switchesModel }) => switchesModel)).toEqual([false, true])
})
