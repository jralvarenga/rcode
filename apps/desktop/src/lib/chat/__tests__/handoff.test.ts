import { expect, test } from "bun:test"

import { withHandoff } from "@/lib/chat/handoff"
import type { ChatAttachment, ChatModel, ChatTurn } from "@/models/chat"

const model = { id: "m", agent: "claude" } as ChatModel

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
    file: new File(["x"], "plan.png"),
    kind: "image",
  }
  const { text, attachments } = withHandoff("Next", [turn("Look", [file])])
  expect(text).toContain("User: Look\n[Attached: plan.png]")
  expect(text).toEndWith("Next")
  expect(attachments).toEqual([file])
})

test("keeps the end of a last message that is too long", () => {
  const { text } = withHandoff("Next", [turn("old"), turn("x".repeat(30_000))])
  expect(text).toContain("Assistant: Sure")
  expect(text).not.toContain("User: old")
})
