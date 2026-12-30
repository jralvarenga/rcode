import { afterAll, beforeEach, expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, Conversation, Prompt } from "@/models/chat"

type SavedChat = {
  id: string
  title: string
  folder: string | null
  isPinned: boolean
  archivedAt: number | null
  updatedAt: number
  data: string
  turns: string[]
  groupId?: string | null
}
type SentChat = Omit<SavedChat, "turns"> & {
  turns: { position: number; data: string }[]
  turnCount: number
}

/** Stands in for the database, which has tests of its own in Rust. */
const chats = new Map<string, SavedChat>()
const drafts = new Map<string, string>()
const saves: SentChat[] = []
const projects = new Map<string, string>()
const groups = new Map<string, string>()
const opened: Record<string, unknown>[] = []
const sent: string[] = []
const closed: string[] = []
const callbacks: ((message: unknown) => void)[] = []
/** What rcode does when its window closes. */
const closing: (() => void)[] = []
let isFailing = false
/** Whether what is sent to an agent never gets there. */
let isUnreachable = false
let summariesEnabled = false
let chatWrite: Promise<void> | undefined
let draftWrite: Promise<void> | undefined

/** The agents a server keeps while the page changes, by chat. */
const agents = new Map<
  string,
  {
    session: string
    lastTurn: string | null
    batches: { seq: number; events: SessionEvent[] }[]
    events: { id: number }
  }
>()
/** Changes with each start of rcode's process. */
let processRun = 0

/** Sends what an agent did to the page that follows it. */
function pass(events: { id: number }, message: unknown): void {
  const index = received.get(events.id) ?? 0
  received.set(events.id, index + 1)
  callbacks[events.id]?.({ message, index })
}

function run(command: string, args: Record<string, unknown>): unknown {
  switch (command) {
    case "load_history":
      return {
        projects: [...projects].map(([id, data]) => ({ id, data })),
        chats: [...chats.values()],
        drafts: [...drafts].map(([chatId, data]) => ({ chatId, data })),
        groups: [...groups].map(([id, data]) => ({ id, data })),
      }
    case "save_chat_group": {
      const { id, data } = args.group as { id: string; data: string }
      groups.set(id, data)
      return null
    }
    case "delete_chat_group":
      groups.delete(args.id as string)
      for (const [id, chat] of chats) {
        if (chat.groupId === args.id) chats.set(id, { ...chat, groupId: null })
      }
      return null
    case "save_project": {
      const { id, data } = args.project as { id: string; data: string }
      projects.set(id, data)
      return null
    }
    case "delete_project":
      projects.delete(args.id as string)
      return null
    case "context_index":
      return summariesEnabled
        ? { maps: [{ folders: ["/work/app"], areas: ["Chat"] }] }
        : null
    case "load_chat":
      return chats.get(args.chatId as string) ?? null
    case "save_chat": {
      if (isFailing) throw "The disk is full."
      const { turns, turnCount, ...chat } = args.chat as SentChat
      saves.push(args.chat as SentChat)
      const kept = chats.get(chat.id)?.turns ?? []
      for (const { position, data } of turns) kept[position] = data
      chats.set(chat.id, { ...chat, turns: kept.slice(0, turnCount) })
      return null
    }
    case "update_chat": {
      const summary = args.chat as SavedChat
      const chat = chats.get(summary.id)
      if (chat) chats.set(summary.id, { ...chat, ...summary })
      return null
    }
    case "delete_chat":
      chats.delete(args.chatId as string)
      drafts.delete(args.chatId as string)
      return null
    case "restore_worktree":
      return false
    case "list_sessions":
      return {
        run: String(processRun),
        sessions: [...agents].map(([chatId, { session }]) => ({
          chatId,
          session,
        })),
      }
    case "attach_session": {
      const agent = agents.get(args.chatId as string)
      if (!agent || agent.session !== args.session) return null
      agent.events = args.events as { id: number }
      for (const batch of agent.batches) {
        if (batch.seq > (args.after as number)) pass(agent.events, batch)
      }
      return { lastTurn: agent.lastTurn }
    }
    case "note_session_saved": {
      const agent = agents.get(args.chatId as string)
      if (!agent || agent.session !== args.session) return null
      agent.batches = agent.batches.filter(
        ({ seq }) => seq > (args.seq as number)
      )
      return null
    }
    case "close_session":
      closed.push(args.chatId as string)
      agents.delete(args.chatId as string)
      return null
    case "save_draft": {
      const { chatId, data } = args.draft as { chatId: string; data: string }
      drafts.set(chatId, data)
      return null
    }
    case "delete_draft":
      drafts.delete(args.chatId as string)
      return null
    case "save_attachment":
      return "2-notes.txt"
    case "read_attachment":
      return new TextEncoder().encode("hello").buffer
    case "open_session":
      opened.push(args)
      agents.set(args.chatId as string, {
        session: args.session as string,
        lastTurn: null,
        batches: [],
        events: args.events as { id: number },
      })
      return null
    case "send_turn":
      sent.push(args.text as string)
      if (isUnreachable) return new Promise(() => undefined)
      {
        const agent = agents.get(args.chatId as string)
        if (agent) agent.lastTurn = args.turnId as string
      }
      return null
    default:
      return null
  }
}

