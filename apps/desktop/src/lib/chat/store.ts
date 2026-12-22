import { create } from "zustand"

import {
  answerRequest,
  closeAllSessions,
  interruptTurn,
  openSession,
  saveAttachment,
  sendTurn,
  undoChanges,
} from "@/lib/agents/session"
import { revokeAttachment } from "@/lib/chat/attachments"
import { listEdits } from "@/lib/chat/changes"
import { applyEvents, endTurn, startTurn } from "@/lib/chat/events"
import { withHandoff } from "@/lib/chat/handoff"
import type {
  SessionAnswer,
  SessionEvent,
  SessionSettings,
} from "@/models/agents/session"
import type {
  AgentId,
  ChatAttachment,
  Conversation,
  Prompt,
} from "@/models/chat"

type ChatStore = {
  chats: Record<string, Conversation>
  /** The chat that `/` writes. It becomes a real one with its first message. */
  draftId: string
}

/** Every chat of this session. They live outside the pages, so an agent keeps
 * working while another page is open. */
export const useChatStore = create<ChatStore>()(() => ({
  chats: {},
  draftId: crypto.randomUUID(),
}))

type Connection = {
  agent: AgentId
  folder: string | undefined
  opened: Promise<void>
  /** Whether the agent knows what was said before. */
  informed: boolean
  /** Whether it must be replaced before the next message. */
  isStale?: boolean
  /** Whether its edits were taken back, which it hasn't been told. */
  hasUndone?: boolean
}

const connections = new Map<string, Connection>()
/** Messages that haven't reached their agent, so stopping them is local. */
const undelivered = new Set<string>()
/** The name each file got in its chat's folder. */
const uploads = new WeakMap<ChatAttachment, Promise<string>>()
const pending = new Map<string, SessionEvent[]>()
let frame: { cancel: () => void } | undefined

// A reload loses the chats, so their agents have nobody to answer to.
const ready = closeAllSessions().catch(() => undefined)

function update(
  chatId: string,
  change: (chat: Conversation) => Conversation
): void {
  useChatStore.setState(({ chats }) => {
    const chat = chats[chatId]
    if (!chat) return {}
    const next = change(chat)
    return next === chat ? {} : { chats: { ...chats, [chatId]: next } }
  })
}

function getChat(chatId: string): Conversation | undefined {
  return useChatStore.getState().chats[chatId]
}

function isRunning(chat: Conversation | undefined): boolean {
  return chat?.turns.at(-1)?.status === "running"
}

/** Applies everything that arrived since the last frame in one render. */
function flush(): void {
  frame?.cancel()
  frame = undefined
  const batches = [...pending]
  pending.clear()
  const now = Date.now()
  for (const [chatId, events] of batches) {
    // A new session is told what was said, which the old one can't recall.
    if (events.some(({ type }) => type === "forgotten")) {
      connections.delete(chatId)
    }
    update(chatId, (chat) => applyEvents(chat, events, now))
    if (events.some(({ type }) => type === "turnEnded")) sendNext(chatId)
  }
}

function receive(chatId: string, events: SessionEvent[]): void {
  const waiting = pending.get(chatId)
  if (waiting) waiting.push(...events)
  else pending.set(chatId, [...events])
  if (frame) return
  // A hidden window gets no frames, but its agents still make progress.
  const request = requestAnimationFrame(flush)
  const timer = setTimeout(flush, 100)
  frame = {
    cancel: () => {
      cancelAnimationFrame(request)
      clearTimeout(timer)
    },
  }
}

type SessionChoice = Pick<Prompt, "model" | "effort" | "access">

function toSettings({ model, effort, access }: SessionChoice): SessionSettings {
  const option = model.efforts.find(({ id }) => id === effort)
  return {
    // Some CLIs have a model id per effort instead of a setting.
    model: option?.modelId ?? model.cliId,
    effort: option && !option.modelId ? option.id : null,
    access,
  }
}

