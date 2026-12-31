import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { isWritten } from "@/lib/chat/drafts"
import { endTurn, settleSubagents } from "@/lib/chat/events"
import { loadGroups } from "@/lib/chat/groups"
import { findMissingBranches } from "@/lib/chat/organize"
import { streamDelay } from "@/lib/chat/save-delay"
import {
  closeLeftAgents,
  describeLive,
  findAgents,
  noteSaved,
  settleChats,
  takeOver,
  useChatStore,
} from "@/lib/chat/store"
import { isWatching as hasWatches } from "@/lib/chat/watches/state"
import { callDesktop } from "@/lib/desktop"
import { onLeaving } from "@/lib/host/host"
import { useProjectStore } from "@/lib/projects/store"
import type {
  ChatAttachment,
  ChatSummary,
  Conversation,
  Draft,
} from "@/models/chat"
import {
  chatDataSchema,
  draftSchema,
  historySchema,
  issueLinksSchema,
  pullRequestLinksSchema,
  reachedLimitSchema,
  savedChatSchema,
  sideOriginSchema,
  turnSchema,
} from "@/models/history"
import { delegationSchema } from "@/models/orchestration"
import { projectSchema } from "@/models/project"

const DRAFT_DELAY_MS = 300
const RETRY_DELAY_MS = 5000

/** Each chat as it was last saved, to only write what changed since. */
const written = new Map<string, Conversation>()
/** How long the turn being written was when it was last saved. */
const writtenSizes = new Map<string, number>()
const writtenDrafts = new Set<string>()
const opening = new Map<string, Promise<void>>()
let listing: Promise<void> | undefined

/** Lists what was saved, and saves every chat and draft from then on. */
export function startHistory(): Promise<void> {
  listing ??= start().catch((error: unknown) => {
    listing = undefined
    useChatStore.setState({ isListed: true, historyError: describe(error) })
    throw error
  })
  return listing
}

async function start(): Promise<void> {
  if (!isTauri()) {
    useChatStore.setState({ isListed: true })
    await closeLeftAgents()
    return
  }
  watch()
  try {
    await list()
  } finally {
    // Without the saved chats, new ones still work.
    await closeLeftAgents()
  }
}

async function list(): Promise<void> {
  const history = await callDesktop("load_history", {}, historySchema)
  const saved: Record<string, ChatSummary> = {}
  for (const chat of history.chats) saved[chat.id] = readSummary(chat)
  const drafts: Record<string, Draft> = {}
  for (const { chatId, data } of history.drafts) {
    const draft = draftSchema.safeParse(parseRow(data))
    // One that can't be read stays in the database, not in the way.
    if (!draft.success) continue
    drafts[chatId] = draft.data
    writtenDrafts.add(chatId)
  }
  // Before the list shows, so nothing in the sidebar moves.
  const projects = history.projects.flatMap(({ data }) => {
    const project = projectSchema.safeParse(parseRow(data))
    return project.success ? [project.data] : []
  })
  useProjectStore.setState((state) => {
    // What was saved while this loaded is newer.
    const added = new Set(state.projects.map(({ id }) => id))
    const others = projects.filter(({ id }) => !added.has(id))
    return { projects: [...others, ...state.projects], isLoaded: true }
  })
  loadGroups(history.groups)
  useChatStore.setState((state) => ({
    saved,
    // What was written while this loaded is newer.
    drafts: { ...drafts, ...state.drafts },
  }))
  await goOn(history.chats)
  useChatStore.setState({ isListed: true, historyError: undefined })
  void findMissingBranches(hasMoved)
  // Their watches go on where they left off.
  for (const chat of history.chats) {
    if (chat.isWatching && chat.archivedAt === null) void openChat(chat.id)
  }
}

/** Whether a chat moved to another project, which only its own data says. */
async function hasMoved(chatId: string): Promise<boolean> {
  try {
    await openChat(chatId)
  } catch {
    // Not known, so nothing is guessed about it.
    return true
  }
  return Boolean(useChatStore.getState().chats[chatId]?.projectMoves?.length)
}

/** Takes over the chats the page before this one was in the middle of. */
async function goOn(
  chats: z.infer<typeof historySchema>["chats"]
): Promise<void> {
  try {
    const agents = new Set(await findAgents())
    const busy = chats.filter(
      ({ id, status }) => agents.has(id) || status === "running"
    )
    await Promise.all(
      busy.map(({ id }) =>
        read(id).catch((error: unknown) =>
          console.warn("Couldn’t go on with a chat:", error)
        )
      )
    )
  } catch (error) {
    // They come back as when rcode was closed in the middle of them.
    console.warn("Couldn’t list the agents that are running:", error)
  }
}