const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  addEventListener: (_name: string, run: () => void) => closing.push(run),
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: (callback: (message: unknown) => void) =>
      callbacks.push(callback) - 1,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === "save_chat" && chatWrite) await chatWrite
      if (command === "save_draft" && draftWrite) await draftWrite
      return run(command, args)
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  // Nothing may go on once the stand-ins are gone.
  isFailing = false
  for (const close of closing) close()
  await wait()
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

type App = Awaited<ReturnType<typeof launch>>

/** Loads rcode anew, the way a restart does: only what was saved is left. */
async function launch() {
  agents.clear()
  processRun += 1
  return openPage()
}

/** Opens another page, while what the last one started goes on. */
async function openPage() {
  for (const path of Object.keys(require.cache)) {
    if (path.includes("/src/lib/")) delete require.cache[path]
  }
  const app = {
    ...(await import("@/lib/chat/store")),
    ...(await import("@/lib/chat/drafts")),
    ...(await import("@/lib/chat/history")),
    ...(await import("@/lib/chat/attachments")),
    ...(await import("@/lib/chat/organize")),
    ...(await import("@/lib/projects/store")),
    ...(await import("@/lib/chat/preferences")),
    ...(await import("@/lib/chat/groups")),
    ...(await import("@/lib/chat/project-move")),
  }
  await app.startHistory()
  return app
}

const model: ChatModel = {
  id: "claude:m",
  agent: "claude",
  cliId: "m",
  name: "Opus",
  note: null,
  isDefault: true,
  efforts: [],
  defaultEffort: null,
}

function prompt(id: string, access: Prompt["access"] = "ask"): Prompt {
  return { id, text: id, attachments: [], model, access }
}

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

/** Waits for something to be saved, instead of for how long that takes. */
async function until(isDone: () => boolean): Promise<void> {
  for (let tries = 0; !isDone() && tries < 300; tries++) await wait(10)
  if (!isDone()) throw new Error("It never happened")
}

const received = new Map<number, number>()
let batches = 0

async function report(...events: SessionEvent[]): Promise<void> {
  const agent = agents.get(opened.at(-1)?.chatId as string)
  if (!agent) throw new Error("No session is open")
  batches += 1
  const batch = { seq: batches, events }
  agent.batches.push(batch)
  pass(agent.events, batch)
  await wait()
}

const end: SessionEvent = {
  type: "turnEnded",
  outcome: "completed",
  message: null,
}

const getChat = (app: App) => app.useChatStore.getState().chats.a

beforeEach(() => {
  for (const list of [saves, opened, sent, closed]) list.length = 0
  chats.clear()
  drafts.clear()
  isFailing = false
  isUnreachable = false
  summariesEnabled = false
})

test("a chat comes back whole and its agent goes on with it", async () => {
  let app = await launch()
  app.sendPrompt("a", "/work/app", prompt("Fix it", "full"))
  await wait()
  await report(
    { type: "ready", nativeId: "native" },
    { type: "text", id: "t", delta: "Done" },
    end
  )
  const before = getChat(app)

  app = await launch()
  expect(app.useChatStore.getState().chats).toEqual({})
  expect(app.useChatStore.getState().saved.a).toMatchObject({
    title: "Fix it",
    folder: "/work/app",
  })
  await app.openChat("a")
  const after = getChat(app)
  expect(after?.turns[0]?.parts).toEqual(before?.turns[0]?.parts ?? [])
  expect(after?.updatedAt).toEqual(before?.updatedAt as Date)
  expect(after?.turns[0]?.prompt?.access).toBe("full")

  app.sendPrompt("a", "/work/app", prompt("More"))
  await wait()
  expect(opened.at(-1)?.resume).toBe("native")
  // It remembers, so it isn't told again.
  expect(sent.at(-1)).toBe("More")
})

