import { describe, expect, test } from "bun:test"

import { parseEvents } from "@/lib/agents/session"
import { toBlocks } from "@/lib/chat/activity"
import { applyEvents, settleSubagents, startTurn } from "@/lib/chat/events"
import {
  findSubagent,
  parseTab,
  runningSubagents,
  subagentTab,
  tabsOf,
} from "@/lib/chat/subagents"
import { planTab } from "@/lib/chat/tabs"
import type { ChatModel, Conversation } from "@/models/chat"
import { turnSchema } from "@/models/history"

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
    folder: undefined,
    turns: [startTurn(model, 0)],
    queue: [],
    requests: [],
  }
}

const tool = (id: string, extra: Record<string, unknown> = {}) => ({
  type: "tool",
  tool: {
    id,
    kind: "command",
    subject: "ls",
    status: "running",
    output: null,
    diffs: [],
    parentId: null,
    ...extra,
  },
})

const completed = {
  type: "turnEnded",
  outcome: "completed",
  message: null,
} as const

const agent = (id: string, status = "running") =>
  tool(id, {
    kind: "agent",
    subject: "Find the bug",
    prompt: "Look in src",
    agent: "Explore",
    status,
  })

describe("subagents", () => {
  test("a tab names the chat and the call, whatever the call's id holds", () => {
    const tab = subagentTab("chat", "call/1")
    expect(parseTab(tab)).toEqual({ chatId: "chat", agentId: "call/1" })
    expect(parseTab("chat")).toEqual({ chatId: "chat" })
    // A pull request's link has the separator too.
    const pr = "https://github.com/me/app/pull/1"
    expect(parseTab(pr)).toEqual({ chatId: pr })
    const mr = "https://gitlab.com/g/sub/app/-/merge_requests/1"
    expect(parseTab(mr)).toEqual({ chatId: mr })
    const task = "https://app.clickup.com/t/86abc"
    expect(parseTab(task)).toEqual({ chatId: task })
  })

  test("a chat's subagent and plan tabs close with it, and no other chat's", () => {
    const plan = planTab("chat", "p")
    const open = ["chat", "chat/a", "other", "other/b", "chat/c", plan]
    open.push(planTab("other", "p"))
    expect(tabsOf(open, ["chat"])).toEqual(["chat", "chat/a", "chat/c", plan])
  })

  test("its messages and calls stay out of the reply, and its card stays where it started", () => {
    const chat = applyEvents(
      running(),
      parseEvents([
        { type: "text", id: "t1", delta: "Let me look." },
        agent("a"),
        tool("c", { parentId: "a" }),
        { type: "subagentText", id: "s1", parentId: "a", text: "Reading" },
        { type: "subagentText", id: "s1", parentId: "a", text: "Reading src" },
        { type: "text", id: "t2", delta: "Waiting on it." },
      ]),
      1
    )
    const parts = chat.turns[0]?.parts ?? []
    expect(toBlocks(parts).map(({ type }) => type)).toEqual([
      "text",
      "subagents",
      "text",
    ])
    const subagent = findSubagent(chat, "a")
    expect(subagent?.part.tool.prompt).toBe("Look in src")
    expect(subagent?.steps.map(({ id }) => id)).toEqual(["c", "s1"])
    expect(
      subagent?.steps.find((step) => step.type === "subagentText")
    ).toMatchObject({ text: "Reading src" })
    expect(runningSubagents(chat).map(({ id }) => id)).toEqual(["a"])
  })

  test("only the ones still at work are working", () => {
    const chat = applyEvents(
      running(),
      parseEvents([agent("a"), agent("b"), agent("a", "done")]),
      1
    )
    expect(runningSubagents(chat).map(({ id }) => id)).toEqual(["b"])
  })

  test("a subagent in the background goes on after its reply", () => {
    const started = applyEvents(
      running(),
      parseEvents([agent("a"), tool("ls")]),
      1
    )
    const ended = applyEvents(started, parseEvents([completed]), 2)
    expect(ended.turns[0]?.status).toBe("completed")
    expect(runningSubagents(ended).map(({ id }) => id)).toEqual(["a"])
    const step = ended.turns[0]?.parts.find(({ id }) => id === "ls")
    expect(step).toMatchObject({ tool: { status: "done" } })
    const child = applyEvents(
      started,
      parseEvents([tool("c0", { parentId: "a" }), completed]),
      2
    ).turns[0]?.parts.find(({ id }) => id === "c0")
    expect(child).toMatchObject({ tool: { status: "running" } })

    const later = applyEvents(
      ended,
      parseEvents([
        tool("c", { parentId: "a" }),
        { type: "subagentText", id: "s", parentId: "a", text: "Found it" },
        agent("a", "done"),
      ]),
      3
    )
    expect(findSubagent(later, "a")?.steps.map(({ id }) => id)).toEqual([
      "c",
      "s",
    ])
    expect(runningSubagents(later)).toEqual([])
  })

  test("a stopped reply or a closed session ends its subagents", () => {
    const started = applyEvents(running(), parseEvents([agent("a")]), 1)
    const stopped = applyEvents(
      started,
      parseEvents([{ ...completed, outcome: "interrupted" }]),
      2
    )
    expect(runningSubagents(stopped)).toEqual([])

    const ended = applyEvents(started, parseEvents([completed]), 2)
    const closed = settleSubagents(ended, 3)
    expect(runningSubagents(closed)).toEqual([])
    expect(closed.turns[0]?.parts[0]).toMatchObject({
      tool: { status: "failed" },
      endedAt: 3,
    })
  })

  test("saved replies from before subagents still load", () => {
    const old = {
      id: "t",
      startedAt: 0,
      endedAt: 1,
      model,
      status: "completed",
      parts: [{ ...tool("old"), id: "old", startedAt: 0 }],
    }
    const turn = turnSchema.parse(old)
    expect(turn.parts[0]).toMatchObject({ tool: { id: "old" } })
    expect(turn.parts[0]?.type === "tool" && turn.parts[0].tool.prompt).toBe(
      undefined
    )
  })

  test("a subagent's messages are saved", () => {
    const chat = applyEvents(
      running(),
      parseEvents([
        agent("a"),
        { type: "subagentText", id: "s", parentId: "a", text: "Found it" },
      ]),
      1
    )
    const saved = JSON.parse(JSON.stringify(chat.turns[0]))
    expect(turnSchema.parse(saved).parts).toEqual(chat.turns[0]?.parts ?? [])
  })
})
