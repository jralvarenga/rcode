import { afterAll, beforeEach, expect, test } from "bun:test"

import type { ChatSummary, Draft } from "@/models/chat"
import type { Project } from "@/models/project"

type Call = { command: string; args: Record<string, unknown> }

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: Call[] = []
let terminals: unknown[] = []
let cleaning: Promise<unknown> | undefined
const path = "/trees/w/a"
const tree = {
  path,
  folder: path,
  branch: "rcode/a",
  head: "a1",
  isMain: false,
  isCurrent: false,
  isLocked: false,
  isMissing: false,
  committedAt: null,
  subject: null,
}
const removed = { isRemoved: true, branch: "rcode/a", changed: 0 }
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args })
      if (command === "list_worktrees") return [tree]
      if (command === "list_terminals") return terminals
      if (command === "clean_worktree") return cleaning ?? removed
      if (command === "restore_worktree") return true
      return null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  useChatStore.setState({ chats: {}, saved: {}, drafts: {} })
  useProjectStore.setState({ projects: [] })
  // What that saves may not go on once the stand-ins are gone.
  await wait()
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})
const { putAwayChats, settleChats, snoozeChat } = await import(
  "@/lib/chat/organize"
)
const { useChatStore } = await import("@/lib/chat/store")
const { useProjectStore } = await import("@/lib/projects/store")
const { cleanWorktrees } = await import("@/lib/worktrees/cleanup")
const { restoreWorktree } = await import("@/lib/worktrees/commands")

const wait = () => new Promise((resolve) => setTimeout(resolve, 20))
const called = (name: string) =>
  calls.filter(({ command }) => command === name).map(({ args }) => args)

function chat(id: string, more: Partial<ChatSummary> = {}): ChatSummary {
  return {
    id,
    title: id,
    updatedAt: new Date(1),
    folder: "/w",
    worktree: path,
    branch: "rcode/a",
    ...more,
  }
}

function list(...chats: ChatSummary[]): void {
  useChatStore.setState({
    saved: Object.fromEntries(chats.map((one) => [one.id, one])),
  })
}

const terminal = (more = {}) => ({
  id: "t",
  kind: "own",
  pid: 1,
  scope: "a",
  app: null,
  appPath: null,
  tty: null,
  shell: "zsh",
  folder: `${path}/src`,
  command: null,
  commandLine: null,
  startedAt: 0,
  servers: [],
  processes: [],
  running: null,
  conversation: null,
  openAs: null,
  hostsApp: false,
  ...more,
})

beforeEach(() => {
  calls.length = 0
  terminals = []
  cleaning = undefined
  useChatStore.setState({ chats: {}, saved: {}, drafts: {} })
  useProjectStore.setState({ projects: [] })
})

test("settling a chat deletes its worktree, by hand or on its own", async () => {
  for (const put of [settleChats, putAwayChats]) {
    calls.length = 0
    list(chat("a"), chat("other", { worktree: "/trees/w/a-2" }))
    put(["a"])
    await wait()
    expect(called("clean_worktree")).toMatchObject([
      { folder: "/w", worktree: path, branches: ["rcode/a"], force: false },
    ])
  }
})

test("a chat without a branch keeps the one to come back on", async () => {
  list(chat("a", { branch: undefined }))
  settleChats(["a"])
  await wait()
  expect(useChatStore.getState().saved.a?.branch).toBe("rcode/a")
})

test("a chat put away until its plan limit resets keeps its worktree", async () => {
  const resetsAt = Date.now() + 60_000
  list(chat("a", { limit: { resetsAt } }))
  snoozeChat("a")
  await wait()
  expect(useChatStore.getState().saved.a?.settledAt).toBeDefined()
  await cleanWorktrees()
  expect(called("clean_worktree")).toEqual([])

  // Settled by hand instead, nothing goes on there.
  list(chat("a", { limit: { resetsAt } }))
  settleChats(["a"])
  await wait()
  expect(called("clean_worktree")).toHaveLength(1)
})