test("a card for a secret still waits after a restart", async () => {
  let app = await launch()
  app.sendPrompt("a", "/work/app", prompt("Push it"))
  await wait()
  const card = {
    type: "secret" as const,
    id: "s",
    turnId: getChat(app)?.turns[0]?.id ?? "",
    label: "GitHub token",
    reason: "To push",
    fields: [{ name: "value", label: "GitHub token" }],
    isSingle: true,
  }
  app.useChatStore.setState(({ chats }) => ({
    chats: { a: { ...(chats.a as Conversation), requests: [card] } },
  }))
  await report(end)

  // Nobody opens the chat, so the launch has to.
  app = await launch()
  await wait()
  expect(getChat(app)?.requests).toEqual([card])
})

test("a chat remembers which one it was branched off from", async () => {
  let app = await launch()
  app.sendPrompt("a", "/work/app", prompt("Fix it"))
  await wait()
  await report(end)
  const branchedFrom = { chatId: "b", title: "First", turnId: "Fix it" }
  const chat = getChat(app)
  if (!chat) throw new Error("The chat isn't open")
  app.useChatStore.setState({ chats: { a: { ...chat, branchedFrom } } })
  await wait()

  app = await launch()
  await app.openChat("a")
  expect(getChat(app)?.branchedFrom).toEqual(branchedFrom)
})

test("a side chat comes back with the chat it's about after a restart", async () => {
  let app = await launch()
  app.sendPrompt("a", "/work/app", prompt("Fix it"))
  await wait()
  await report(end)
  const chat = getChat(app)
  if (!chat) throw new Error("The chat isn't open")
  const sideOf = { chatId: "a", turnId: "Fix it" }
  const side = { ...chat, id: "side", title: "Why?", sideOf }
  app.useChatStore.setState({ chats: { a: chat, side } })
  await wait()

  app = await launch()
  // Known from the list, so it's never listed as a chat of its own.
  expect(app.useChatStore.getState().saved.side?.sideOf).toEqual(sideOf)
  await app.openChat("side")
  const { chats } = app.useChatStore.getState()
  expect(chats.side).toMatchObject({ title: "Why?", sideOf })
  // Its agent is told that chat, so it's read along.
  expect(chats.a?.turns).toHaveLength(1)
})

test("summarizes a finished turn in a separate session and saves its record", async () => {
  const app = await launch()
  summariesEnabled = true
  app.sendPrompt("a", "/work/app", prompt("Keep the composer draft", "full"))
  await wait()
  await report(end)
  await until(() => opened.length === 2 && sent.length === 2)

  expect(opened[1]).toMatchObject({
    folder: null,
    followChanges: false,
    settings: { access: "ask", model: "m" },
  })
  expect(opened[1]?.chatId).not.toBe("a")
  expect(sent[1]).toContain('"areas":["Chat"]')
  const record = {
    kind: "fix",
    title: "Keep composer drafts",
    area: "Chat",
    summary:
      "The composer saves drafts before navigation. That preserves unsent work.",
  }
  await report(
    { type: "text", id: "summary", delta: JSON.stringify(record) },
    end
  )
  await until(() => Boolean(chats.get("a")?.turns[0]?.includes('"record"')))
  expect(JSON.parse(chats.get("a")?.turns[0] ?? "{}").record).toEqual(record)
})

test("only saves the messages that changed", async () => {
  const app = await launch()
  app.sendPrompt("a", undefined, prompt("one"))
  await wait()
  await report(end)
  saves.length = 0
  app.sendPrompt("a", undefined, prompt("two"))
  await wait()
  await report(end)
  expect(
    saves.flatMap(({ turns }) => turns.map(({ position }) => position))
  ).not.toContain(0)
  expect(chats.get("a")?.turns).toHaveLength(2)
})

