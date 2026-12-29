import { expect, test } from "bun:test"

import {
  isUntouchedImport,
  pickModels,
  toConversation,
} from "@/lib/session-import/conversation"
import type {
  ImportableSession,
  Transcript,
} from "@/models/agents/session-import"
import type { ChatModel } from "@/models/chat"
import { chatDataSchema, turnSchema } from "@/models/history"

const session: ImportableSession = {
  agent: "claude",
  id: "native",
  title: null,
  folder: "/work/app",
  worktree: "/trees/app",
  branch: "fix",
  updatedAt: 9000,
  chatId: null,
}

const model = (cliId: string, isDefault = false): ChatModel => ({
  id: `claude:${cliId}`,
  agent: "claude",
  cliId,
  name: cliId,
  note: null,
  isDefault,
  efforts: [],
  defaultEffort: null,
})

const event = (at: number | null, value: unknown) => ({
  type: "event" as const,
  at,
  event: value,
})
const prompt = (at: number | null, text: string) => ({
  type: "prompt" as const,
  at,
  text,
})
const tool = (id: string, status: string, kind = "command") => ({
  type: "tool",
  tool: {
    id,
    kind,
    subject: "ls",
    status,
    output: null,
    diffs: [],
    parentId: null,
  },
})

function convert(steps: Transcript["steps"], omitted = 0) {
  return toConversation({
    session,
    transcript: { steps, omitted, model: null },
    answeredBy: model("old"),
    model: model("new"),
    effort: undefined,
    access: "ask",
    now: 50_000,
  })
}

test("each message starts a turn that ends with its reply", () => {
  const chat = convert([
    prompt(1000, "Fix it\nplease"),
    event(2000, { type: "text", id: "a", delta: "Done." }),
    prompt(5000, "Thanks"),
    event(6000, { type: "text", id: "b", delta: "Anytime." }),
  ])
  expect(
    chat.turns.map(({ prompt, startedAt, endedAt, status }) => [
      prompt?.text,
      startedAt,
      endedAt,
      status,
    ])
  ).toEqual([
    ["Fix it\nplease", 1000, 2000, "completed"],
    ["Thanks", 5000, 6000, "completed"],
  ])
  expect(chat.title).toBe("Fix it")
  expect(chat.updatedAt.getTime()).toBe(9000)
  expect(chat.askedAt?.getTime()).toBe(5000)
})

test("its agent goes on with the same conversation, in the same checkout", () => {
  const chat = convert([prompt(1000, "Hi")])
  expect(chat).toMatchObject({
    thread: { agent: "claude", id: "native" },
    importedFrom: { agent: "claude", id: "native", turnId: chat.turns[0]?.id },
    folder: "/work/app",
    worktree: "/trees/app",
    branch: "fix",
  })
  expect(chat.turns[0]?.model.cliId).toBe("old")
  expect(chat.turns[0]?.prompt?.model.cliId).toBe("new")
})

test("it comes back whole after a restart, and out of the knowledge", () => {
  const chat = convert([prompt(1000, "Hi"), event(2000, tool("1", "done"))])
  const saved = JSON.parse(JSON.stringify(chat))
  expect(chatDataSchema.parse(saved).importedFrom).toEqual(chat.importedFrom)
  for (const turn of saved.turns) {
    expect(turnSchema.parse(turn).record).toEqual({ skip: true })
  }
})

test("nothing is left working", () => {
  const chat = convert([
    prompt(1000, "Hi"),
    event(2000, tool("1", "running", "agent")),
    prompt(3000, "And?"),
    event(4000, tool("2", "running")),
  ])
  const statuses = chat.turns.flatMap(({ parts }) =>
    parts.map((part) => part.type === "tool" && part.tool.status)
  )
  expect(statuses).toEqual(["done", "done"])
})

test("a subagent that ends later stays in its reply", () => {
  const chat = convert([
    prompt(1000, "Hi"),
    event(2000, tool("1", "running", "agent")),
    event(2500, { type: "turnEnded", outcome: "interrupted", message: null }),
    event(3000, tool("1", "done", "agent")),
  ])
  expect(chat.turns).toHaveLength(1)
})

test("a stop at the end isn’t sent again, but shows in the middle", () => {
  const stop = { type: "turnEnded", outcome: "interrupted", message: null }
  const chat = convert([
    prompt(1000, "One"),
    event(2000, stop),
    prompt(3000, "Two"),
    event(4000, stop),
  ])
  expect(chat.turns.map(({ status }) => status)).toEqual([
    "interrupted",
    "completed",
  ])
})

test("it stays untouched until something is asked in it", () => {
  const chat = convert([prompt(1000, "Hi")])
  expect(isUntouchedImport(chat)).toBe(true)
  const next = convert([prompt(2000, "Go on")]).turns
  expect(isUntouchedImport({ ...chat, turns: [...chat.turns, ...next] })).toBe(
    false
  )
  expect(isUntouchedImport({ turns: chat.turns })).toBe(false)
})

test("says how many messages were left out", () => {
  const chat = convert([prompt(1000, "Hi")], 3)
  expect(chat.turns).toHaveLength(2)
  expect(chat.turns[0]?.parts[0]).toMatchObject({
    type: "notice",
    text: "3 earlier messages aren’t shown here. The agent still has them.",
  })
  expect(chat.title).toBe("Hi")
})

test("a conversation without times uses its last one", () => {
  const chat = convert([
    prompt(null, "Hi"),
    event(null, { type: "text", id: "a", delta: "Hello" }),
  ])
  expect(chat.turns[0]).toMatchObject({ startedAt: 9000, endedAt: 9000 })
})

test("goes on with the model it had while there still is one", () => {
  const models = [model("new", true), model("old")]
  const pick = (used: string | null, from = models) => {
    const picked = pickModels(session, used, from)
    return picked && [picked.answeredBy.cliId, picked.model.cliId]
  }
  expect(pick("old")).toEqual(["old", "old"])
  expect(pick("retired")).toEqual(["retired", "new"])
  expect(pick(null)).toEqual(["new", "new"])
  expect(pick("old", [])).toEqual(["old", "old"])
  expect(pick(null, [])).toBeUndefined()
})
