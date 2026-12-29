import { expect, test } from "bun:test"

import { startTurn } from "@/lib/chat/events"
import { chatMood, endingMood, toolMood, workMood } from "@/lib/mascot/mood"
import type { AgentTool } from "@/models/agents/session"
import type {
  ChatModel,
  ChatTurn,
  Conversation,
  ReplyPart,
} from "@/models/chat"
import type { Watch } from "@/models/watch"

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

function tool(fields: Partial<AgentTool> = {}): AgentTool {
  return {
    id: "t",
    kind: "command",
    subject: "ls",
    status: "running",
    output: null,
    diffs: [],
    parentId: null,
    ...fields,
  }
}

const toolPart = (fields: Partial<AgentTool> = {}): ReplyPart => ({
  type: "tool",
  id: fields.id ?? "t",
  startedAt: 0,
  tool: tool(fields),
})

function turn(parts: ReplyPart[], mode?: "plan"): ChatTurn {
  const started = startTurn(model, 0, {
    id: "p",
    text: "Do it",
    attachments: [],
    model,
    access: "ask",
    mode,
  })
  return { ...started, parts }
}

function chat(fields: Partial<Conversation> = {}): Conversation {
  return {
    id: "chat",
    title: "Chat",
    updatedAt: new Date(0),
    folder: undefined,
    turns: [],
    queue: [],
    requests: [],
    ...fields,
  }
}

test("each kind of command has a pose of its own", () => {
  expect(toolMood(tool({ subject: "bun test src" }))).toBe("testing")
  expect(toolMood(tool({ subject: "cargo nextest run" }))).toBe("testing")
  expect(toolMood(tool({ subject: 'git commit -m "Fix"' }))).toBe("git-commit")
  expect(toolMood(tool({ subject: "git push -u origin main" }))).toBe("syncing")
  expect(toolMood(tool({ subject: "ls -la" }))).toBe("terminal")
  // A word inside another one isn't a test run.
  expect(toolMood(tool({ subject: "cat contest.txt" }))).toBe("terminal")
})

test("tools show what they do, and a failed one gets debugged", () => {
  expect(toolMood(tool({ kind: "edit" }))).toBe("coding")
  expect(toolMood(tool({ kind: "read" }))).toBe("reading")
  expect(toolMood(tool({ kind: "search" }))).toBe("searching")
  expect(toolMood(tool({ kind: "web" }))).toBe("searching")
  expect(toolMood(tool({ kind: "other" }))).toBe("loading")
  expect(toolMood(tool({ kind: "edit", status: "failed" }))).toBe("debugging")
})

test("a reply shows its latest step, not its subagents' or empty text", () => {
  const thinking: ReplyPart = {
    type: "thinking",
    id: "th",
    text: "",
    startedAt: 0,
  }
  const empty: ReplyPart = { type: "text", id: "x", text: " ", startedAt: 0 }
  const written: ReplyPart = { type: "text", id: "w", text: "Hi", startedAt: 0 }
  expect(workMood(turn([]))).toBe("loading")
  expect(workMood(turn([thinking]))).toBe("thinking")
  expect(workMood(turn([thinking, empty]))).toBe("thinking")
  expect(workMood(turn([thinking, written]))).toBe("coding")
  expect(
    workMood(
      turn([toolPart({ kind: "read" }), toolPart({ id: "s", parentId: "a" })])
    )
  ).toBe("reading")
  expect(
    workMood(turn([toolPart({ kind: "agent", subject: "Explore" })]))
  ).toBe("delegating")
})

test("plan mode plans, whatever it writes", () => {
  const thinking: ReplyPart = {
    type: "thinking",
    id: "th",
    text: "",
    startedAt: 0,
  }
  expect(workMood(turn([], "plan"))).toBe("planning")
  expect(workMood(turn([thinking], "plan"))).toBe("planning")
  expect(
    workMood(turn([{ type: "planDocument", id: "d", text: "", startedAt: 0 }]))
  ).toBe("planning")
})

test("a chat waits, works, sleeps off a limit or rests", () => {
  expect(chatMood(undefined)).toBeUndefined()
  expect(chatMood(chat())).toBeUndefined()
  expect(
    chatMood(
      chat({
        turns: [turn([toolPart({ kind: "edit" })])],
        requests: [{ type: "question", id: "q", questions: [] }],
      })
    )
  ).toBe("awaiting-approval")
  expect(chatMood(chat({ turns: [turn([toolPart({ kind: "edit" })])] }))).toBe(
    "coding"
  )
  expect(
    chatMood(chat({ turns: [turn([])], preparing: "Making the worktree" }))
  ).toBe("loading")
  const done = { ...turn([]), status: "completed" as const }
  expect(chatMood(chat({ turns: [done] }), true)).toBe("delegating")
  expect(
    chatMood(chat({ turns: [done], limit: { resetsAt: Date.now() + 60_000 } }))
  ).toBe("nap")
  expect(chatMood(chat({ turns: [done], limit: { isOver: true } }))).toBe(
    undefined
  )
})

test("how a reply ends is a moment of its own", () => {
  expect(endingMood("completed")).toBe("success")
  expect(endingMood("failed")).toBe("error")
  expect(endingMood("interrupted")).toBe("ear-twitch")
  expect(endingMood("running")).toBeUndefined()
})

test("a command is told by what it runs, not by a word in it", () => {
  const poses = {
    "cd apps/desktop && bun run test:unit": "testing",
    "bunx vitest run": "testing",
    "cargo test chat_": "testing",
    "ls tests": "terminal",
    "cat docs/test.md": "terminal",
    "bun install && ls test": "terminal",
    "git -C ../app commit -m 'Fix it'": "git-commit",
    "git -c user.name=me --no-pager push origin main": "syncing",
    "git log --oneline": "terminal",
    "git merge-base HEAD main": "terminal",
    "git -C 'a b' commit": "git-commit",
    "CI=1 bunx vitest run": "testing",
    "cat jest.config.js": "terminal",
    "bun add -d vitest": "terminal",
  } as const
  for (const [subject, pose] of Object.entries(poses))
    expect(`${subject}: ${toolMood(tool({ subject }))}`).toBe(
      `${subject}: ${pose}`
    )
})

test("a long command is read at once", () => {
  const options = Array.from({ length: 60 }, (_, at) => `--opt-${at}`)
  const subject = `git ${options.join(" ")} status`
  const started = performance.now()
  expect(toolMood(tool({ subject }))).toBe("terminal")
  expect(performance.now() - started).toBeLessThan(100)
})

test("a watch looks around, and waits for the person while it isn't allowed", () => {
  const watch = (status: Watch["status"]): Watch => ({
    id: "w",
    turnId: "t",
    source: "",
    status,
    createdAt: 0,
    until: 0,
    errors: 0,
    events: [],
  })
  expect(chatMood(chat({ watches: [watch("watching")] }))).toBe("look-around")
  expect(chatMood(chat({ watches: [watch("approval")] }))).toBe(
    "awaiting-approval"
  )
})
