import { afterAll, beforeEach, expect, test } from "bun:test"

import type { Conversation, Prompt } from "@/models/chat"

const accounts = [
  {
    host: "github" as const,
    hostname: "github.com",
    key: "github:github.com:me",
    login: "me",
  },
]

const url = "https://github.com/me/app/pull/7"
/** What GitHub answers for the link. */
let answer: Record<string, unknown> = {}
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string) =>
      command === "pull_requests" ? [answer] : null,
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  // What was just sent is still being saved.
  await Bun.sleep(50)
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})
const { tellConflicts } = await import("@/lib/chat/conflict-messages")
const { usePreferences } = await import("@/lib/chat/preferences")
const { useChatStore } = await import("@/lib/chat/store")
const { keepAgentReview, reviewRequest, useAgentReviews } = await import(
  "@/lib/pull-requests/agent-reviews"
)
const { useToldConflicts } = await import("@/lib/pull-requests/told-conflicts")
const { queryClient } = await import("@/lib/query-client")

const model = { id: "claude:m", agent: "claude", cliId: "m", efforts: [] }

function chat(id: string, more: Partial<Conversation> = {}): Conversation {
  const prompt = { id: `${id}-1`, text: "Hi", attachments: [], access: "edits" }
  return {
    id,
    title: id,
    updatedAt: new Date(1),
    folder: undefined,
    pullRequests: [{ url }],
    queue: [],
    requests: [],
    turns: [
      {
        id: prompt.id,
        startedAt: 1,
        prompt: { ...prompt, model } as unknown as Prompt,
        model,
        parts: [],
        status: "completed",
      },
    ],
    ...more,
  } as unknown as Conversation
}

function open(...chats: Conversation[]): void {
  useChatStore.setState({
    chats: Object.fromEntries(chats.map((chat) => [chat.id, chat])),
  })
}

test("a chat that moved is left to the computer it went on on", async () => {
  open(chat("moved", { movedTo: { id: "s", name: "Studio", chatId: "moved" } }))
  await tellConflicts(accounts)
  expect(told("moved")).toEqual([])
})

test("an imported chat is only told once the person went on with it", async () => {
  const importedFrom = { agent: "claude" as const, id: "s", turnId: "in-1" }
  const imported = chat("in", { importedFrom, updatedAt: new Date(2) })
  open(imported, chat("own"))
  await look()
  expect(told("in")).toEqual([])
  expect(told("own")).toHaveLength(1)
  useToldConflicts.setState({ told: {} })
  const asked = imported.turns.map((turn) => ({ ...turn, id: "in-2" }))
  open({ ...imported, turns: [...imported.turns, ...asked] })
  await look()
  expect(told("in")).toHaveLength(1)
})

/** The messages a chat was sent for the conflicts. */
const told = (id: string) =>
  (useChatStore.getState().chats[id]?.turns ?? []).flatMap(({ prompt }) =>
    prompt?.watch ? [prompt] : []
  )

/** Ends the reply, as if the agent was done. */
function finish(id: string): void {
  useChatStore.setState(({ chats }) => ({
    chats: {
      ...chats,
      [id]: {
        ...chats[id],
        turns: chats[id]?.turns.map((turn) => ({
          ...turn,
          status: "completed",
        })),
      } as Conversation,
    },
  }))
}

async function look(): Promise<void> {
  queryClient.clear()
  await tellConflicts(accounts)
}

beforeEach(() => {
  answer = {
    wanted: url,
    number: 7,
    title: "A",
    url,
    state: "open",
    baseRef: "main",
    headRef: "feat/a",
    headSha: "a1",
    mergeable: "conflicting",
    isMine: true,
  }
  useToldConflicts.setState({ told: {} })
  useAgentReviews.setState({ reviews: [] })
  usePreferences.setState({ resolveConflicts: true })
})

test("the linked chat is asked once per commit, with its own choices", async () => {
  open(chat("linked"), chat("other", { pullRequests: [] }))
  await look()
  expect(told("linked")).toHaveLength(1)
  expect(told("linked")[0]).toMatchObject({
    access: "edits",
    model: { id: "claude:m" },
    watch: { subject: "Pull request #7", title: "Merge conflicts with main" },
  })
  expect(told("linked")[0]?.text).toContain(url)
  expect(told("other")).toHaveLength(0)

  finish("linked")
  await look()
  expect(told("linked")).toHaveLength(1)

  // A push that left some.
  answer = { ...answer, headSha: "b2" }
  await look()
  expect(told("linked")).toHaveLength(2)
})

test("a chat at work is told when it's done", async () => {
  const busy = chat("busy")
  open({
    ...busy,
    turns: busy.turns.map((turn) => ({ ...turn, status: "running" as const })),
  })
  await look()
  expect(told("busy")).toHaveLength(0)
  finish("busy")
  await look()
  expect(told("busy")).toHaveLength(1)
})

test("only one of a pull request's chats is told, never the one that reviews it", async () => {
  keepAgentReview(url, "review")
  open(
    chat("review", { updatedAt: new Date(9) }),
    chat("old", { updatedAt: new Date(2) }),
    chat("new", { updatedAt: new Date(3) })
  )
  await look()
  expect(["review", "old", "new"].map((id) => told(id).length)).toEqual([
    0, 0, 1,
  ])
})

test("an older review's chat isn't told either", async () => {
  const older = chat("older", { updatedAt: new Date(9) })
  const [asked] = older.turns
  if (asked?.prompt) asked.prompt.text = `${reviewRequest(url)}Don't push.`
  keepAgentReview(url, "older")
  keepAgentReview(url, "latest")
  open(older)
  await look()
  expect(told("older")).toHaveLength(0)

  // The chat for everything else can begin with a review too.
  keepAgentReview(url, "older", true)
  await look()
  expect(told("older")).toHaveLength(1)
})

test("nothing is sent when it's off, unlinked, clean or someone else's", async () => {
  open(chat("a"))
  usePreferences.setState({ resolveConflicts: false })
  await look()
  usePreferences.setState({ resolveConflicts: true })
  for (const change of [
    { mergeable: "mergeable" },
    { mergeable: "unknown" },
    { state: "merged" },
    { isMine: false },
  ]) {
    const before = answer
    answer = { ...answer, ...change }
    await look()
    answer = before
  }
  open(chat("a", { pullRequests: [{ url, isHidden: true }] }))
  await look()
  open(chat("a", { archivedAt: new Date() }))
  await look()
  expect(told("a")).toHaveLength(0)
})

test("the chat that handed out a task is told, not the task's", async () => {
  const delegation = {
    parentId: "parent",
    agent: "openai",
    startedAt: 1,
    isPending: false,
  } as const
  open(chat("parent"), chat("task", { delegation, updatedAt: new Date(9) }))
  await tellConflicts(accounts)
  expect(told("parent")).toHaveLength(1)
  expect(told("task")).toEqual([])
})
