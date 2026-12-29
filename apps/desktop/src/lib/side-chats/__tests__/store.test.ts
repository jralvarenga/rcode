import { afterAll, beforeEach, expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, ChatTurn, Conversation } from "@/models/chat"

type Call = { command: string; args: Record<string, unknown> }

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: Call[] = []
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
      return command === "save_attachment" ? "copy.txt" : null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  // What other tests left watching the chats saves after the last one here.
  await new Promise((resolve) => setTimeout(resolve, 50))
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

const { closeLeftAgents, endSession, sendPrompt, useChatStore } = await import(
  "@/lib/chat/store"
)
const { groupChats, listOpenChat } = await import("@/lib/chat/list")
const { archiveChats, deleteChat } = await import("@/lib/chat/organize")
const { branchOff } = await import("@/lib/chat/branch-off")
const { askSideChat, dropUnusedSides, keepSideChat, startSideChat } =
  await import("@/lib/side-chats/store")

// Agents wait until the ones the last page left are known.
await closeLeftAgents()

const model = {
  id: "claude:m",
  agent: "claude",
  cliId: "m",
  name: "Opus",
  efforts: [],
} as unknown as ChatModel

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const commands = (name: string) =>
  calls.filter(({ command }) => command === name)

let chatId = ""
const getChat = () => useChatStore.getState().chats[chatId] as Conversation

function chatTurn(id: string, status: ChatTurn["status"]): ChatTurn {
  return {
    id,
    prompt: { id, text: "build it", attachments: [], model, access: "full" },
    model,
    parts: [{ type: "text", id: "r", text: "Working on it", startedAt: 1 }],
    status,
    startedAt: 1,
  }
}

const received = new Map<unknown, number>()

/** Reports events as the side chat's session. */
async function report(...events: SessionEvent[]): Promise<void> {
  const channel = commands("open_session").at(-1)?.args.events as {
    id: number
  }
  const index = received.get(channel) ?? 0
  received.set(channel, index + 1)
  callbacks[channel.id]?.({ message: { seq: index + 1, events }, index })
  await settle()
}

beforeEach(() => {
  calls.length = 0
  chatId = crypto.randomUUID()
  const chat: Conversation = {
    id: chatId,
    title: "Build it",
    folder: "/work/app",
    worktree: "/trees/app/one",
    updatedAt: new Date(10),
    askedAt: new Date(10),
    isUnread: false,
    turns: [chatTurn("t1", "running")],
    queue: [],
    requests: [],
  }
  useChatStore.setState({ chats: { [chatId]: chat }, saved: {}, drafts: {} })
})

const end: SessionEvent = {
  type: "turnEnded",
  outcome: "completed",
  message: null,
}

const question = (text = "why this way?") => ({
  text,
  attachments: [],
  model,
  access: "full" as const,
})
const sideOf = (id: string) => useChatStore.getState().chats[id]

test("asking leaves the chat, its agent and its queue as they were", async () => {
  const before = getChat()
  const id = askSideChat(chatId, question()) as string
  await settle()

  expect(getChat()).toBe(before)
  expect(sideOf(id)).toMatchObject({
    title: "why this way?",
    folder: "/work/app",
    worktree: "/trees/app/one",
    sideOf: { chatId, turnId: "t1" },
    turns: [{ record: { skip: true } }],
  })
  // Everything a chat has, except following what its chat's agent changes.
  expect(commands("open_session")[0]?.args).toMatchObject({
    chatId: id,
    folder: "/trees/app/one",
    followChanges: false,
    tools: "all",
    servers: true,
    settings: { access: "full" },
  })
  const [sent] = commands("send_turn")
  expect(sent?.args.chatId).toBe(id)
  expect(String(sent?.args.text)).toContain("side chat")
  expect(String(sent?.args.text)).toContain("Working on it")
  endSession(id)
})

test("without a project, it works in its chat's own folder", async () => {
  const { folder: _folder, worktree: _worktree, ...alone } = getChat()
  useChatStore.setState(({ chats }) => ({
    chats: { ...chats, [chatId]: { ...alone, folder: undefined } },
  }))
  const id = askSideChat(chatId, question()) as string
  await settle()

  expect(commands("open_session")[0]?.args).toMatchObject({
    chatId: id,
    folder: null,
    folderOf: chatId,
  })
  endSession(id)
})

