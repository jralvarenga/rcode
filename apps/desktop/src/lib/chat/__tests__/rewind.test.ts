import { afterAll, beforeEach, expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, ChatTurn, Prompt } from "@/models/chat"

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: { command: string; args: Record<string, unknown> }[] = []
let restoring: () => Promise<null> = async () => null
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
      if (command === "restore_checkpoint") return restoring()
      if (command === "checkpoint_state") return "ready"
      if (command === "restore_worktree") return false
      return null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  // Another file's tests can have the chats saved, on timers of this window.
  await flushHistory()
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})
const {
  closeLeftAgents,
  moveChat,
  retry,
  sendPrompt,
  startChat,
  useChatStore,
} = await import("@/lib/chat/store")
await closeLeftAgents()
const { changeDraft } = await import("@/lib/chat/drafts")
const { flushHistory } = await import("@/lib/chat/history")
const { readTokens } = await import("@/lib/chat/mentions")
const { deleteChat } = await import("@/lib/chat/organize")
const { findAsked, findCheckpoint, rewind, toDraft } = await import(
  "@/lib/chat/rewind"
)

const model = {
  id: "claude:m",
  agent: "claude",
  cliId: "m",
  name: "Opus",
  efforts: [],
} as unknown as ChatModel
const tree = "/trees/w/a"
const file = {
  id: "file",
  name: "a.txt",
  size: 1,
  type: "text/plain",
  kind: "text" as const,
  saved: "a.txt",
}

