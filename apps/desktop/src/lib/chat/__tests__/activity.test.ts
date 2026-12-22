import { expect, test } from "bun:test"

import { toBlocks, waitBlock } from "@/lib/chat/activity"
import type { ReplyPart } from "@/models/chat"

const thought = (id: string, endedAt?: number): ReplyPart => ({
  type: "thinking",
  id,
  text: "",
  startedAt: 0,
  endedAt,
})
const text = (id: string): ReplyPart => ({
  type: "text",
  id,
  text: id,
  startedAt: 0,
})
const plan: ReplyPart = { type: "plan", id: "p", startedAt: 0, steps: [] }
const tool: ReplyPart = {
  type: "tool",
  id: "t",
  startedAt: 0,
  tool: {
    id: "t",
    kind: "read",
    subject: "a",
    status: "done",
    output: null,
    diffs: [],
    parentId: null,
  },
}
const ids = (parts: ReplyPart[]) => toBlocks(parts).map(({ id }) => id)

test("waiting turns into the work that follows it", () => {
  expect(waitBlock([], [], 0).id).toBe(ids([thought("a")])[0] ?? "")
  const parts = [thought("a"), plan]
  const wait = waitBlock(parts, toBlocks(parts), 0)
  expect(ids([...parts, tool]).at(-1)).toBe(wait.id)
})

test("blocks keep their id when a short thought drops out", () => {
  const before = ids([thought("a"), tool, text("x"), tool])
  expect(ids([thought("a", 10), tool, text("x"), tool])).toEqual(before)
})
