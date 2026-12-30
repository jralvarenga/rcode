import { openChat } from "@/lib/chat/history"
import { useChatStore } from "@/lib/chat/store"
import { errorMessage } from "@/lib/errors"
import { iso } from "@/lib/remote/names"
import {
  type AskedRequest,
  chatRecords,
  type Detail,
  placeRequest,
  type Records,
  toProjection,
} from "@/lib/remote/records"
import { type RemoteStream, RpcFailure } from "@/lib/remote/rpc"
import { eventLogId, lastSequence, nextSequence } from "@/lib/remote/sequence"
import {
  placeOfThread,
  type RemoteContext,
  type Row,
  remoteRequests,
  remoteSecrets,
  toProjects,
  toThread,
  toThreadRow,
} from "@/lib/remote/threads"
import { allChats, getContext, isReady } from "@/lib/remote/world"
import type { ChatSummary, Conversation } from "@/models/chat"

/** Older replies come without what their tools returned, until it's asked for. */
const TURNS_IN_DETAIL = 20

/** A stream that knows the number of the last thing it told. */
export type NumberedStream = RemoteStream & { sequence: () => number }

type Known = { row: Row; json: string }

const rows = new WeakMap<
  ChatSummary | Conversation,
  Known & { context: RemoteContext }
>()

/** A chat's row, made again only when the chat or what is around it changed. */
function readRow(chat: ChatSummary | Conversation, context: RemoteContext) {
  const known = rows.get(chat)
  if (known?.context === context) return known
  const row = toThreadRow(chat, context)
  const made = { row, json: JSON.stringify(row), context }
  rows.set(chat, made)
  return made
}

/** Reads every chat for a list: those that show, and the archived ones. */
export function readShell(): {
  projects: Row[]
  threads: Row[]
  archivedThreads: Row[]
} {
  const context = getContext()
  const chats = allChats()
  const place = (wanted: "active" | "archive") =>
    chats
      .filter((chat) => placeOfThread(chat) === wanted)
      .map((chat) => readRow(chat, context).row)
  return {
    projects: toProjects(chats, context),
    threads: place("active"),
    archivedThreads: place("archive"),
  }
}

/** Follows the list of projects and chats. */
export function shellStream(): NumberedStream {
  let sent: { projects: Map<string, string>; threads: Map<string, string> }
  let sequence = 0

  const start = () => {
    const shell = readShell()
    sequence = lastSequence()
    const toMap = (all: Row[]) =>
      new Map(all.map((row) => [row.id, JSON.stringify(row)]))
    sent = {
      projects: toMap(shell.projects),
      threads: toMap([...shell.threads, ...shell.archivedThreads]),
    }
    return [
      {
        kind: "snapshot",
        snapshot: {
          schemaVersion: 1,
          snapshotSequence: sequence,
          eventLogId,
          ...shell,
        },
      },
      { kind: "synchronized", throughSequence: sequence, eventLogId },
    ]
  }

  const changes = () => {
    const items: unknown[] = []
    const add = (item: Record<string, unknown>) => {
      sequence = nextSequence()
      items.push({ ...item, sequence })
    }
    const context = getContext()
    const chats = allChats()
    const projects = new Map<string, string>()
    // Before the chats that are in them.
    for (const project of toProjects(chats, context)) {
      const json = JSON.stringify(project)
      projects.set(project.id, json)
      if (sent.projects.get(project.id) !== json) {
        add({ kind: "project.updated", project })
      }
    }
    const threads = new Map<string, string>()
    for (const chat of chats) {
      const { row, json } = readRow(chat, context)
      threads.set(chat.id, json)
      if (sent.threads.get(chat.id) !== json) {
        const location = placeOfThread(chat)
        add({ kind: "thread.updated", location, thread: row })
      }
    }
    for (const id of sent.threads.keys()) {
      if (threads.has(id)) continue
      add({ kind: "thread.removed", location: "active", threadId: id })
    }
    for (const id of sent.projects.keys()) {
      if (!projects.has(id)) add({ kind: "project.removed", projectId: id })
    }
    sent = { projects, threads }
    return items
  }

  return {
    sequence: () => sequence,
    pull: () => {
      if (!isReady()) return []
      return sent ? changes() : start()
    },
  }
}

export function notFound(threadId: string, message?: string): RpcFailure {
  return new RpcFailure({
    _tag: "OrchestrationV2GetThreadProjectionError",
    threadId,
    message: message ?? "This chat doesn’t exist anymore.",
  })
}

/** The event that carries each kind of record, in the order they're needed. */
const recordEvents = [
  ["runs", "run.updated"],
  ["nodes", "node.updated"],
  ["messages", "message.updated"],
  ["plans", "plan.updated"],
  ["subagents", "subagent.updated"],
  ["runtimeRequests", "runtime-request.updated"],
  ["turnItems", "turn-item.updated"],
] as const satisfies readonly (readonly [keyof Records, string])[]

