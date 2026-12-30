import { afterAll, beforeEach, expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, Prompt } from "@/models/chat"
import type { ScheduledTask } from "@/models/orchestration"
import type { Project } from "@/models/project"

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: { command: string; args: Record<string, unknown> }[] = []
const callbacks: ((message: unknown) => void)[] = []
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: (callback: (message: unknown) => void) =>
      callbacks.push(callback) - 1,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args })
      if (command === "restore_worktree") return false
      if (command === "pull_requests") return pullRequests(args)
      return null
    },
  },
}

/** The branch `a` of the app project has a pull request, and nothing else. */
function pullRequests({ folder, wanted }: Record<string, unknown>) {
  if (folder !== "/w" || !(wanted as string[]).includes("a")) return []
  return [
    {
      wanted: "a",
      number: 7,
      title: "A",
      url: "https://github.com/o/app/pull/7",
      headRef: "a",
      headSha: "1",
      mergeable: "mergeable",
      isMine: true,
      state: "open",
    },
  ]
}

const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  await flushHistory()
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})
const { closeLeftAgents, sendPrompt, startChat, useChatStore, undoTurn } =
  await import("@/lib/chat/store")
await closeLeftAgents()
const { flushHistory } = await import("@/lib/chat/history")
const { moveBlocker, moveToProject, readsFolder } = await import(
  "@/lib/chat/project-move"
)
const { startSideChat } = await import("@/lib/side-chats/store")
const { useProjectStore } = await import("@/lib/projects/store")
const { useScheduleStore } = await import("@/lib/orchestration/schedules")

const model = {
  id: "claude:m",
  agent: "claude",
  cliId: "m",
  name: "Opus",
  efforts: [],
} as unknown as ChatModel
const tree = "/trees/w/a"
const projects = [
  { id: "app", name: "app", folders: ["/w"] },
  { id: "api", name: "api", folders: ["/api", "/api-docs"] },
] as unknown as Project[]

