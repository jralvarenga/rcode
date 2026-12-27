import { expect, test } from "bun:test"

import { replyText, transcript } from "@/lib/chat/reply-text"
import type { ChatTurn, ReplyPart } from "@/models/chat"

const text = (value: string): ReplyPart => ({
  type: "text",
  id: value,
  startedAt: 0,
  text: value,
})

function turn(id: string, asked: string | undefined, ...parts: ReplyPart[]) {
  return {
    id,
    model: { name: "Opus" },
    prompt: asked === undefined ? undefined : { text: asked },
    parts,
  } as unknown as ChatTurn
}

test("a reply's text leaves out thoughts and empty parts", () => {
  const thought: ReplyPart = { ...text("hm"), type: "thinking" } as ReplyPart
  expect(
    replyText(turn("a", "x", thought, text("One"), text(" "), text("Two")))
  ).toBe("One\n\nTwo")
})

test("a transcript ends with the reply it was asked for", () => {
  const turns = [
    turn("a", "Hi", text("Hello")),
    turn("b", undefined, text("Done")),
    turn("c", "More", text("No")),
  ]
  expect(transcript(turns, "b")).toBe(
    "## You\n\nHi\n\n## Opus\n\nHello\n\n## Opus\n\nDone"
  )
})