function readSummary(
  chat: z.infer<typeof historySchema>["chats"][number]
): ChatSummary {
  const { id, title, folder, updatedAt, isPinned, archivedAt } = chat
  return {
    id,
    title,
    // One still running when rcode closed was cut off, unless it's taken over.
    status:
      chat.status === "running" ? "interrupted" : (chat.status ?? undefined),
    isUnread: chat.isUnread,
    branch: chat.branch ?? undefined,
    pullRequests: pullRequestLinksSchema
      .optional()
      .catch(undefined)
      .parse(chat.pullRequests ? parseRow(chat.pullRequests) : undefined),
    issues: issueLinksSchema
      .optional()
      .catch(undefined)
      .parse(chat.issues ? parseRow(chat.issues) : undefined),
    isWatching: chat.isWatching,
    folder: folder ?? undefined,
    updatedAt: new Date(updatedAt),
    isPinned,
    archivedAt: toDate(archivedAt),
    worktree: chat.worktree ?? undefined,
    settledAt: toDate(chat.settledAt),
    unsettledAt: toDate(chat.unsettledAt),
    askedAt: toDate(chat.askedAt),
    snoozedUntil: toDate(chat.snoozedUntil),
    delegation: delegationSchema
      .optional()
      .catch(undefined)
      .parse(chat.delegation ? parseRow(chat.delegation) : undefined),
    sideOf: sideOriginSchema
      .optional()
      .catch(undefined)
      .parse(chat.sideOf ? parseRow(chat.sideOf) : undefined),
    limit: reachedLimitSchema
      .optional()
      .catch(undefined)
      .parse(chat.limit ? parseRow(chat.limit) : undefined),
    groupId: chat.groupId ?? undefined,
  }
}

function toDate(time: number | null): Date | undefined {
  return time === null ? undefined : new Date(time)
}

function writeSummary(chat: ChatSummary): Record<string, unknown> {
  const { id, title, folder, updatedAt, isPinned, archivedAt } = chat
  return {
    id,
    title,
    folder: folder ?? null,
    updatedAt: updatedAt.getTime(),
    isPinned: isPinned ?? false,
    archivedAt: archivedAt?.getTime() ?? null,
    status: chat.status ?? null,
    isUnread: chat.isUnread ?? false,
    branch: chat.branch ?? null,
    pullRequests: chat.pullRequests?.length
      ? JSON.stringify(chat.pullRequests)
      : null,
    issues: chat.issues?.length ? JSON.stringify(chat.issues) : null,
    isWatching: chat.isWatching ?? false,
    worktree: chat.worktree ?? null,
    settledAt: chat.settledAt?.getTime() ?? null,
    unsettledAt: chat.unsettledAt?.getTime() ?? null,
    askedAt: chat.askedAt?.getTime() ?? null,
    snoozedUntil: chat.snoozedUntil?.getTime() ?? null,
    delegation: chat.delegation ? JSON.stringify(chat.delegation) : null,
    sideOf: chat.sideOf ? JSON.stringify(chat.sideOf) : null,
    limit: chat.limit ? JSON.stringify(chat.limit) : null,
    groupId: chat.groupId ?? null,
  }
}

/**
 * Reads the messages of a saved chat, unless they are there already. One that
 * doesn't exist is left for the page to report.
 */
export function openChat(chatId: string): Promise<void> | undefined {
  if (useChatStore.getState().chats[chatId]) return undefined
  const known = opening.get(chatId)
  if (known) return known
  const reading = startHistory()
    .then(() => read(chatId))
    .finally(() => opening.delete(chatId))
  opening.set(chatId, reading)
  return reading
}

const reading = new Map<string, Promise<void>>()

/** Reads a chat once, however many ask for it at the same time. */
function read(chatId: string): Promise<void> {
  const known = reading.get(chatId)
  if (known) return known
  const started = readSaved(chatId).finally(() => reading.delete(chatId))
  reading.set(chatId, started)
  return started
}

