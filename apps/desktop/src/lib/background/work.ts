import { describeLimit } from "@/lib/chat/limits"
import { runningSubagents } from "@/lib/chat/subagents"
import { findProject } from "@/lib/projects/projects"
import type { Conversation } from "@/models/chat"
import type { Project } from "@/models/project"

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
  switch (outcomeOf(chat, now)) {
    case "finished":
      return "The agent finished."
    case "limit":
      return chat.limit && `The agent stopped: ${describeLimit(chat.limit)}.`
    case "failed":
      return "The agent stopped because of an error."
    default:
      return undefined
  }
}

/** How a chat's last reply ended, when that is worth telling. */
function outcomeOf(
  chat: Conversation,
  chats: Chats
): "finished" | "limit" | "failed" | undefined {
  // The agent that handed it out is told, and goes on.
  if (chat.delegation) return undefined
  const status = chat.turns.at(-1)?.status
  if (status === "completed") {
    // Its tasks wake it when they end.
    return hasTasks(chat, chats) ? undefined : "finished"
  }
  if (chat.limit) return "limit"
  if (status === "failed") return "failed"
  // Someone stopped it, and knows.
  return undefined
}

/** The tasks this chat handed out. */
function tasksOf({ id }: Conversation, chats: Chats): Conversation[] {
  return Object.values(chats).filter((chat) => chat.delegation?.parentId === id)
}

/** Whether agents still work on tasks this chat handed out. */
function hasTasks(chat: Conversation, chats: Chats): boolean {
  return tasksOf(chat, chats).some(
    (task) => activityOf(task) || isWorkingAway(task)
  )
}

/** What a chat's agent is doing, as T3 Code's apps show it on a phone. */
export type PhonePhase =
  | "running"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "completed"
  | "failed"

export type PhoneState = {
  phase: PhonePhase
  /** Which wait it is, so the same one alerts once. */
  waitId?: string
  /** When its last reply ended, for a result. */
  endedAt?: number
}

/**
 * What the phone shows of a chat, by the same rules as the notifications: a
 * task only says when it needs an answer, through the chat that handed it out,
 * and a chat has finished once its tasks have. A chat that was archived or
 * settled shows nothing.
 */
export function phoneStateOf(
  chat: Conversation,
  chats: Chats
): PhoneState | undefined {
  if (chat.delegation || chat.archivedAt) return undefined
  const requests = [chat, ...tasksOf(chat, chats)].flatMap(
    ({ requests }) => requests
  )
  if (requests.length > 0) {
    const asks = requests.some(
      ({ type }) => type === "question" || type === "secret"
    )
    return {
      phase: asks ? "waiting_for_input" : "waiting_for_approval",
      waitId: [...new Set(requests.map(({ id }) => id))].join(" "),
    }
  }
  const last = chat.turns.at(-1)
  if (
    activityOf(chat) === "working" ||
    (last?.status === "completed" && hasTasks(chat, chats))
  ) {
    return { phase: "running" }
  }
  if (chat.settledAt) return undefined
  const outcome = outcomeOf(chat, chats)
  if (!outcome) return undefined
  return {
    phase: outcome === "finished" ? "completed" : "failed",
    endedAt: last?.endedAt,
  }
}

/**
 * One chat, as `ChatActivity` in Rust reads it: only its title, its project's
 * name and the model, never a message, code, path, command or what a
 * permission asks.
 */
export type PhoneActivity = PhoneState & {
  chatId: string
  title: string
  project: string
  model: string
}

/** What each chat's agent is doing, for the phones of the T3 Code account. */
export function listPhoneActivity(
  chats: Record<string, Conversation>,
  projects: readonly Project[]
): PhoneActivity[] {
  return Object.values(chats).flatMap((chat) => {
    const state = phoneStateOf(chat, chats)
    if (!state) return []
    const model = chat.turns.findLast(({ prompt }) => prompt)?.prompt?.model
    return [
      {
        chatId: chat.id,
        title: chat.title,
        // A folder's name isn't sent, since it's part of a path.
        project: findProject(projects, chat.folder)?.name ?? "",
        model: model?.name ?? "",
        ...state,
      },
    ]
  })
}
