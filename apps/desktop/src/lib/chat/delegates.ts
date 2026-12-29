import { toolSubject, toolVerb } from "@/lib/chat/activity"
import { listEdits } from "@/lib/chat/changes"
import { isWatching } from "@/lib/chat/watches/state"
import { isWriting } from "@/lib/chat/written"
import { sideChatsOf } from "@/lib/side-chats/context"
import { workFolder } from "@/lib/worktrees/workspace"
import type {
  AgentId,
  ChatSummary,
  ChatTurn,
  Conversation,
} from "@/models/chat"
import type { Delegation, TaskStatus } from "@/models/orchestration"

/** Longest answer an agent is given at once. It can read the rest itself. */
export const MAX_ANSWER = 20_000

/** A chat that works on a task another chat's agent handed out. */
export type Delegate<T extends ChatSummary = ChatSummary> = T & {
  delegation: Delegation
}

export function isDelegate<T extends ChatSummary>(
  chat: T
): chat is Delegate<T> {
  return chat.delegation !== undefined
}

type Chats = {
  chats: Record<string, Conversation>
  saved: Record<string, ChatSummary>
}

/** The chats a chat's agent handed tasks to, opened or not, in order. */
export function delegatesOf(
  { chats, saved }: Chats,
  parentId: string
): Delegate[] {
  return Object.values<ChatSummary>({ ...saved, ...chats })
    .filter(isDelegate)
    .filter(({ delegation }) => delegation.parentId === parentId)
    .sort((a, b) => a.delegation.startedAt - b.delegation.startedAt)
}

/** Some chats with their side chats, and the tasks all of them handed out. */
export function withDelegates(state: Chats, ids: readonly string[]): string[] {
  return ids.flatMap((id) => [
    id,
    ...withDelegates(
      state,
      [...sideChatsOf(state, id), ...delegatesOf(state, id)].map(({ id }) => id)
    ),
  ])
}

/** How the work in a chat stands, as the agent that asked for it reads it. */
export function taskStatus(chat: ChatSummary | Conversation): TaskStatus {
  const { delegation } = chat
  // One that wasn't opened since a restart has nobody working in it.
  if (!("turns" in chat)) {
    return delegation?.isCanceled ? "cancelled" : (chat.status ?? "interrupted")
  }
  const last = chat.turns.at(-1)
  if (!last) return "starting"
  if (
    chat.requests.length ||
    chat.watches?.some(({ status }) => status === "approval")
  ) {
    return "waiting"
  }
  if (last.status === "running") return chat.preparing ? "starting" : "running"
  if (delegation?.isCanceled) return "cancelled"
  const goesOn =
    (last.status !== "failed" && chat.queue.length > 0) ||
    isWatching(chat) ||
    isAskingToWatch(chat, last)
  return goesOn ? "running" : last.status
}

/** Whether a reply asked for a watch that hasn't started yet. */
function isAskingToWatch(chat: Conversation, turn: ChatTurn): boolean {
  return (
    !chat.away &&
    turn.status === "completed" &&
    turn.parts.some(
      (part) => part.type === "text" && part.text.includes("```rcode-watch")
    ) &&
    !chat.watches?.some(({ turnId }) => turnId === turn.id)
  )
}

export function isOver(status: TaskStatus): boolean {
  return !["starting", "running", "waiting"].includes(status)
}

/** What an agent said last: every text after the last thing it did. */
export function finalAnswer(turn: ChatTurn | undefined): string {
  const texts: string[] = []
  for (const part of turn?.parts.toReversed() ?? []) {
    if (isWriting(part)) texts.unshift(part.text.trim())
    // Notices and thoughts can come between, but not work.
    else if (part.type === "tool" && texts.some(Boolean)) break
  }
  return texts.filter(Boolean).join("\n\n")
}

/** Cuts a long text, saying so where it ends. */
export function clip(text: string, length = MAX_ANSWER): string {
  return text.length > length
    ? `${text.slice(0, length)}\n[Cut here. read_chat has the rest.]`
    : text
}

/** The files the work changed, once each. */
export function changedFiles({ turns }: Conversation): string[] {
  return [
    ...new Set(
      turns
        .filter(({ isUndone }) => !isUndone)
        .flatMap((turn) => listEdits(turn).map(({ path }) => path))
    ),
  ]
}

/** A task as the chat that handed it out shows it. */
export type TaskRow = {
  id: string
  title: string
  agent: AgentId
  /** The reply that handed it out. */
  turnId?: string
  status: TaskStatus
  /** Whether what it waits for is a secret only the person has. */
  wantsSecret?: boolean
  line?: string
  startedAt: number
  endedAt?: number
}

export function toTaskRow(chat: Delegate<ChatSummary | Conversation>): TaskRow {
  const { id, title, delegation, updatedAt } = chat
  const status = taskStatus(chat)
  const last = "turns" in chat ? chat.turns.at(-1) : undefined
  return {
    id,
    title,
    agent: delegation.agent,
    turnId: delegation.turnId,
    status,
    wantsSecret: "turns" in chat && wantsSecret(chat),
    line: "turns" in chat ? delegateLine(chat) : undefined,
    startedAt: last?.startedAt ?? delegation.startedAt,
    endedAt: isOver(status)
      ? (last?.endedAt ?? updatedAt.getTime())
      : undefined,
  }
}

/** Whether a chat's agent waits for a secret card to be answered. */
export function wantsSecret(chat: Conversation): boolean {
  return chat.requests.some(({ type }) => type === "secret")
}

/** One line on what a delegate does now, or what it found. */
function delegateLine(chat: Conversation): string {
  const status = taskStatus(chat)
  const last = chat.turns.at(-1)
  if (status === "starting") return chat.preparing ?? "Starting"
  if (status === "waiting") {
    return wantsSecret(chat) ? "Needs a secret" : "Needs your answer"
  }
  if (status === "failed") return last?.error?.split("\n")[0] ?? "Failed"
  if (status === "cancelled") return "Called off"
  if (status === "interrupted") return "Stopped"
  const lastPart = last?.parts.at(-1)
  if (status === "running" && lastPart?.type === "tool") {
    const { tool } = lastPart
    return `${toolVerb(tool)} ${toolSubject(tool, workFolder(chat))}`
  }
  return (
    finalAnswer(last)
      .split("\n")
      .map((line) => line.replace(/^\s*[-+]\s|[*_`#>]/g, "").trim())
      .find(Boolean) ?? (status === "running" ? "Thinking" : "")
  )
}
