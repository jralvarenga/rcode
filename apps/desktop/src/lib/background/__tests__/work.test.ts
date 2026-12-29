import { expect, test } from "bun:test"

import {
  countWork,
  findNotices,
  listBusy,
  pendingNotices,
  phoneStateOf,
} from "@/lib/background/work"
import type { ChatTurn, Conversation } from "@/models/chat"

type Status = ChatTurn["status"]

const subagent = (status: "running" | "completed") =>
  ({
    type: "tool",
    id: "s",
    startedAt: 0,
    tool: { id: "s", kind: "agent", subject: "Look around", status },
  }) as unknown as ChatTurn["parts"][number]

const chat = (
  id: string,
  status?: Status,
  more: Partial<Conversation> = {},
  parts: ChatTurn["parts"] = []
) =>
  ({
    id,
    title: `Chat ${id}`,
    turns: status ? [{ id: `${id}-1`, status, parts }] : [],
    queue: [],
    requests: [],
    ...more,
  }) as unknown as Conversation

const request = (id: string, type = "permission") =>
  ({ id, type }) as unknown as Conversation["requests"][number]

const chats = (...all: Conversation[]) =>
  Object.fromEntries(all.map((chat) => [chat.id, chat]))

const bodies = (before: Conversation, after: Conversation) =>
  findNotices(chats(before), chats(after)).map(({ body }) => body)

test("counts the agents that quitting would stop", () => {
  const all = chats(
    chat("a", "running"),
    chat("b", "running", { requests: [request("r")] }),
    chat("c", "completed"),
    // Its reply ended, but the subagent it started goes on.
    chat("d", "completed", {}, [subagent("running")]),
    chat("e", "completed", {}, [subagent("completed")]),
    chat("f")
  )
  expect(countWork(all)).toEqual({ working: 2, waiting: 1 })
  expect(listBusy(all).map(({ id }) => id)).toEqual(["a", "b", "d"])
  expect(countWork({})).toEqual({ working: 0, waiting: 0 })
})

test("a watch is saved, so it doesn't keep rcode open", () => {
  const watches = [{ status: "watching" }] as Conversation["watches"]
  expect(countWork(chats(chat("a", "completed", { watches })))).toEqual({
    working: 0,
    waiting: 0,
  })
})

test("says when an agent finishes or fails, but not when it was stopped", () => {
  const running = chat("a", "running")
  expect(findNotices(chats(running), chats(chat("a", "completed")))).toEqual([
    { chatId: "a", title: "Chat a", body: "The agent finished." },
  ])
  expect(bodies(running, chat("a", "failed"))).toEqual([
    "The agent stopped because of an error.",
  ])
  expect(bodies(running, chat("a", "interrupted"))).toEqual([])
})

test("an agent isn't finished while its subagents work", () => {
  const busy = chat("a", "completed", {}, [subagent("running")])
  expect(bodies(chat("a", "running"), busy)).toEqual([])
  const done = chat("a", "completed", {}, [subagent("completed")])
  expect(bodies(busy, done)).toEqual(["The agent finished."])
})

test("reports outstanding requests for both chats and delegated tasks", () => {
  const waiting = chat("a", "running", {
    requests: [request("r"), request("q", "question")],
  })
  const task = chat("t", "running", {
    delegation: { parentId: "a" } as Conversation["delegation"],
    requests: [request("r")],
  })
  expect(pendingNotices(chats(waiting, task))).toEqual([
    {
      chatId: "a",
      requestId: "r",
      title: "Chat a",
      body: "The agent needs your approval to go on.",
    },
    {
      chatId: "a",
      requestId: "q",
      title: "Chat a",
      body: "The agent has a question for you.",
    },
    {
      chatId: "t",
      requestId: "r",
      title: "Chat t",
      body: "The agent needs your approval to go on.",
    },
  ])
  expect(pendingNotices(chats(chat("a", "running")))).toEqual([])
})

test("reports a repeated request once per chat", () => {
  const alpha = chat("a", "running", { requests: [request("r"), request("r")] })
  const beta = chat("b", "running", { requests: [request("r")] })

  expect(
    pendingNotices(chats(alpha, beta)).map(({ chatId }) => chatId)
  ).toEqual(["a", "b"])
})

