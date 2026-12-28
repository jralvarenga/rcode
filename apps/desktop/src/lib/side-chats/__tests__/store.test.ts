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
      return null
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

const { useChatStore } = await import("@/lib/chat/store")
const {
  askSideChat,
  deleteSideChat,
  draftKey,
  endSideChats,
  keepSideChat,
  openSideChat,
  stopSideChat,
  useSideChats,
  writeSideDraft,
} = await import("@/lib/side-chats/store")
const { useWorkspacePanel } = await import("@/lib/chat/workspace-panel")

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
/** Whether only this side chat's agent was closed, not the chat. */
const closedOnly = (sideId: unknown) => {
  const ids = commands("delete_chat").map(({ args }) => args.chatId)
  return ids.includes(sideId) && !ids.includes(chatId)
}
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
  useChatStore.setState({ chats: { [chatId]: chat } })
  useSideChats.setState({ selected: {}, live: {}, drafts: {} })
})

test("asking leaves the chat, its agent and its queue as they were", async () => {
  const before = getChat()
  const sideId = askSideChat(chatId, null, "why this way?")
  await settle()

  const after = getChat()
  expect(after.turns).toBe(before.turns)
  expect(after.queue).toBe(before.queue)
  expect(after.updatedAt).toBe(before.updatedAt)
  expect(after.askedAt).toBe(before.askedAt)
  expect(after.isUnread).toBe(false)
  expect(after.sideChats).toMatchObject([
    { id: sideId, title: "why this way?", fromTurnId: "t1" },
  ])
  // Its own session, which only reads, in the chat's checkout.
  const [opened] = commands("open_session")
  expect(opened?.args).toMatchObject({
    chatId: sideId,
    folder: "/trees/app/one",
    followChanges: false,
    tools: false,
    servers: false,
    suggest: false,
    settings: { access: "ask", mode: "ask" },
  })
  const [sent] = commands("send_turn")
  expect(sent?.args.chatId).toBe(sideId)
  expect(String(sent?.args.text)).toContain("Working on it")
})

test("a reply streams aside and is saved with the chat when it ends", async () => {
  const sideId = askSideChat(chatId, null, "why?") as string
  await settle()
  await report({ type: "text", id: "a", delta: "Because" })
  expect(
    useSideChats.getState().live[sideId]?.turns.at(-1)?.parts
  ).toHaveLength(1)

  await report({ type: "turnEnded", outcome: "completed", message: null })
  expect(useSideChats.getState().live[sideId]).toBeUndefined()
  expect(getChat().sideChats?.[0]?.turns.at(-1)).toMatchObject({
    status: "completed",
    parts: [{ type: "text", text: "Because" }],
  })
})

test("permission requests of a side chat are denied", async () => {
  askSideChat(chatId, null, "fix it")
  await settle()
  await report({
    type: "permission",
    request: {
      id: "p1",
      toolId: null,
      kind: "edit",
      subject: "src/app.ts",
      reason: null,
      diffs: [],
      canAlwaysAllow: false,
    },
  })
  expect(commands("answer_request")[0]?.args).toMatchObject({
    requestId: "p1",
    answer: { type: "deny" },
  })
})

test("a follow-up goes to the same agent without the chat again", async () => {
  const sideId = askSideChat(chatId, null, "why?") as string
  await settle()
  await report({ type: "turnEnded", outcome: "completed", message: null })
  askSideChat(chatId, sideId, "and then?")
  await settle()
  expect(commands("open_session")).toHaveLength(1)
  expect(commands("send_turn").at(-1)?.args.text).toBe("and then?")
  expect(getChat().sideChats?.[0]?.turns).toHaveLength(2)
})

test("/btw alone opens an empty side chat beside the chat", () => {
  openSideChat(chatId)
  expect(useSideChats.getState().selected[chatId]).toBeNull()
  expect(useWorkspacePanel.getState().selection).toMatchObject({
    scope: chatId,
    view: "side",
  })
  expect(getChat().sideChats).toBeUndefined()
})

test("nothing is asked in a chat with no messages", () => {
  useChatStore.setState({ chats: { [chatId]: { ...getChat(), turns: [] } } })
  expect(askSideChat(chatId, null, "why?")).toBeUndefined()
})

test("stopping ends the reply where it got to", async () => {
  const sideId = askSideChat(chatId, null, "why?") as string
  await settle()
  stopSideChat(chatId, sideId)
  await settle()
  expect(closedOnly(sideId)).toBe(true)
  expect(getChat().sideChats?.[0]?.turns.at(-1)?.status).toBe("interrupted")
})

test("ending a chat's side chats stops them and closes their agents", async () => {
  const sideId = askSideChat(chatId, null, "why?")
  await settle()
  endSideChats(chatId)
  await settle()
  expect(getChat().sideChats?.[0]?.turns.at(-1)?.status).toBe("interrupted")
  expect(closedOnly(sideId)).toBe(true)
})

test("deleting one removes it and its agent", async () => {
  const sideId = askSideChat(chatId, null, "why?") as string
  await settle()
  deleteSideChat(chatId, sideId)
  expect(getChat().sideChats).toEqual([])
  expect(closedOnly(sideId)).toBe(true)
})

test("drafts are kept by side chat, and go with the one deleted", async () => {
  const sideId = askSideChat(chatId, null, "why?") as string
  await settle()
  writeSideDraft(draftKey(chatId), "a new one")
  writeSideDraft(draftKey(chatId, sideId), "a follow-up")
  expect(useSideChats.getState().drafts).toEqual({
    [draftKey(chatId)]: "a new one",
    [sideId]: "a follow-up",
  })
  deleteSideChat(chatId, sideId)
  expect(useSideChats.getState().drafts).toEqual({
    [draftKey(chatId)]: "a new one",
  })
  writeSideDraft(draftKey(chatId), "")
  expect(useSideChats.getState().drafts).toEqual({})
})

test("keeping one makes a chat that starts with the chat and its answers", async () => {
  const sideId = askSideChat(chatId, null, "why?") as string
  await settle()
  await report({ type: "turnEnded", outcome: "completed", message: null })
  const id = (await keepSideChat(chatId, sideId)) as string

  const kept = useChatStore.getState().chats[id]
  expect(kept?.turns.map(({ prompt }) => prompt?.text)).toEqual([
    "build it",
    "why?",
  ])
  expect(kept?.turns.every(({ status }) => status !== "running")).toBe(true)
  expect(kept).toMatchObject({
    title: "why?",
    folder: "/work/app",
    worktree: "/trees/app/one",
    branchedFrom: { chatId, turnId: kept?.turns[0]?.id },
  })
  expect(getChat().sideChats).toEqual([])
  // The chat's own reply goes on.
  expect(getChat().turns.at(-1)?.status).toBe("running")
})