test("its agent is told the chat once, and goes on from there", async () => {
  const id = askSideChat(chatId, question("one")) as string
  await settle()
  await report({ type: "turnStarted" }, end)
  sendPrompt(id, "/work/app", { ...question("two"), id: "two" })
  await settle()
  const texts = commands("send_turn").map(({ args }) => String(args.text))
  expect(texts).toHaveLength(2)
  expect(texts[1]).not.toContain("Working on it")
  expect(texts[1]).toEndWith("two")
  endSession(id)
})

test("files go along, as copies of its own", async () => {
  const file = new File(["hi"], "a.txt", { type: "text/plain" })
  const attachment = {
    id: "f",
    chatId,
    name: "a.txt",
    size: 2,
    type: "text/plain",
    kind: "text" as const,
    file,
  }
  const id = askSideChat(chatId, {
    ...question(),
    attachments: [attachment],
  }) as string
  await settle()
  expect(sideOf(id)?.turns[0]?.prompt?.attachments).toMatchObject([
    { chatId: id, name: "a.txt", saved: "copy.txt" },
  ])
  expect(commands("send_turn")[0]?.args.attachments).toEqual(["copy.txt"])
  endSession(id)
})

test("lists never show it, but its chat says when it needs an answer", async () => {
  const id = startSideChat(chatId) as string
  const side = sideOf(id) as Conversation
  const rows = [
    { ...listOpenChat(getChat()), activity: undefined },
    { ...listOpenChat(side), activity: "waiting" as const },
  ]
  const { projects, tasks } = groupChats(rows, [], [])
  expect(projects[0]?.recentChats).toMatchObject([
    { id: chatId, activity: "waiting" },
  ])
  expect(tasks.map(({ id }) => id)).toEqual([id])
})

test("an unused one is opened again, and dropped when its tab closes", () => {
  const id = startSideChat(chatId) as string
  expect(startSideChat(chatId)).toBe(id)
  // A side chat has none of its own.
  expect(startSideChat(id)).toBeUndefined()
  dropUnusedSides([chatId, id])
  expect(sideOf(id)).toBeUndefined()
  expect(getChat()).toBeDefined()

  const written = startSideChat(chatId) as string
  const draft = { text: "hm", attachments: [], folder: "", updatedAt: 1 }
  useChatStore.setState({ drafts: { [written]: draft } })
  dropUnusedSides([written])
  expect(sideOf(written)).toBeDefined()
})

test("it's archived and deleted with its chat", async () => {
  const id = askSideChat(chatId, question()) as string
  await settle()
  archiveChats([chatId])
  expect(sideOf(id)?.archivedAt).toBeDefined()
  deleteChat(chatId)
  expect(useChatStore.getState().chats).toEqual({})
})

test("kept as a chat, it starts with what it was about and its agent goes on", async () => {
  const id = askSideChat(chatId, question()) as string
  await settle()
  // Not while it answers.
  await keepSideChat(id)
  expect(sideOf(id)?.sideOf).toBeDefined()
  await report({ type: "turnStarted" }, end)
  await keepSideChat(id)

  const kept = sideOf(id)
  expect(kept?.sideOf).toBeUndefined()
  expect(kept?.turns).toMatchObject([
    { status: "interrupted", record: { skip: true } },
    { prompt: { text: "why this way?" } },
  ])
  expect(kept?.branchedFrom).toEqual({
    chatId,
    title: "Build it",
    turnId: kept?.turns[0]?.id as string,
  })
  sendPrompt(id, "/work/app", { ...question("next"), id: "next" })
  await settle()
  expect(commands("open_session")).toHaveLength(1)
  expect(String(commands("send_turn").at(-1)?.args.text)).toEndWith("next")
  endSession(id)
})

test("branching off from it takes along the chat it's about", async () => {
  const id = askSideChat(chatId, question()) as string
  await settle()
  await report({ type: "turnStarted" }, end)
  const turnId = sideOf(id)?.turns[0]?.id as string
  const branched = sideOf((await branchOff(id, turnId)) as string)
  expect(branched?.sideOf).toBeUndefined()
  expect(branched?.turns.map(({ prompt }) => prompt?.text)).toEqual([
    "build it",
    "why this way?",
  ])
  endSession(id)
})
