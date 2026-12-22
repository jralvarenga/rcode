import { expect, test } from "bun:test"

import { withHandoff } from "@/lib/chat/handoff"
import type { ChatAttachment, ChatModel, ChatTurn } from "@/models/chat"

const model = { id: "m", agent: "claude", name: "Opus" } as ChatModel

function turn(text: string, attachments: ChatAttachment[] = []): ChatTurn {
  return {
    id: text.slice(0, 5),
    model,
    status: "completed",
    startedAt: 0,
    parts: [{ type: "text", id: "a", text: "Sure", startedAt: 0 }],
    prompt: {
      id: "p",
      text,
      attachments,
      model,
      effort: undefined,
      access: "ask",
    },
  }
}

test("a chat without earlier messages is sent as it is", () => {
  expect(withHandoff("Hi", [])).toEqual({ text: "Hi", attachments: [] })
})

test("passes on the messages and their files", () => {
  const file: ChatAttachment = {
    id: "f",
    chatId: "c",
    name: "plan.png",
    size: 1,
    type: "image/png",
    kind: "image",
  }
  const { text, attachments } = withHandoff("Next", [turn("Look", [file])])
  expect(text).toContain("User: Look\n[Attached: plan.png]")
  expect(text).toEndWith("Next")
  expect(attachments).toEqual([file])
})

test("keeps the end of a last message that is too long", () => {
  const { text } = withHandoff("Next", [turn("old"), turn("x".repeat(30_000))])
  expect(text).toContain(", Opus): Sure")
  expect(text).not.toContain("User: old")
  expect(text).toContain("\n\n…x")
  expect(text.length).toBeLessThan(24_500)
})

test("says what was done and where it stopped", () => {
  const tool = {
    id: "t",
    kind: "command" as const,
    subject: "bun test",
    status: "failed" as const,
    output: "1 fail",
    diffs: [],
    parentId: null,
  }
  const diffs = [
    {
      path: "/w/src/a.ts",
      change: "edited" as const,
      lines: [],
      starts: [],
      added: 3,
      removed: 1,
      isBinary: false,
    },
  ]
  const parts = [
    { ...tool, id: "e", kind: "edit" as const, status: "done" as const, diffs },
    tool,
    { ...tool, id: "n", subject: "hidden", parentId: "t" },
  ].map((tool) => ({ type: "tool" as const, id: tool.id, tool, startedAt: 0 }))
  const stopped = { ...turn("Fix it"), parts, status: "interrupted" as const }
  const { text } = withHandoff("Go on", [stopped], "/w")
  expect(text).toContain("[Edited src/a.ts (+3 -1)]")
  expect(text).toContain("[Failed to run bun test:\n1 fail]")
  expect(text).toContain("stopped this before it was finished")
  expect(text).not.toContain("hidden")
})