test("a reply that was cut off comes back as far as it got", async () => {
  let app = await launch()
  app.sendPrompt("a", undefined, prompt("one"))
  await wait()
  await report({ type: "text", id: "t", delta: "Half" })
  await until(() => Boolean(chats.get("a")?.turns[0]?.includes("Half")))

  app = await launch()
  await app.openChat("a")
  const turn = getChat(app)?.turns[0]
  expect(turn?.status).toBe("interrupted")
  expect(turn?.parts[0]).toMatchObject({ text: "Half" })
})

test("another page goes on with a reply without losing or repeating any", async () => {
  let app = await launch()
  app.sendPrompt("a", undefined, prompt("one"))
  app.sendPrompt("a", undefined, prompt("two"), "queue")
  await wait()
  await report({ type: "turnStarted" }, { type: "text", id: "t", delta: "On" })
  await until(() => Boolean(chats.get("a")?.turns[0]?.includes("On")))
  // The page goes before it saves this.
  await report({ type: "text", id: "t", delta: "ce" })

  app = await openPage()
  expect(closed).toEqual([])
  await wait()
  expect(getChat(app)?.turns).toHaveLength(1)
  expect(getChat(app)?.turns[0]).toMatchObject({
    status: "running",
    parts: [{ text: "Once" }],
  })

  await report({ type: "text", id: "t", delta: " more" }, end)
  expect(getChat(app)?.turns[0]).toMatchObject({
    status: "completed",
    parts: [{ text: "Once more" }],
  })
  // Its agent goes on with what waited, without a new session.
  expect(sent.at(-1)).toEndWith("two")
  expect(sent).toHaveLength(2)
  expect(opened).toHaveLength(1)
})

test("another page still shows what the agent asked", async () => {
  let app = await launch()
  app.sendPrompt("a", undefined, prompt("one"))
  await wait()
  const questions = [
    { id: "q", header: "", text: "Which?", options: [], multiple: false },
  ]
  await report({ type: "question", id: "r", questions })
  await until(() => Boolean(chats.get("a")?.data.includes("Which?")))

  app = await openPage()
  expect(getChat(app)?.requests).toMatchObject([{ type: "question", id: "r" }])
})

test("a message that was on its way arrives once from the next page", async () => {
  let app = await launch()
  isUnreachable = true
  app.sendPrompt("a", undefined, prompt("one"))
  await until(() => sent.length === 1)
  await until(() => Boolean(chats.get("a")?.data.includes('"live"')))
  isUnreachable = false

  app = await openPage()
  await until(() => sent.length === 2)
  expect(getChat(app)?.turns).toMatchObject([{ id: "one", status: "running" }])

  // It did arrive this time, so the page after that sends nothing.
  app = await openPage()
  await wait()
  expect(sent).toHaveLength(2)
  expect(getChat(app)?.turns).toMatchObject([{ status: "running" }])
})

test("an agent whose chat is gone is closed by the next page", async () => {
  const app = await launch()
  app.sendPrompt("a", undefined, prompt("one"))
  await wait()
  chats.delete("a")
  await openPage()
  expect(closed).toEqual(["a"])
})

test("a draft and its files come back until they are sent", async () => {
  let app = await launch()
  app.changeDraft("a", { text: "Not yet", folder: "/work/app" })
  app.addDraftFiles("a", [new File(["hello"], "notes.txt")])
  await until(() => Boolean(drafts.get("a")?.includes("2-notes.txt")))

  app = await launch()
  const draft = app.useChatStore.getState().drafts.a
  expect(draft).toMatchObject({ text: "Not yet", folder: "/work/app" })
  const file = draft?.attachments[0]
  expect(file).toMatchObject({ name: "notes.txt", saved: "2-notes.txt" })
  expect(file?.file).toBeUndefined()
  if (file) expect(await (await app.readFile(file)).text()).toBe("hello")

  app.sendPrompt("a", "/work/app", {
    ...prompt("Now"),
    attachments: app.takeDraft("a"),
  })
  await wait()
  expect(drafts.size).toBe(0)
  expect(chats.get("a")?.turns[0]).toContain("2-notes.txt")
})