async function readSaved(chatId: string): Promise<void> {
  const { chats, saved: known } = useChatStore.getState()
  if (!known[chatId] || chats[chatId]) return
  // A side chat's agent is told the chat it's about.
  const parentId = known[chatId].sideOf?.chatId
  if (parentId) await read(parentId).catch(() => undefined)
  const saved = await callDesktop("load_chat", { chatId }, savedChatSchema)
  // It can be renamed, archived or deleted in the meantime.
  const summary = useChatStore.getState().saved[chatId]
  if (!saved || !summary) return
  const {
    live,
    secrets = [],
    ...data
  } = chatDataSchema.parse(parse(saved.data))
  const chat: Conversation = {
    ...data,
    ...summary,
    // Leaving one out would move the others, and saving would lose it.
    turns: saved.turns.map((turn) => turnSchema.parse(parse(turn))),
    requests: secrets,
  }
  written.set(chatId, chat)
  if (live && (await takeOver(chat, live))) return
  useChatStore.setState(({ chats }) => ({
    chats: { ...chats, [chatId]: closeOpenTurn(chat) },
  }))
}

/**
 * Ends a reply that rcode was closed in the middle of, where it got to, and
 * the subagents still working.
 */
function closeOpenTurn(chat: Conversation): Conversation {
  // Its agent is on another computer, and went on.
  if (chat.away) return chat
  const turn = chat.turns.at(-1)
  // Subagents that went on after their reply ended with the app too.
  if (turn?.status !== "running") return settleSubagents(chat, Date.now())
  const lastSeen = Math.max(
    turn.startedAt,
    ...turn.parts.map(({ startedAt, endedAt }) => endedAt ?? startedAt)
  )
  const { updatedAt } = chat
  return { ...endTurn(chat, "interrupted", undefined, lastSeen), updatedAt }
}

/** What each saver couldn't save yet. */
const failures: Set<string>[] = []

const chatSaver = createSaver(async (chatId) => {
  const { chats, saved } = useChatStore.getState()
  const chat = chats[chatId]
  const summary = saved[chatId]
  if (!chat) {
    if (summary) {
      const change = { chat: writeSummary(summary) }
      await callDesktop("update_chat", change, z.null())
    } else {
      await callDesktop("delete_chat", { chatId }, z.null())
      written.delete(chatId)
      writtenSizes.delete(chatId)
    }
    return
  }
  const before = written.get(chatId)
  if (chat === before) return
  const { queue, context, thread, watches } = chat
  const { newWorktree, branchedFrom, importedFrom } = chat
  const { comparison, taskDeletedAt } = chat
  const { away, askedFrom, movedTo, movedFrom, projectMoves } = chat
  const secrets = chat.requests.filter(({ type }) => type === "secret")
  // Read along with the chat, since both change while this is saved.
  const live = describeLive(chatId)
  await callDesktop(
    "save_chat",
    {
      chat: {
        ...writeSummary(chat),
        status: chat.turns.at(-1)?.status ?? null,
        // Its chat is opened at launch, so a card that waits shows by then.
        isWatching: hasWatches(chat) || secrets.length > 0,
        data: stringify({
          queue,
          context,
          thread,
          watches,
          newWorktree,
          branchedFrom,
          importedFrom,
          comparison,
          away,
          askedFrom,
          movedTo,
          movedFrom,
          projectMoves,
          live,
          secrets: secrets.length ? secrets : undefined,
          taskDeletedAt,
        }),
        turns: chat.turns.flatMap((turn, position) => {
          if (turn === before?.turns[position]) return []
          const data = stringify(turn)
          if (position === chat.turns.length - 1) {
            writtenSizes.set(chatId, data.length)
          }
          return [{ position, data }]
        }),
        turnCount: chat.turns.length,
      },
    },
    z.null()
  )
  written.set(chatId, chat)
  noteSaved(chatId, live)
})

const draftSaver = createSaver(async (chatId) => {
  const written = useChatStore.getState().drafts[chatId]
  // A file that isn't copied yet would come back empty. Its copy saves again.
  const draft = written && {
    ...written,
    attachments: written.attachments.filter(({ saved }) => saved),
  }
  if (isWritten(draft)) {
    const data = stringify(draft)
    await callDesktop("save_draft", { draft: { chatId, data } }, z.null())
    writtenDrafts.add(chatId)
  } else if (writtenDrafts.has(chatId)) {
    await callDesktop("delete_draft", { chatId }, z.null())
    writtenDrafts.delete(chatId)
  }
})

let isWatching = false

