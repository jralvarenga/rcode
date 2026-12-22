import { describe, expect, test } from "bun:test"

import { parseEvents } from "@/lib/agents/session"
import { applyEvents, startTurn } from "@/lib/chat/events"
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

describe("parseEvents", () => {
  test("an unknown event doesn't take the rest of its batch with it", () => {
    const events = parseEvents([
      { type: "somethingNew" },
      { type: "turnEnded", outcome: "completed", message: null },
    ])
    expect(events.map(({ type }) => type)).toEqual(["turnEnded"])
    expect(applyEvents(running(), events, 1).turns[0]?.status).toBe("completed")
  })

  test("anything that isn't a batch is empty", () => {
    expect(parseEvents(null)).toEqual([])
  })
})

describe("applyEvents", () => {
  test("keeps one plan and its explanation while its tasks change", () => {
    const chat = applyEvents(
      running(),
      parseEvents([
        {
          type: "plan",
          explanation: "I'll check the branch.",
          steps: [
            { text: "Look at the changes", status: "running" },
            { text: "Run the tests", status: "pending" },
          ],
        },
        {
          type: "plan",
          steps: [
            { text: "Look at the changes", status: "done" },
            { text: "Run the tests", status: "running" },
          ],
        },
      ]),
      3
    )
    const plans = chat.turns[0]?.parts.filter(({ type }) => type === "plan")
    expect(plans).toEqual([
      {
        type: "plan",
        id: "plan",
        explanation: "I'll check the branch.",
        steps: [
          { text: "Look at the changes", status: "done" },
          { text: "Run the tests", status: "running" },
        ],
        startedAt: 3,
      },
    ])
  })

  test("joins the pieces of a text and closes it at the end", () => {
    const chat = applyEvents(
      running(),
      [
        { type: "text", id: "a", delta: "Hel" },
        { type: "text", id: "a", delta: "lo" },
        { type: "turnEnded", outcome: "completed", message: null },
      ],
      5
    )
    expect(chat.turns[0]?.parts).toEqual([
      { type: "text", id: "a", text: "Hello", startedAt: 5, endedAt: 5 },
    ])
  })

  test("a turn that ends takes its open requests and tools with it", () => {
    const chat = applyEvents(
      running(),
      [
        {
          type: "tool",
          tool: {
            id: "t",
            kind: "command",
            subject: "ls",
            status: "running",
            output: null,
            diffs: [],
            parentId: null,
          },
        },
        { type: "question", id: "q", questions: [] },
        { type: "turnEnded", outcome: "interrupted", message: null },
      ],
      5
    )
    const part = chat.turns[0]?.parts[0]
    expect(chat.requests).toEqual([])
    expect(part?.type === "tool" && part.tool.status).toBe("failed")
  })

  test("a notice ends the thought before it", () => {
    const chat = applyEvents(
      running(),
      [
        { type: "thinking", id: "a", delta: "Hm" },
        { type: "notice", message: "Compacted" },
      ],
      5
    )
    expect(chat.turns[0]?.parts[0]?.endedAt).toBe(5)
  })
})
