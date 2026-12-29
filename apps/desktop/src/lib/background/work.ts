import { describeLimit } from "@/lib/chat/limits"
import { runningSubagents } from "@/lib/chat/subagents"
import type { Conversation } from "@/models/chat"

type Chats = Record<string, Conversation>

/** What would be lost if rcode quit now, by chat. */
export type AgentWork = { working: number; waiting: number }

/** Something to tell a person who closed the window. */
export type Notice = { chatId: string; title: string; body: string }
export type PendingNotice = Notice & { requestId: string }

type Activity = "working" | "waiting" | undefined

/** Replies grow many times a second, so each version is only read once. */
const known = new WeakMap<Conversation, { activity: Activity }>()

/**
 * What a chat's agent is doing. A watch doesn't count: it's saved, and goes on
 * when rcode opens again.
 */
function activityOf(chat: Conversation): Activity {
  const read = known.get(chat)
  if (read) return read.activity
  // It goes on without this computer, and can still need an answer.
  const isHere = !chat.away
  const isBusy =
    isHere &&
    (chat.turns.at(-1)?.status === "running" ||
      runningSubagents(chat).length > 0)
  // A secret card outlasts its reply and is saved, so once the reply ended
  // it's no agent at work: quitting keeps it for the next launch.
  const isReplying = chat.turns.at(-1)?.status === "running"
  const isAsking = chat.requests.some(
    ({ type }) => type !== "secret" || isReplying
  )
  const activity = isAsking ? "waiting" : isBusy ? "working" : undefined
  known.set(chat, { activity })
  return activity
}

/** The chats whose agent is at work, or waits for an answer. */
export function listBusy(chats: Chats): Conversation[] {
  return Object.values(chats).filter(activityOf)
}

/** Whether an agent on another computer is at work for a chat here. */
export function isWorkingAway(chat: Conversation): boolean {
  return Boolean(chat.away) && chat.turns.at(-1)?.status === "running"
}

export function countWork(chats: Chats): AgentWork {
  const busy = listBusy(chats)
  const waiting = busy.filter((chat) => activityOf(chat) === "waiting").length
  return { working: busy.length - waiting, waiting }
}

/** Conversations that still need an answer when the window is closed. */
export function pendingNotices(chats: Chats): PendingNotice[] {
  const notices: PendingNotice[] = []
  for (const { id, title, requests } of Object.values(chats)) {
    if (requests.length === 0) continue
    const seen = new Set<string>()
    for (const request of requests) {
      if (seen.has(request.id)) continue
      seen.add(request.id)
      notices.push({
        chatId: id,
        requestId: request.id,
        title,
        body:
          request.type === "question"
            ? "The agent has a question for you."
            : request.type === "secret"
              ? "The agent asks for something private, such as a key."
              : "The agent needs your approval to go on.",
      })
    }
  }
  return notices
}

/** Work that ended between two looks. */
export function findNotices(before: Chats, now: Chats): Notice[] {
  if (before === now) return []
  return Object.values(now).flatMap((chat) => {
    const was = before[chat.id]
    if (chat === was) return []
    const body = findEnd(was, chat, now)
    return body ? [{ chatId: chat.id, title: chat.title, body }] : []
  })
}

function findEnd(
  was: Conversation | undefined,
  chat: Conversation,
  now: Chats
): string | undefined {
  if (!was || !activityOf(was) || activityOf(chat)) return undefined
  // The agent that handed it out is told, and goes on.
  if (chat.delegation) return undefined
  const status = chat.turns.at(-1)?.status
  if (status === "completed") {
    // Its tasks wake it when they end.
    return hasTasks(chat, now) ? undefined : "The agent finished."
  }
  if (chat.limit) return `The agent stopped: ${describeLimit(chat.limit)}.`
  if (status === "failed") return "The agent stopped because of an error."
  // Someone stopped it, and knows.
  return undefined
}

/** Whether agents still work on tasks this chat handed out. */
function hasTasks({ id }: Conversation, chats: Chats): boolean {
  return Object.values(chats).some(
    (chat) =>
      chat.delegation?.parentId === id &&
      (activityOf(chat) || isWorkingAway(chat))
  )
}