function prompt(id: string, rest: Partial<Prompt> = {}): Prompt {
  return { id, text: id, attachments: [], model, access: "ask", ...rest }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const called = (name: string) =>
  calls.filter(({ command }) => command === name).map(({ args }) => args)
const getChat = () => useChatStore.getState().chats[chat]
const getDraft = () => useChatStore.getState().drafts[chat]
const ids = () => getChat()?.turns.map(({ id }) => id)

let chat = ""
const received = new Map<unknown, number>()

/** Ends the reply of the session that was opened last. */
async function finish(
  outcome: "completed" | "failed" = "completed"
): Promise<void> {
  const events: SessionEvent[] = [
    { type: "turnStarted" },
    { type: "turnEnded", outcome, message: null },
  ]
  const channel = called("open_session").at(-1)?.events as { id: number }
  const index = received.get(channel) ?? 0
  received.set(channel, index + 1)
  callbacks[channel.id]?.({ message: { seq: index + 1, events }, index })
  await settle()
}

/** A chat in a worktree with two messages that were answered. */
async function answerTwo(first: Partial<Prompt> = {}): Promise<void> {
  startChat({
    chatId: chat,
    folder: "/w",
    workspace: { kind: "worktree", path: tree, branch: "a" },
    prompt: prompt("one", first),
  })
  await settle()
  await finish()
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  await finish()
}

beforeEach(() => {
  calls.length = 0
  restoring = async () => null
  chat = crypto.randomUUID()
  useChatStore.setState({ chats: {}, saved: {}, drafts: {} })
})

test("a worktree is copied before each message the person sends", async () => {
  await answerTwo()
  expect(called("save_checkpoint")).toEqual([
    { chatId: chat, folder: tree, turnId: "one", replaces: null },
    { chatId: chat, folder: tree, turnId: "two", replaces: null },
  ])
  const order = calls.map(({ command }) => command)
  expect(order.indexOf("open_session")).toBeLessThan(
    order.indexOf("save_checkpoint")
  )
  expect(order.indexOf("save_checkpoint")).toBeLessThan(
    order.indexOf("send_turn")
  )
})

test("the main checkout isn't copied, and its files can't go back", async () => {
  sendPrompt(chat, "/w", prompt("one"))
  await settle()
  await finish()
  expect(called("save_checkpoint")).toEqual([])
  const opened = getChat()
  expect(opened && (await findCheckpoint(opened, "one"))).toBe("mainCheckout")
})

test("trying again takes over the copy of the try that failed", async () => {
  await answerTwo()
  sendPrompt(chat, "/w", prompt("three"))
  await settle()
  await finish("failed")
  retry(chat)
  await settle()
  expect(called("save_checkpoint").at(-1)).toMatchObject({
    turnId: ids()?.at(-1),
    replaces: "three",
  })
})

test("rewinding brings the message back and restores its files first", async () => {
  await answerTwo({ attachments: [{ ...file, chatId: chat }] })
  changeDraft(chat, { text: "later" })
  await rewind(chat, "one", true)
  expect(called("restore_checkpoint")).toEqual([
    { chatId: chat, folder: tree, turnId: "one", others: [] },
  ])
  expect(ids()).toEqual([])
  expect(getDraft()).toMatchObject({
    text: "one\n\nlater",
    attachments: [{ id: "file" }],
    model,
  })
  // The composer has it now.
  expect(called("delete_attachment")).toEqual([])
  expect(called("delete_checkpoints")).toEqual([
    { chatId: chat, folder: "/w", turnIds: ["one", "two"] },
  ])

  // The next agent never hears of what was dropped.
  calls.length = 0
  sendPrompt(chat, "/w", prompt("uno"))
  await settle()
  expect(called("open_session")).toHaveLength(1)
  expect(called("send_turn")[0]?.text).not.toContain("two")
})

test("keeping the files only rewinds the chat", async () => {
  await answerTwo()
  await rewind(chat, "two", false)
  expect(called("restore_checkpoint")).toEqual([])
  expect(ids()).toEqual(["one"])
  expect(getDraft()?.text).toBe("two")
})

test("files that can't go back leave the chat as it was", async () => {
  await answerTwo()
  restoring = () => Promise.reject("Another chat works in this worktree too.")
  expect(rewind(chat, "one", true)).rejects.toThrow("Another chat")
  await settle()
  expect(ids()).toEqual(["one", "two"])
  expect(getDraft()).toBeUndefined()
})

test("nothing starts the agent while the files go back", async () => {
  await answerTwo()
  let release: (value: null) => void = () => undefined
  restoring = () =>
    new Promise((resolve) => {
      release = resolve
    })
  const rewinding = rewind(chat, "two", true)
  sendPrompt(chat, "/w", prompt("meanwhile"))
  await settle()
  expect(ids()).toEqual(["one", "two"])
  release(null)
  await rewinding
  await settle()
  expect(ids()).toEqual(["one", "meanwhile"])
})

test("a running agent isn't rewound", async () => {
  await answerTwo()
  sendPrompt(chat, "/w", prompt("three"))
  await settle()
  expect(rewind(chat, "one", true)).rejects.toThrow("Stop the agent")
  expect(ids()).toHaveLength(3)
})

test("the folders of other chats are checked, but not of finished tasks", async () => {
  await answerTwo()
  const other = { title: "", updatedAt: new Date(), folder: "/w" }
  const delegation = { parentId: chat, startedAt: 0 }
  useChatStore.setState({
    saved: {
      archived: {
        ...other,
        id: "archived",
        worktree: "/trees/w/b",
        archivedAt: new Date(),
      },
      task: { ...other, id: "task", worktree: tree, delegation } as never,
    },
  })
  const opened = getChat()
  expect(opened && (await findCheckpoint(opened, "one"))).toBe("ready")
  expect(called("checkpoint_state")[0]?.others).toEqual(["/trees/w/b"])
})

test("deleting a chat deletes its copies", async () => {
  await answerTwo()
  deleteChat(chat)
  expect(called("delete_checkpoints")).toEqual([
    { chatId: chat, folder: "/w", turnIds: null },
  ])
})

test("a chat that left its worktree still deletes its copies", async () => {
  await answerTwo()
  moveChat(chat, undefined)
  deleteChat(chat)
  expect(called("delete_checkpoints")).toEqual([
    { chatId: chat, folder: "/w", turnIds: null },
  ])
})

test("a reply goes back to the last message the person wrote", () => {
  const turn = (id: string, sent?: Prompt) => ({ id, prompt: sent }) as ChatTurn
  const watch = { id: "w" } as unknown as Prompt["watch"]
  const turns = [
    turn("alone"),
    turn("one", prompt("one")),
    turn("woken", prompt("woken", { watch })),
    turn("two", prompt("two")),
  ]
  expect(findAsked(turns, "woken")?.id).toBe("one")
  expect(findAsked(turns, "two")?.id).toBe("two")
  expect(findAsked(turns, "alone")).toBeUndefined()
})

test("what a message referred to is picked again in the composer", () => {
  const mentions: Prompt["mentions"] = [
    { kind: "file", id: "src/a.ts", name: "a.ts" },
    { kind: "skill", id: "design", name: "design" },
  ]
  const sent = prompt("one", {
    text: "Fix @src/a.ts with $design",
    mode: "plan",
    mentions,
  })
  const { text = "", mentions: picked } = toDraft(sent, undefined)
  expect(readTokens(text, picked)).toEqual({
    text: sent.text,
    mode: "plan",
    mentions,
  })
})

test("the lines a message commented on return with it", () => {
  const comment = (id: string) => ({
    id,
    place: "changes",
    path: "a.ts",
    label: "+1",
    text: id,
    quote: "+a",
    language: "diff",
    index: 0,
  })
  const draft = {
    text: "",
    attachments: [],
    lineComments: [comment("new")],
    folder: undefined,
    updatedAt: 0,
  }
  const sent = prompt("one", { lineComments: [comment("sent")] })
  expect(toDraft(sent, draft).lineComments).toEqual([
    comment("sent"),
    comment("new"),
  ])
  expect(toDraft(prompt("two"), undefined)).not.toHaveProperty("lineComments")
})