/** Returns the chat's agent, starting it when it isn't the one asked for. */
function connect(
  chatId: string,
  folder: string | undefined,
  choice: SessionChoice
): Connection {
  const { agent } = choice.model
  const current = connections.get(chatId)
  if (
    current?.agent === agent &&
    current.folder === folder &&
    !current.isStale
  ) {
    return current
  }
  // One at a time, or the agent that opens last could be the one left behind.
  const before = current ? current.opened.catch(() => undefined) : ready
  const connection: Connection = {
    agent,
    folder,
    informed: false,
    opened: before.then(() =>
      openSession({
        chatId,
        provider: agent,
        folder,
        settings: toSettings(choice),
        onEvents: (events) => {
          if (connections.get(chatId) === connection) receive(chatId, events)
        },
      })
    ),
  }
  // Reported with the message that needs it.
  connection.opened.catch(() => undefined)
  connections.set(chatId, connection)
  return connection
}

/** Starts the agent while the message is still being written. */
export function warmUp(
  chatId: string,
  folder: string | undefined,
  choice: SessionChoice
): void {
  if (!isRunning(getChat(chatId))) connect(chatId, folder, choice)
}

/** Sends a message, or holds it until the agent finishes the current one. */
export function sendPrompt(
  chatId: string,
  folder: string | undefined,
  prompt: Prompt
): void {
  const chat = getChat(chatId)
  if (isRunning(chat)) {
    update(chatId, (chat) => ({ ...chat, queue: [...chat.queue, prompt] }))
    return
  }
  if (!chat) {
    const created: Conversation = {
      id: chatId,
      title: toTitle(prompt),
      updatedAt: new Date(),
      folder,
      turns: [],
      queue: [],
      requests: [],
    }
    useChatStore.setState(({ chats }) => ({
      chats: { ...chats, [chatId]: created },
    }))
  }
  start(chatId, prompt)
}

function start(chatId: string, prompt: Prompt): void {
  const now = Date.now()
  undelivered.add(prompt.id)
  update(chatId, (chat) => ({
    ...chat,
    // Another agent starts with a context of its own.
    context:
      chat.turns.at(-1)?.model.agent === prompt.model.agent
        ? chat.context
        : undefined,
    updatedAt: new Date(now),
    turns: [...chat.turns, startTurn(prompt.model, now, prompt)],
  }))
  deliver(chatId, prompt)
    .catch((error: unknown) => {
      // The next try starts from a new session.
      connections.delete(chatId)
      if (getChat(chatId)?.turns.at(-1)?.id !== prompt.id) return
      const message = error instanceof Error ? error.message : String(error)
      update(chatId, (chat) => endTurn(chat, "failed", message, Date.now()))
    })
    .finally(() => undelivered.delete(prompt.id))
}

/** Copies a file to the chat once, however often it is sent. */
function upload(chatId: string, attachment: ChatAttachment): Promise<string> {
  const known = uploads.get(attachment)
  if (known) return known
  const saving = saveAttachment(chatId, attachment.file)
  uploads.set(attachment, saving)
  saving.catch(() => uploads.delete(attachment))
  return saving
}

async function deliver(chatId: string, prompt: Prompt): Promise<void> {
  const chat = getChat(chatId)
  if (!chat) return
  const connection = connect(chatId, chat.folder, prompt)
  const earlier = connection.informed ? [] : chat.turns.slice(0, -1)
  const { text, attachments } = withHandoff(prompt.text, earlier, chat.folder)
  const [names] = await Promise.all([
    Promise.all(
      [...attachments, ...prompt.attachments].map((attachment) =>
        upload(chatId, attachment)
      )
    ),
    connection.opened,
  ])
  // It was stopped on the way.
  if (!undelivered.delete(prompt.id)) return
  connection.informed = true
  // A new agent reads it in the handoff.
  const note =
    connection.hasUndone && !earlier.length
      ? "[I undid file changes you made earlier in this chat. Read the files again before relying on them.]\n\n"
      : ""
  connection.hasUndone = false
  await sendTurn(chatId, note + text, names, toSettings(prompt))
}

/** Sends the next held message, unless the last one went wrong. */
function sendNext(chatId: string): void {
  const chat = getChat(chatId)
  if (!chat || isRunning(chat) || chat.turns.at(-1)?.status === "failed") return
  const next = chat.queue[0]
  if (next) sendQueued(chatId, next.id)
}

export function sendQueued(chatId: string, promptId: string): void {
  const chat = getChat(chatId)
  const prompt = chat?.queue.find(({ id }) => id === promptId)
  if (!prompt || isRunning(chat)) return
  update(chatId, (chat) => ({
    ...chat,
    queue: chat.queue.filter(({ id }) => id !== promptId),
  }))
  start(chatId, prompt)
}

