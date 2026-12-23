import { describe, expect, test } from "bun:test"

import { parseEvents } from "@/lib/agents/session"
import { toBlocks } from "@/lib/chat/activity"
import { applyEvents, startTurn } from "@/lib/chat/events"
import {
  findSubagent,
  parseTab,
  runningSubagents,
  subagentTab,
  tabsOf,
} from "@/lib/chat/subagents"
import type { ChatModel, Conversation } from "@/models/chat"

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
  })

  test("a chat's subagent tabs close with it, and no other chat's", () => {
    const open = ["chat", "chat/a", "other", "other/b", "chat/c"]
    expect(tabsOf(open, ["chat"])).toEqual(["chat", "chat/a", "chat/c"])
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
    const ended = applyEvents(
      chat,
      parseEvents([{ type: "turnEnded", outcome: "completed", message: null }]),
      2
    )
    expect(runningSubagents(ended)).toEqual([])
  })

  test("saved chats from before subagents still load", () => {
    const events = parseEvents([tool("old")])
    expect(events).toHaveLength(1)
  })
})