/** Follows one chat: its messages, its replies as they're written, and its questions. */
export function threadStream(chatId: string): NumberedStream {
  const asked = new Map<string, AskedRequest>()
  let sent: Map<string, Known> | undefined
  let sentThread: Known | undefined
  let firstInDetail = 0
  let sequence = 0
  let problem: string | undefined
  let isGone = false

  openChat(chatId)?.catch((error: unknown) => {
    problem = errorMessage(error)
  })

  const detailOf = (index: number): Detail =>
    index < firstInDetail ? "none" : "short"

  /** Apps keep an answered question, and rcode doesn't. */
  const noteRequests = (chat: Conversation) => {
    const now = Date.now()
    const requests = [...remoteRequests(chat), ...remoteSecrets(chat)]
    const open = new Set(requests.map(({ id }) => id))
    for (const request of requests) {
      if (asked.has(request.id)) continue
      const placed = placeRequest(chat, request, now)
      if (placed) asked.set(request.id, placed)
    }
    for (const [id, request] of asked) {
      if (!open.has(id) && !request.answeredAt) {
        asked.set(id, { ...request, answeredAt: now })
      }
    }
  }

  const remember = (records: Records): Map<string, Known> => {
    const known = new Map<string, Known>()
    for (const [name] of recordEvents) {
      for (const row of records[name]) {
        const key = `${name}/${row.id}`
        const before = sent?.get(key)
        known.set(
          key,
          before?.row === row ? before : { row, json: JSON.stringify(row) }
        )
      }
    }
    return known
  }

  const start = (chat: Conversation) => {
    firstInDetail = Math.max(0, chat.turns.length - TURNS_IN_DETAIL)
    const records = chatRecords(chat, [...asked.values()], detailOf)
    const context = getContext()
    sent = remember(records)
    const thread = toThread(chat, context)
    sentThread = { row: thread, json: JSON.stringify(thread) }
    sequence = nextSequence()
    return [
      {
        kind: "snapshot",
        snapshotSequence: sequence,
        eventLogId,
        projection: toProjection(chat, records, context),
      },
      { kind: "synchronized", eventLogId },
    ]
  }

  const changes = (chat: Conversation, before: Map<string, Known>) => {
    const records = chatRecords(chat, [...asked.values()], detailOf)
    const next = remember(records)
    // Apps can't be told to forget one, so they start over.
    for (const key of before.keys()) if (!next.has(key)) return start(chat)

    const items: unknown[] = []
    const occurredAt = iso(Date.now())
    const add = (type: string, payload: Row) => {
      sequence = nextSequence()
      const id = `event:${sequence}`
      const event = { id, threadId: chatId, occurredAt, type, payload }
      items.push({ kind: "event", sequence, event })
    }
    // A reply that only got longer is sent as what was added to it.
    const grown = new Set<string>()
    for (const { row } of next.values()) {
      const delta = textDelta(before.get(`turnItems/${row.id}`)?.row, row)
      if (!delta) continue
      grown.add(`turnItems/${row.id}`)
      if (delta.target === "message") grown.add(`messages/${delta.id}`)
      if (delta.target === "plan") grown.add(`plans/${delta.id}`)
      sequence = nextSequence()
      items.push({ kind: "text-delta", sequence, occurredAt, ...delta })
    }
    for (const [name, type] of recordEvents) {
      for (const row of records[name]) {
        const key = `${name}/${row.id}`
        if (grown.has(key)) continue
        if (before.get(key)?.json !== next.get(key)?.json) add(type, row)
      }
    }
    const thread = toThread(chat, getContext())
    const json = JSON.stringify(thread)
    if (json !== sentThread?.json) add("thread.metadata-updated", thread)
    sent = next
    sentThread = { row: thread, json }
    return items
  }

  return {
    sequence: () => sequence,
    pull: () => {
      const { chats, saved, isListed } = useChatStore.getState()
      const chat = chats[chatId]
      if (!chat) {
        if (problem) throw notFound(chatId, problem)
        // It's still being read.
        if (!isListed || saved[chatId] || isGone) return []
        if (!sentThread) throw notFound(chatId)
        isGone = true
        sequence = nextSequence()
        return [removal(sentThread.row, sequence)]
      }
      if (!isReady()) return []
      noteRequests(chat)
      return sent ? changes(chat, sent) : start(chat)
    },
  }
}

function removal(thread: Row, sequence: number): Record<string, unknown> {
  const occurredAt = iso(Date.now())
  return {
    kind: "event",
    sequence,
    event: {
      id: `event:${sequence}`,
      threadId: thread.id,
      occurredAt,
      type: "thread.deleted",
      payload: { ...thread, deletedAt: occurredAt },
    },
  }
}

/** What was added to text an app already has the start of. */
function textDelta(
  before: Row | undefined,
  after: Row
): Record<string, unknown> | undefined {
  if (!before || before === after) return undefined
  const field =
    after.type === "proposed_plan"
      ? "markdown"
      : after.type === "assistant_message" || after.type === "reasoning"
        ? "text"
        : undefined
  if (!field) return undefined
  const had = before[field]
  const text = after[field]
  if (typeof had !== "string" || typeof text !== "string") return undefined
  if (!before.streaming || !after.streaming) return undefined
  if (text.length <= had.length || !text.startsWith(had)) return undefined
  const added = { offset: had.length, chunk: text.slice(had.length) }
  switch (after.type) {
    case "assistant_message":
      return {
        target: "message",
        id: String(after.messageId),
        mirrorItemId: after.id,
        ...added,
        updatedAt: after.updatedAt,
      }
    // Grows the plan and its card together.
    case "proposed_plan":
      return {
        target: "plan",
        id: String(after.planId),
        mirrorItemId: after.id,
        ...added,
        mirrorUpdatedAt: after.updatedAt,
      }
    default:
      return {
        target: "turn-item",
        id: after.id,
        ...added,
        updatedAt: after.updatedAt,
      }
  }
}