export function removeQueued(chatId: string, promptId: string): void {
  update(chatId, (chat) => {
    const removed = chat.queue.find(({ id }) => id === promptId)
    removed?.attachments.forEach(revokeAttachment)
    return { ...chat, queue: chat.queue.filter((item) => item !== removed) }
  })
}

/** Sends the last message again, in place of the try that failed. */
export function retry(chatId: string): void {
  const last = getChat(chatId)?.turns.at(-1)
  if (!last?.prompt || last.status === "running") return
  const prompt = { ...last.prompt, id: crypto.randomUUID() }
  update(chatId, (chat) => ({ ...chat, turns: chat.turns.slice(0, -1) }))
  start(chatId, prompt)
}

/** Stops the agent. What it did so far stays. */
export function stop(chatId: string): void {
  const turn = getChat(chatId)?.turns.at(-1)
  if (turn?.status !== "running") return
  if (undelivered.delete(turn.id)) {
    update(chatId, (chat) =>
      endTurn(chat, "interrupted", undefined, Date.now())
    )
    sendNext(chatId)
    return
  }
  interruptTurn(chatId).catch(() => {
    connections.delete(chatId)
    update(chatId, (chat) =>
      endTurn(chat, "interrupted", undefined, Date.now())
    )
    sendNext(chatId)
  })
}

/**
 * Sends a waiting follow-up right away. The agent stops first, and one that
 * takes over learns what it had done until then.
 */
export function steer(chatId: string, promptId: string): void {
  if (!isRunning(getChat(chatId))) {
    sendQueued(chatId, promptId)
    return
  }
  update(chatId, (chat) => ({
    ...chat,
    queue: chat.queue.toSorted(
      (a, b) => Number(b.id === promptId) - Number(a.id === promptId)
    ),
  }))
  stop(chatId)
}

/** Puts the files a reply changed back, and tells the agent next time. */
export async function undoTurn(chatId: string, turnId: string): Promise<void> {
  const chat = getChat(chatId)
  const turn = chat?.turns.find(({ id }) => id === turnId)
  if (!chat || !turn || turn.isUndone || isRunning(chat)) return
  await undoChanges(chatId, chat.folder, listEdits(turn.parts))
  const connection = connections.get(chatId)
  if (connection) connection.hasUndone = true
  update(chatId, (chat) => ({
    ...chat,
    turns: chat.turns.map((item) =>
      item.id === turnId ? { ...item, isUndone: true } : item
    ),
  }))
}

/** Goes back to before a message, dropping it and everything after it. */
export function restore(chatId: string, turnId: string): void {
  const chat = getChat(chatId)
  const index = chat?.turns.findIndex(({ id }) => id === turnId) ?? -1
  if (index < 1 || isRunning(chat)) return
  // The agent still remembers what was dropped, so a new one takes its place.
  const connection = connections.get(chatId)
  if (connection) connections.set(chatId, { ...connection, isStale: true })
  update(chatId, (chat) => {
    for (const { prompt } of chat.turns.slice(index)) {
      prompt?.attachments.forEach(revokeAttachment)
    }
    return {
      ...chat,
      turns: chat.turns.slice(0, index),
      context: undefined,
      updatedAt: new Date(),
    }
  })
}

export function answer(
  chatId: string,
  requestId: string,
  reply: SessionAnswer
): void {
  update(chatId, (chat) => ({
    ...chat,
    requests: chat.requests.filter(({ id }) => id !== requestId),
  }))
  answerRequest(chatId, requestId, reply).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error)
    connections.delete(chatId)
    update(chatId, (chat) => endTurn(chat, "failed", message, Date.now()))
  })
}

/** Gives `/` an empty chat again once its last one was sent. */
export function renewDraft(): void {
  const { chats, draftId } = useChatStore.getState()
  if (chats[draftId]) {
    useChatStore.setState({ draftId: crypto.randomUUID() })
  }
}

function toTitle({ text, attachments }: Prompt): string {
  const line = text.split("\n").find((part) => part.trim())
  return line?.trim().slice(0, 80) || attachments[0]?.file.name || "New chat"
}