test("a chat read from disk or changed after its reply says nothing", () => {
  expect(findNotices({}, chats(chat("a", "completed")))).toEqual([])
  const renamed = chat("a", "completed", { title: "New" })
  expect(bodies(chat("a", "completed"), renamed)).toEqual([])
})

test("only the chat that handed out a task says it finished", () => {
  const delegation = { parentId: "a" } as Conversation["delegation"]
  const task = (status: Status) => chat("t", status, { delegation })
  const working = chats(chat("a", "running"), task("running"))
  const waits = chats(chat("a", "completed"), task("running"))
  expect(findNotices(working, waits)).toEqual([])
  const told = chats(chat("a", "completed"), task("completed"))
  expect(findNotices(waits, told)).toEqual([])
  const woken = chats(chat("a", "running"), task("completed"))
  expect(findNotices(woken, told).map(({ chatId }) => chatId)).toEqual(["a"])
})

test("a secret card left after its reply is saved, so it doesn't keep rcode open", () => {
  const all = chats(
    chat("a", "running", { requests: [request("r", "secret")] }),
    chat("b", "completed", { requests: [request("s", "secret")] }),
    chat("c", "interrupted", { requests: [request("t", "secret")] })
  )
  expect(listBusy(all).map(({ id }) => id)).toEqual(["a"])
  expect(countWork(all)).toEqual({ working: 0, waiting: 1 })
  // The person still hears that it waits.
  expect(pendingNotices(all)).toHaveLength(3)
})

const phase = (one: Conversation, ...others: Conversation[]) =>
  phoneStateOf(one, chats(one, ...others))?.phase

test("the phone shows what an agent does by the notifications' rules", () => {
  expect(phase(chat("a", "running"))).toBe("running")
  expect(phase(chat("a", "completed"))).toBe("completed")
  expect(phase(chat("a", "failed"))).toBe("failed")
  const limit = { kind: "session" } as unknown as Conversation["limit"]
  expect(phase(chat("a", "completed", {}, []), chat("b"))).toBe("completed")
  expect(phase(chat("a", "interrupted", { limit }))).toBe("failed")
  // Someone stopped it, and knows.
  expect(phase(chat("a", "interrupted"))).toBeUndefined()
  expect(phase(chat("a"))).toBeUndefined()
  // Its subagents still work.
  expect(phase(chat("a", "completed", {}, [subagent("running")]))).toBe(
    "running"
  )
  const waiting = chat("a", "running", {
    requests: [request("r"), request("q", "question")],
  })
  expect(phoneStateOf(waiting, chats(waiting))).toEqual({
    phase: "waiting_for_input",
    waitId: "r q",
  })
  const secret = chat("a", "running", { requests: [request("s", "secret")] })
  expect(phase(secret)).toBe("waiting_for_input")
  expect(phase(chat("a", "running", { requests: [request("r")] }))).toBe(
    "waiting_for_approval"
  )
})

test("archived and settled chats leave the phone", () => {
  const archivedAt = new Date()
  const settledAt = new Date()
  expect(phase(chat("a", "completed", { archivedAt }))).toBeUndefined()
  expect(phase(chat("a", "failed", { settledAt }))).toBeUndefined()
  // What goes on still shows.
  expect(phase(chat("a", "running", { settledAt }))).toBe("running")
})

test("a task only shows when it needs an answer, through its parent", () => {
  const delegation = { parentId: "a" } as Conversation["delegation"]
  const task = (status: Status, more: Partial<Conversation> = {}) =>
    chat("t", status, { delegation, ...more })
  expect(phase(task("completed"), chat("a", "running"))).toBeUndefined()
  // The parent has finished once its tasks have.
  expect(phase(chat("a", "completed"), task("running"))).toBe("running")
  expect(phase(chat("a", "completed"), task("completed"))).toBe("completed")
  const asks = task("running", { requests: [request("r")] })
  expect(phase(chat("a", "completed"), asks)).toBe("waiting_for_approval")
})
