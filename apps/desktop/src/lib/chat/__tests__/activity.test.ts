import { expect, test } from "bun:test"

import {
  describeDeletedSteps,
  listIntegrations,
  summarize,
  toBlocks,
  toolSubject,
  waitBlock,
} from "@/lib/chat/activity"
import type { AgentTool } from "@/models/agents/session"
import type { ReplyPart, ToolPart } from "@/models/chat"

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

const call = (subject: string, more: Partial<AgentTool> = {}): ToolPart => ({
  type: "tool",
  id: subject,
  startedAt: 0,
  tool: {
    id: subject,
    kind: "other",
    subject,
    status: "done",
    output: null,
    diffs: [],
    parentId: null,
    ...more,
  },
})

test("names an integration the way its CLI presents it", () => {
  const { tool } = call("claude_ai_Vercel · list_teams", {
    integration: {
      name: "Vercel",
      action: "List Teams",
      site: "https://vercel.com",
    },
  })
  expect(toolSubject(tool, undefined)).toBe("Vercel · List Teams")
})

test("names an integration from the call alone", () => {
  const { tool } = call("claude_ai_Vercel · list_teams")
  expect(toolSubject(tool, undefined)).toBe("Vercel · list teams")
})

test("sums up integrations by name, before the rest", () => {
  const vercel = call("claude_ai_Vercel · list_teams")
  const command = call("bun test", { kind: "command" })
  expect(summarize([command, vercel, vercel])).toBe(
    "used Vercel integration, ran a command"
  )
  expect(summarize([vercel, call("linear · list_issues")])).toBe(
    "used Vercel and linear integrations"
  )
})

test("counts neither rcode’s tools nor plain ones as integrations", () => {
  const parts = [call("rcode · list_chats"), call("ToolSearch")]
  expect(listIntegrations(parts)).toEqual([])
  expect(summarize(parts)).toBe("used 2 tools")
})

test("leaves out an integration whose calls all failed", () => {
  const failed = call("linear · list_issues", { status: "failed" })
  expect(listIntegrations([failed])).toEqual([])
})

test("says how many steps of a reply were deleted", () => {
  expect(describeDeletedSteps(1)).toBe("Deleted a step to save space")
  expect(describeDeletedSteps(4)).toBe("Deleted 4 steps to save space")
})