function watch(): void {
  if (isWatching) return
  isWatching = true
  useChatStore.subscribe((state, before) => {
    if (state.chats !== before.chats) {
      for (const [id, chat] of Object.entries(state.chats)) {
        const last = before.chats[id]
        if (chat === last || chat === written.get(id)) continue
        const isStreaming =
          chat.turns.at(-1)?.status === "running" &&
          last?.turns.at(-1)?.id === chat.turns.at(-1)?.id
        // What the person is asked is saved at once, since they can be away.
        const asks = chat.requests !== last?.requests
        chatSaver.schedule(
          id,
          isStreaming && !asks ? streamDelay(writtenSizes.get(id) ?? 0) : 0
        )
      }
    }
    if (state.saved !== before.saved) {
      for (const [id, chat] of Object.entries(before.saved)) {
        if (chat !== state.saved[id]) chatSaver.schedule(id, 0)
      }
    }
    if (state.chats !== before.chats) {
      for (const id of Object.keys(before.chats)) {
        if (!state.chats[id]) chatSaver.schedule(id, 0)
      }
    }
    if (state.drafts !== before.drafts) {
      for (const id of Object.keys(before.drafts)) {
        if (state.drafts[id]) continue
        draftSaver.schedule(id, 0)
        // Its files go too, unless it was the draft of a chat that stays.
        chatSaver.schedule(id, 0)
      }
      for (const [id, draft] of Object.entries(state.drafts)) {
        if (draft === before.drafts[id]) continue
        // Sending empties it, and it shouldn't come back after a crash.
        draftSaver.schedule(id, isWritten(draft) ? DRAFT_DELAY_MS : 0)
      }
    }
  })
  onLeaving(async () => {
    await settleChats()
    await flushHistory()
  })
  window.addEventListener("pagehide", () => {
    void flushHistory().catch(() => undefined)
  })
}

/** Waits for pending writes before the app relaunches. */
export async function flushHistory(): Promise<void> {
  do {
    await Promise.all([chatSaver.flush(), draftSaver.flush()])
  } while (chatSaver.hasPending() || draftSaver.hasPending())
}

/**
 * Runs `save` for a chat after a delay. Changes until then go along with it,
 * and only one runs at a time, so an older one can't finish last.
 */
function createSaver(save: (chatId: string) => Promise<void>) {
  const due = new Map<string, { at: number; timer: number }>()
  const running = new Map<string, Promise<void>>()
  const waiting = new Set<string>()
  const failing = new Set<string>()
  failures.push(failing)

  function schedule(chatId: string, delay: number): void {
    const at = Date.now() + delay
    const planned = due.get(chatId)
    if (planned && planned.at <= at) return
    window.clearTimeout(planned?.timer)
    const timer = window.setTimeout(() => void run(chatId), delay)
    due.set(chatId, { at, timer })
  }

  function run(chatId: string): void {
    window.clearTimeout(due.get(chatId)?.timer)
    due.delete(chatId)
    if (running.has(chatId)) {
      waiting.add(chatId)
      return
    }
    running.set(
      chatId,
      save(chatId)
        .then(() => {
          failing.delete(chatId)
          if (
            useChatStore.getState().historyError &&
            failures.every(({ size }) => size === 0)
          ) {
            useChatStore.setState({ historyError: undefined })
          }
        })
        .catch((error: unknown) => {
          failing.add(chatId)
          useChatStore.setState({ historyError: describe(error) })
          schedule(chatId, RETRY_DELAY_MS)
        })
        .finally(() => {
          running.delete(chatId)
          if (waiting.delete(chatId)) schedule(chatId, 0)
        })
    )
  }

  return {
    schedule,
    hasPending: () => due.size > 0 || running.size > 0,
    flush: async () => {
      while (due.size || running.size) {
        for (const chatId of [...due.keys()]) run(chatId)
        await Promise.all(running.values())
        if (failing.size) {
          throw new Error(
            useChatStore.getState().historyError ??
              "Couldn’t save chat history."
          )
        }
      }
    },
  }
}

/** Writes JSON without the parts of a file that only this page can use. */
function stringify(value: unknown): string {
  return JSON.stringify(value, (key, item: unknown) =>
    key === "attachments" && Array.isArray(item)
      ? item.map(
          ({
            id,
            chatId,
            name,
            size,
            type,
            kind,
            saved,
            capture,
          }: ChatAttachment) => ({
            id,
            chatId,
            name,
            size,
            type,
            kind,
            saved,
            capture,
          })
        )
      : item
  )
}

function parse(json: string): unknown {
  return JSON.parse(json)
}

/** Reads a row of a list, where a broken one mustn't hide the others. */
function parseRow(json: string): unknown {
  try {
    return parse(json)
  } catch {
    return undefined
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