test("what a captured window is comes back with its picture", async () => {
  const capture = { app: "Safari", title: "Docs", text: "Read this" }
  const attachment = {
    id: "shot",
    chatId: "a",
    name: "window.png",
    size: 5,
    type: "image/png",
    kind: "image" as const,
    saved: "1-window.png",
    capture,
  }
  let app = await launch()
  app.sendPrompt("a", undefined, {
    ...prompt("Look"),
    attachments: [attachment],
  })
  app.changeDraft("shot", {
    attachments: [{ ...attachment, chatId: "shot" }],
  })
  await until(() => Boolean(drafts.get("shot")?.includes("Safari")))

  app = await launch()
  await app.openChat("a")
  const { drafts: kept } = app.useChatStore.getState()
  expect(kept.shot?.attachments[0]?.capture).toEqual(capture)
  const sent = getChat(app)?.turns[0]?.prompt?.attachments[0]
  expect(sent?.capture).toEqual(capture)
  drafts.delete("shot")
})

test("New chat leaves what was written as a draft", async () => {
  const app = await launch()
  const { draftId } = app.useChatStore.getState()
  app.startNewChat()
  expect(app.useChatStore.getState().draftId).toBe(draftId)
  app.changeDraft(draftId, { text: "Later" })
  app.startNewChat()
  const state = app.useChatStore.getState()
  expect(state.draftId).not.toBe(draftId)
  expect(state.drafts[draftId]?.text).toBe("Later")
})

test("restarting waits for the latest draft behind an in-flight write", async () => {
  const app = await launch()
  const write = Promise.withResolvers<void>()
  draftWrite = write.promise
  try {
    app.changeDraft("a", { text: "Before" })
    const firstFlush = app.flushHistory()
    app.changeDraft("a", { text: "Latest draft" })
    const restart = app.flushHistory()
    write.resolve()
    await Promise.all([firstFlush, restart])
    expect(JSON.parse(drafts.get("a") ?? "{}").text).toBe("Latest draft")
  } finally {
    write.resolve()
    draftWrite = undefined
  }
})

test("restarting saves drafts written while chat history is flushing", async () => {
  const app = await launch()
  const write = Promise.withResolvers<void>()
  chatWrite = write.promise
  try {
    app.sendPrompt("a", "/work/app", prompt("Save this chat"))
    const restart = app.flushHistory()
    await Promise.resolve()
    app.changeDraft("other", { text: "Save this draft too" })
    write.resolve()
    await restart
    expect(JSON.parse(drafts.get("other") ?? "{}").text).toBe(
      "Save this draft too"
    )
  } finally {
    write.resolve()
    chatWrite = undefined
  }
})

test("an emptied New chat is reused in the folder chosen since", async () => {
  const app = await launch()
  const { draftId } = app.useChatStore.getState()
  app.changeDraft(draftId, { text: "Later" })
  app.changeDraft(draftId, { text: "" })
  app.usePreferences.getState().chooseFolder("/work/other")
  app.startNewChat()
  const state = app.useChatStore.getState()
  expect(state.draftId).toBe(draftId)
  expect(state.drafts[draftId]?.folder).toBe("/work/other")
})

test("archiving stops the agent, keeps the chat and survives a restart", async () => {
  let app = await launch()
  app.sendPrompt("a", undefined, prompt("one"))
  await wait()
  app.sendPrompt("a", undefined, prompt("queued"))
  app.archiveChats(["a"])
  await wait()
  expect(closed).toEqual(["a"])
  // Nothing that waited goes out after it.
  expect(sent).toEqual([`${app.newAgentNote}\n\none`])
  expect(getChat(app)?.turns[0]?.status).toBe("interrupted")

  // Without opening it first.
  app = await launch()
  expect(app.useChatStore.getState().saved.a?.archivedAt).toBeInstanceOf(Date)
  app.unarchiveChat("a")
  app.renameChat("a", " Named ")
  await wait()
  app = await launch()
  expect(app.useChatStore.getState().saved.a).toMatchObject({ title: "Named" })
  expect(app.useChatStore.getState().saved.a?.archivedAt).toBeUndefined()
  await app.openChat("a")
  expect(getChat(app)?.queue).toHaveLength(1)
})

test("a deleted chat is gone, even in the middle of a reply", async () => {
  let app = await launch()
  app.sendPrompt("a", undefined, prompt("one"))
  await wait()
  app.changeDraft("a", { text: "Unsent" })
  await report({ type: "text", id: "t", delta: "Half" })
  app.deleteChat("a")
  await wait(1100)
  expect(chats.has("a") || drafts.has("a")).toBe(false)
  app = await launch()
  await app.openChat("a")
  expect(getChat(app)).toBeUndefined()
})

