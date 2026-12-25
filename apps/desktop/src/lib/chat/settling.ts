import type { PullRequest } from "@/lib/chat/pull-requests"
import type { ChatSummary, ListedChat } from "@/models/chat"

const DAY_MS = 24 * 60 * 60 * 1000

export type SettleSettings = {
  /** The quiet days after which a chat settles, or `null` for never. */
  afterDays: number | null
  /** Whether it settles once its pull requests are merged or closed. */
  onMerge: boolean
}

/**
 * Whether a chat may settle on its own. One that is pinned, at work, waits
 * for something, holds a draft or was brought back by hand stays.
 */
export function canSettle(
  chat: ChatSummary & Pick<ListedChat, "activity">,
  hasDraft: boolean
): boolean {
  return !(
    chat.settledAt ||
    chat.archivedAt ||
    chat.unsettledAt ||
    chat.isPinned ||
    chat.activity ||
    chat.isWatching ||
    hasDraft
  )
}

/** Whether nobody wrote and nothing was done in a chat for long enough. */
export function isQuiet(
  { updatedAt }: Pick<ChatSummary, "updatedAt">,
  { afterDays }: SettleSettings,
  now: number
): boolean {
  return afterDays !== null && now - updatedAt.getTime() >= afterDays * DAY_MS
}

/**
 * Whether the pull requests of a chat are all over, and the last one ended
 * after the person last wrote. A reply nobody has seen keeps it.
 */
export function isMerged(
  chat: Pick<ChatSummary, "askedAt" | "updatedAt" | "isUnread">,
  pullRequests: readonly Pick<PullRequest, "state" | "closedAt">[],
  { onMerge }: SettleSettings
): boolean {
  if (!onMerge || chat.isUnread || !pullRequests.length) return false
  const ends = pullRequests.map(({ state, closedAt }) =>
    state === "merged" || state === "closed"
      ? Date.parse(closedAt ?? "")
      : Number.NaN
  )
  if (ends.some(Number.isNaN)) return false
  return Math.max(...ends) >= (chat.askedAt ?? chat.updatedAt).getTime()
}
