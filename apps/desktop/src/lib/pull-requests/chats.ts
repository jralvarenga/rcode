import {
  isOnBranch,
  isSamePullRequest,
  shownLinks,
} from "@/lib/chat/pull-request-links"
import type { ListedChat } from "@/models/chat"
import type { PullRequestDetail } from "@/models/pull-request"

type Address = Pick<PullRequestDetail, "url" | "headRef" | "repository">

/**
 * The one of a pull request's chats that everything asked about it goes to:
 * one linked to it before one that is only on its branch. A chat that reviews
 * it is the last choice, so the work stays out of the review.
 */
export function pickChat(
  chats: readonly ListedChat[],
  pr: Address,
  reviewIds: readonly string[]
): ListedChat | undefined {
  const rank = (chat: ListedChat) =>
    (reviewIds.includes(chat.id) ? 4 : 0) +
    (shownLinks(chat).some((url) => isSamePullRequest(url, pr.url)) ? 0 : 2) +
    (isOnBranch(chat, pr) ? 0 : 1)
  return chats.toSorted(
    (a, b) => rank(a) - rank(b) || b.updatedAt.getTime() - a.updatedAt.getTime()
  )[0]
}

/**
 * Adds a prompt to what is written in a chat, which is never lost. One of
 * `ours` that nobody changed gives its place to the next.
 */
export function addPrompt(
  written: string,
  prompt: string,
  ours: readonly string[]
): string {
  const text = written.trim()
  if (!text || ours.some((other) => other.trim() === text)) return prompt
  if (text.includes(prompt.trim())) return written
  return `${text}\n\n${prompt}`
}
