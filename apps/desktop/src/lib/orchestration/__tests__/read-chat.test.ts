import { expect, test } from "bun:test"

import { listItems, readItem, readPage } from "@/lib/orchestration/read-chat"
import type { ChatTurn, Conversation, ReplyPart } from "@/models/chat"

const text = (text: string) =>
  ({ id: text, type: "text", text, startedAt: 1 }) as ReplyPart
const command = {
  id: "run",
  type: "tool",
  startedAt: 1,
  tool: {
    id: "run",
    kind: "command",
    subject: "bun test",
    status: "done",
    output: "3 pass",
    diffs: [],
    parentId: null,
  },
} as ReplyPart
const thought = { ...text("Hmm"), type: "thinking" } as ReplyPart

function turn(prompt: string, parts: ReplyPart[], rest = {}): ChatTurn {
  return {
    id: prompt,
    startedAt: 1,
    endedAt: 2,
    status: "completed",
    model: { name: "Opus" },
    prompt: { text: prompt, attachments: [] },
    parts,
    ...rest,
  } as unknown as ChatTurn
}

const chat = (...turns: ChatTurn[]) =>
  ({ id: "a", folder: "/work/app", turns }) as unknown as Conversation

const page = { view: "messages", limit: 2, maxChars: 1000 } as const
const ids = ({ items }: { items: { item: string }[] }) =>
  items.map(({ item }) => item)

test("goes back from the latest items to the first, each once", () => {
  const long = chat(
    turn("One", [thought, text("First")]),
    turn("Two", [command, text("Second")]),
    turn("Three", [])
  )
  const latest = readPage(long, page)
  expect(ids(latest)).toEqual(["1.2", "2.0"])
  expect(latest.newer).toBeUndefined()
  const middle = readPage(long, { ...page, before: latest.older })
  expect(ids(middle)).toEqual(["0.2", "1.0"])
  const first = readPage(long, { ...page, before: middle.older })
  expect(ids(first)).toEqual(["0.0"])
  expect(first.older).toBeUndefined()
})

test("goes on from the start, and stays in place while the chat grows", () => {
  const one = turn("One", [text("First")])
  const start = readPage(chat(one), { ...page, after: "start" })
  expect(start).toMatchObject({ older: undefined, newer: undefined })
  const grown = chat(one, turn("Two", [text("Second")]))
  expect(ids(readPage(grown, { ...page, after: "0.1" }))).toEqual([
    "1.0",
    "1.1",
  ])
})

test("reads on from a message, one with nothing to show too", () => {
  const long = chat(
    turn("One", []),
    turn("", [thought]),
    turn("Three", [text("Third")])
  )
  const read = readPage(long, { ...page, turn: 1 })
  expect(ids(read)).toEqual(["2.0", "2.1"])
  expect(read.older).toBe("2.0")
  expect(() => readPage(long, { ...page, turn: 3 })).toThrow("has 3 messages")
  expect(() => readPage(long, { ...page, turn: 1, before: "2.0" })).toThrow(
    "only one"
  )
})

test("activity adds what was done, without thoughts", () => {
  const edit = {
    path: "/work/app/src/a.ts",
    change: "edited",
    lines: ["-old", "+new"],
    added: 1,
    removed: 1,
  }
  const items = listItems(
    chat(
      turn("One", [thought, command], {
        changes: [edit],
        status: "failed",
        error: "Lost",
      })
    ),
    "activity"
  )
  expect(items.map(({ type, text }) => [type, text])).toEqual([
    ["message", "One"],
    ["tool", "Ran bun test\n3 pass"],
    ["changes", "edited src/a.ts (+1 -1)\n-old\n+new"],
    ["error", "Lost"],
  ])
})

test("says what isn't finished, and closes a reply only once all of it is", () => {
  const { endedAt: _, ...writing } = text("So far")
  const reply = turn("One", [writing as ReplyPart], { status: "running" })
  expect(listItems(chat(reply), "messages").at(-1)).toMatchObject({
    item: "0.1",
    isRunning: true,
  })
  const subagent = structuredClone(command) as typeof command
  if (subagent.type === "tool") subagent.tool.status = "running"
  const failed = { status: "failed", error: "Lost" }
  const types = (part: ReplyPart) =>
    listItems(chat(turn("One", [part], failed)), "activity").map(
      ({ type }) => type
    )
  expect(types(subagent)).toEqual(["message", "tool"])
  expect(types(command)).toEqual(["message", "tool", "error"])
})

test("a text that was cut can be read to its end", () => {
  const whole = `${"a".repeat(99)}🐈${"b".repeat(30_000)}`
  const long = chat(turn("One", [text(whole)]))
  const [cut] = readPage(long, { ...page, limit: 1, maxChars: 100 }).items
  // The emoji isn't split in two.
  expect(cut).toMatchObject({ item: "0.1", nextTextOffset: 99 })
  let read = cut?.text ?? ""
  let next = cut?.nextTextOffset
  while (next) {
    const more = readItem(long, "0.1", next)
    read += more.text
    next = more.nextTextOffset
  }
  expect(read).toBe(whole)
})

test("long items make a page shorter, and none is skipped", () => {
  const long = "x".repeat(20_000)
  const big = chat(turn("One", [text(long), text(long), text(long)]))
  const wide = { ...page, limit: 50, maxChars: 20_000 }
  const latest = readPage(big, wide)
  expect(ids(latest)).toEqual(["0.2", "0.3"])
  expect(ids(readPage(big, { ...wide, before: latest.older }))).toEqual([
    "0.0",
    "0.1",
  ])
})

test("an item that isn't there is an error", () => {
  const short = chat(turn("One", []))
  expect(() => readPage(short, { ...page, before: "9.0" })).toThrow("no item")
  expect(() => readItem(short, "9.0", 0)).toThrow("no item")
  expect(() => readItem(short, "0.0", 50)).toThrow("ends at 3")
})

test("a reply whose steps were deleted says so when activity is read", () => {
  const cleaned = chat(turn("Fix it", [text("Fixed")], { deletedSteps: 3 }))

  expect(listItems(cleaned, "activity").map(({ text }) => text)).toContain(
    "[Deleted 3 steps to save space. What this reply thought and ran before isn't kept.]"
  )
  expect(
    listItems(cleaned, "messages").some(({ type }) => type === "notice")
  ).toBe(false)
})