test("a worktree something else needs is kept", async () => {
  const settledAt = new Date(1)
  const done = chat("a", { settledAt })
  const draft: Draft = { text: "Go on", attachments: [], updatedAt: 1 }
  const project = { id: "p", folders: [path] } as unknown as Project
  const cases: [string, () => void][] = [
    ["an open chat", () => list(done, chat("b"))],
    [
      "one in a folder of it",
      () => list(done, chat("b", { worktree: `${path}/web` })),
    ],
    [
      "one that waits for something",
      () => list(chat("a", { settledAt, isWatching: true })),
    ],
    [
      "one that's coming back from a snooze",
      () => list(chat("a", { settledAt, snoozedUntil: new Date(2 ** 42) })),
    ],
    ["its own draft", () => useChatStore.setState({ drafts: { a: draft } })],
    [
      "a new chat's draft",
      () =>
        useChatStore.setState({
          drafts: {
            n: {
              ...draft,
              folder: "/w",
              workspace: { kind: "worktree", path },
            },
          },
        }),
    ],
    ["a project", () => useProjectStore.setState({ projects: [project] })],
    [
      "a command in its terminal",
      () => {
        terminals = [terminal({ command: "bun dev" })]
      },
    ],
    [
      "a terminal outside",
      () => {
        terminals = [terminal({ kind: "outside", scope: null })]
      },
    ],
  ]
  for (const [name, arrange] of cases) {
    calls.length = 0
    terminals = []
    useChatStore.setState({ drafts: {} })
    useProjectStore.setState({ projects: [] })
    list(done)
    arrange()
    await cleanWorktrees({ ids: ["a"] })
    expect(called("clean_worktree"), name).toEqual([])
  }
})

test("the last chat to settle takes a shared worktree with it", async () => {
  const settledAt = new Date(1)
  list(
    chat("a", { settledAt }),
    chat("b", { branch: "rcode/b" }),
    chat("c", { archivedAt: new Date(1), branch: "rcode/b" })
  )
  settleChats(["b"])
  await wait()
  expect(called("clean_worktree")).toMatchObject([
    { branches: ["rcode/a", "rcode/b"] },
  ])
})

test("a task settles with the chat that handed it out, once it's told", async () => {
  const task = (isPending: boolean, more: Partial<ChatSummary> = {}) =>
    chat("t", {
      delegation: {
        parentId: "a",
        agent: "openai",
        startedAt: 1,
        isPending,
      },
      ...more,
    })
  // It works next to its parent.
  list(chat("a"), task(true))
  settleChats(["a"])
  await wait()
  expect(called("clean_worktree")).toEqual([])
  list(chat("a", { settledAt: new Date(1) }), task(false))
  await cleanWorktrees()
  expect(called("clean_worktree")).toHaveLength(1)

  // Or in a worktree of its own, with its parent in the main checkout.
  calls.length = 0
  const parent = chat("a", { worktree: undefined, branch: undefined })
  list(parent, task(false))
  await cleanWorktrees()
  expect(called("clean_worktree")).toEqual([])
  settleChats(["a"])
  await wait()
  expect(called("clean_worktree")).toHaveLength(1)
})

test("settling closes its idle terminals, and a later look doesn't", async () => {
  terminals = [terminal()]
  list(chat("a", { settledAt: new Date(1) }))
  await cleanWorktrees()
  expect(called("clean_worktree")).toEqual([])
  expect(called("close_terminal")).toEqual([])

  await cleanWorktrees({ ids: ["a"] })
  expect(called("close_terminal")).toEqual([{ id: "t" }])
  expect(called("clean_worktree")).toHaveLength(1)
})

test("a chat written in meanwhile waits, then gets its worktree back", async () => {
  let finish: (result: unknown) => void = () => undefined
  cleaning = new Promise((resolve) => {
    finish = resolve
  })
  list(chat("a"))
  settleChats(["a"])
  await wait()
  const restored = restoreWorktree("/w", path, "rcode/a")
  await wait()
  expect(called("restore_worktree")).toEqual([])
  finish(removed)
  expect(await restored).toBe(true)
  expect(called("restore_worktree")).toHaveLength(1)
})