function prompt(id: string): Prompt {
  return { id, text: id, attachments: [], model, access: "ask" }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const called = (name: string) =>
  calls.filter(({ command }) => command === name).map(({ args }) => args)
const getChat = () => useChatStore.getState().chats[chat]

let chat = ""
const received = new Map<unknown, number>()

/** Ends the reply of the session that was opened last. */
async function finish(): Promise<void> {
  const events: SessionEvent[] = [
    { type: "turnStarted" },
    { type: "turnEnded", outcome: "completed", message: null },
  ]
  const channel = called("open_session").at(-1)?.events as { id: number }
  const index = received.get(channel) ?? 0
  received.set(channel, index + 1)
  callbacks[channel.id]?.({ message: { seq: index + 1, events }, index })
  await settle()
}

/** A chat of the app project, answered once in a worktree of it. */
async function answerOne(): Promise<void> {
  startChat({
    chatId: chat,
    folder: "/w",
    workspace: { kind: "worktree", path: tree, branch: "a" },
    prompt: prompt("one"),
  })
  await settle()
  await finish()
}

beforeEach(() => {
  calls.length = 0
  chat = crypto.randomUUID()
  useChatStore.setState({ chats: {}, saved: {}, drafts: {} })
  useProjectStore.setState({ projects })
  useScheduleStore.setState({ tasks: [] })
})

test("a chat moves to another project's main checkout, and its files stay", async () => {
  await answerOne()
  const answered = getChat()
  if (!answered) throw new Error("No chat")
  useChatStore.setState(({ chats }) => ({
    chats: { ...chats, [chat]: { ...answered, branch: "a" } },
  }))
  await moveToProject(chat, "/api")
  const moved = getChat()
  expect(moved?.folder).toBe("/api")
  expect(moved?.worktree).toBeUndefined()
  expect(moved?.branch).toBeUndefined()
  // Its agent starts over there, told the rest by a handoff.
  expect(moved?.thread).toBeUndefined()
  expect(moved?.projectMoves).toEqual([
    { at: expect.any(Number), from: "/w", fromWorktree: tree, to: "/api" },
  ])
  // The branch stays behind, but not its pull request.
  await new Promise((resolve) => setTimeout(resolve, 60))
  expect(getChat()?.pullRequests).toEqual([
    { url: "https://github.com/o/app/pull/7" },
  ])
  // Nothing on disk was asked to move or go.
  expect(called("remove_worktree")).toEqual([])
  expect(called("clean_worktree")).toEqual([])
})

test("the next message tells the new agent where the chat came from", async () => {
  await answerOne()
  await moveToProject(chat, undefined)
  expect(getChat()?.folder).toBeUndefined()
  sendPrompt(chat, undefined, prompt("two"))
  await settle()
  const sent = JSON.stringify(called("send_turn").at(-1))
  expect(sent).toContain("out of its project")
  expect(sent).toContain(tree)
})

test("replies from before a move can't be undone from its new project", async () => {
  await answerOne()
  await moveToProject(chat, "/api")
  await expect(undoTurn(chat, "one")).rejects.toThrow("project the chat left")
})

test("its scheduled tasks follow it", async () => {
  await answerOne()
  const task = { id: "t", chatId: chat, folder: "/w" } as ScheduledTask
  const other = { id: "o", chatId: "else", folder: "/w" } as ScheduledTask
  useScheduleStore.setState({ tasks: [task, other] })
  await moveToProject(chat, "/api")
  expect(useScheduleStore.getState().tasks).toEqual([
    { ...task, folder: "/api" },
    other,
  ])
  expect(called("save_schedule").map(({ id }) => id)).toEqual(["t"])
})

test("moving it within its project, or to a project that's gone, changes nothing", async () => {
  await answerOne()
  await moveToProject(chat, "/w")
  expect(getChat()?.worktree).toBe(tree)
  await expect(moveToProject(chat, "/elsewhere")).rejects.toThrow(
    "doesn’t exist anymore"
  )
  // Only a project's first folder is where a chat moves to.
  await expect(moveToProject(chat, "/api-docs")).rejects.toThrow()
  expect(getChat()?.projectMoves).toBeUndefined()
})

test("a chat at work, or part of another, can't move", async () => {
  startChat({
    chatId: chat,
    folder: "/w",
    workspace: { kind: "checkout" },
    prompt: prompt("one"),
  })
  await settle()
  const working = getChat()
  if (!working) throw new Error("No chat")
  expect(moveBlocker(working)).toContain("Finish or stop")
  await expect(moveToProject(chat, "/api")).rejects.toThrow("Finish or stop")
  await finish()
  const done = getChat()
  if (!done) throw new Error("No chat")
  expect(moveBlocker(done)).toBeUndefined()
  expect(moveBlocker({ ...done, sideOf: { chatId: "x" } })).toContain("part of")
  expect(moveBlocker({ ...done, archivedAt: new Date() })).toContain("Restore")
})

test("only watches that read the chat's folder end with a move", () => {
  const watch = (spec: unknown) =>
    ({ spec }) as Parameters<typeof readsFolder>[0]
  expect(readsFolder(watch({ kind: "checks" }))).toBe(true)
  expect(readsFolder(watch({ kind: "command", command: "ls" }))).toBe(true)
  expect(readsFolder(watch({ kind: "pullRequest", pr: "17" }))).toBe(true)
  expect(
    readsFolder(
      watch({ kind: "pullRequest", pr: "https://github.com/a/b/pull/1" })
    )
  ).toBe(false)
  expect(readsFolder(watch({ kind: "file", path: "/w/out.log" }))).toBe(false)
  expect(readsFolder(watch({ kind: "timer" }))).toBe(false)
})

test("a move drops the copies of files kept in the repository it leaves", async () => {
  await answerOne()
  await moveToProject(chat, "/api")
  expect(called("delete_checkpoints")).toEqual([
    { chatId: chat, folder: "/w", turnIds: null },
  ])
})

test("its side chats move with it, and hold it back while they work", async () => {
  await answerOne()
  const side = startSideChat(chat)
  if (!side) throw new Error("No side chat")
  sendPrompt(side, "/w", prompt("aside"))
  await settle()
  const working = getChat()
  if (!working) throw new Error("No chat")
  expect(moveBlocker(working)).toContain("side chats")
  await expect(moveToProject(chat, "/api")).rejects.toThrow("side chats")
  expect(getChat()?.folder).toBe("/w")
  await finish()
  await moveToProject(chat, "/api")
  const moved = useChatStore.getState().chats[side]
  expect(moved?.folder).toBe("/api")
  expect(moved?.worktree).toBeUndefined()
  expect(moved?.thread).toBeUndefined()
  expect(moved?.sideOf?.chatId).toBe(chat)
})