test("projects come back after a restart, and removed ones don't", async () => {
  const project = {
    id: "p",
    name: "Shop",
    icon: { kind: "symbol", name: "rocket", color: "blue" },
    folders: ["/w/web", "/w/api"],
    createdAt: 1,
  } as const
  let app = await launch()
  await app.saveProject({ ...project, folders: [...project.folders] })
  await app.saveProject({ ...project, name: "Store", folders: ["/w/web"] })
  projects.set("broken", "{}")
  projects.set("cut", "{")

  app = await launch()
  expect(app.useProjectStore.getState().projects).toEqual([
    { ...project, name: "Store", folders: ["/w/web"] },
  ])
  await app.forgetProject("p")
  app = await launch()
  expect(app.useProjectStore.getState().projects).toEqual([])
  projects.clear()
})

test("says when saving fails", async () => {
  const app = await launch()
  isFailing = true
  app.sendPrompt("a", undefined, prompt("one"))
  await wait()
  expect(app.useChatStore.getState().historyError).toBe("The disk is full.")

  // What couldn't be saved gets another try when the window closes.
  expect(chats.has("a")).toBe(false)
  isFailing = false
  closing.at(-1)?.()
  await wait()
  expect(chats.has("a")).toBe(true)
  expect(app.useChatStore.getState().historyError).toBeUndefined()
})

test("a worktree, a settled chat and a draft's checkout outlive a restart", async () => {
  let app = await launch()
  app.sendPrompt("a", "/work/app", prompt("Fix it"), "queue", {
    kind: "worktree",
    path: "/trees/app/fix",
    branch: "fix",
  })
  await wait()
  await report(end)
  app.settleChats(["a"])
  app.changeDraft("b", {
    text: "Later",
    folder: "/work/app",
    workspace: { kind: "new", base: "dev" },
  })
  await until(() => drafts.has("b"))
  const before = getChat(app)

  app = await launch()
  const { saved, drafts: kept } = app.useChatStore.getState()
  expect(saved.a).toMatchObject({ worktree: "/trees/app/fix", branch: "fix" })
  expect(saved.a?.settledAt).toEqual(before?.settledAt)
  expect(saved.a?.askedAt).toEqual(before?.askedAt)
  expect(kept.b?.workspace).toEqual({ kind: "new", base: "dev" })
  app.unsettleChat("a")
  await until(() => {
    const row = chats.get("a") as unknown as Record<string, unknown>
    return row.settledAt === null && row.unsettledAt !== null
  })
})

test("a chat's group and its move to another project outlive a restart", async () => {
  let app = await launch()
  await app.saveProject({
    id: "api",
    name: "API",
    icon: { kind: "symbol", name: "rocket", color: "blue" },
    folders: ["/work/api"],
    createdAt: 1,
  })
  app.sendPrompt("a", "/work/app", prompt("Fix it"))
  await wait()
  await report(end)
  const groupId = await app.createGroup({
    name: "Launch",
    color: "teal",
    chatIds: ["a"],
  })
  await app.moveToProject("a", "/work/api")
  await until(() => {
    const row = chats.get("a") as unknown as Record<string, unknown>
    return row.groupId === groupId && row.folder === "/work/api"
  })

  app = await launch()
  expect(app.useGroupStore.getState().groups).toMatchObject([
    { id: groupId, name: "Launch", color: "teal" },
  ])
  expect(app.useChatStore.getState().saved.a).toMatchObject({
    groupId,
    folder: "/work/api",
  })
  await app.openChat("a")
  expect(getChat(app)?.projectMoves).toEqual([
    { at: expect.any(Number), from: "/work/app", to: "/work/api" },
  ])

  // Its chat stays when the group goes.
  await app.deleteGroup(groupId)
  await until(() => {
    const row = chats.get("a") as unknown as Record<string, unknown>
    return row.groupId === null
  })
  app = await launch()
  expect(app.useGroupStore.getState().groups).toEqual([])
  expect(app.useChatStore.getState().saved.a?.groupId).toBeUndefined()
  groups.clear()
  projects.clear()
})
