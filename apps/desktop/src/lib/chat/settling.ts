import { shownLinks } from "@/lib/chat/pull-request-links"
import type { PullRequest } from "@/lib/chat/pull-requests"
import type { ChatSummary, ListedChat } from "@/models/chat"

const DAY_MS = 24 * 60 * 60 * 1000

export type SettleSettings = {
  /** The quiet days after which a chat settles, or `null` for never. */
  afterDays: number | null
  /** Whether it settles once its pull requests are merged. */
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
    // It goes with the chat that handed it out, or that it's about.
    chat.delegation ||
    chat.sideOf ||
    chat.settledAt ||
    chat.archivedAt ||
    chat.unsettledAt ||
    chat.isPinned ||
    // It's coming back.
    chat.snoozedUntil ||
    chat.activity ||
    chat.isWatching ||
    // Its work was cut short, and goes on after the limit resets.
    (chat.limit && !chat.limit.isOver) ||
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
 * Whether every pull request of a chat is merged. One closed without merging
 * was given up, so it doesn't hold the rest back, but it isn't enough alone.
 * A message sent after the last one ended is about something new.
 */
export function isMerged(
  chat: Pick<ChatSummary, "askedAt" | "updatedAt">,
  pullRequests: readonly Pick<PullRequest, "state" | "closedAt">[],
  { onMerge }: SettleSettings
): boolean {
  if (!onMerge || !pullRequests.some(({ state }) => state === "merged")) {
    return false
  }
  const ends = pullRequests.map(({ state, closedAt }) =>
    state === "merged" || state === "closed"
      ? Date.parse(closedAt ?? "")
      : Number.NaN
  )
  if (ends.some(Number.isNaN)) return false
  return Math.max(...ends) >= (chat.askedAt ?? chat.updatedAt).getTime()
}

const MINUTE_MS = 60_000

/** Where the pull requests of a chat come from. */
type PullRequestSource = Pick<ChatSummary, "folder" | "branch" | "pullRequests">

/**
 * How long what GitHub said about a pull request holds. An open one is asked
 * about at every look. A merged one stays merged, but a branch can get another.
 * `atMost` shortens it for what can still change.
 */
export function readAgainAfter(
  known: Pick<PullRequest, "state"> | null | undefined,
  isLink: boolean,
  atMost = Infinity
): number {
  if (known?.state === "merged" && isLink) return Infinity
  const isOpen = known?.state === "open" || known?.state === "draft"
  // Less than the minute between looks, or every other one would skip it.
  return Math.min(isOpen ? MINUTE_MS / 2 : 5 * MINUTE_MS, atMost)
}

/** Whether two looks at a chat are about the same pull requests. */
export function hasSamePullRequests(
  one: PullRequestSource,
  other: PullRequestSource
): boolean {
  const links = shownLinks(one)
  const others = shownLinks(other)
  return (
    one.folder === other.folder &&
    one.branch === other.branch &&
    links.length === others.length &&
    links.every((url) => others.includes(url))
  )
}
