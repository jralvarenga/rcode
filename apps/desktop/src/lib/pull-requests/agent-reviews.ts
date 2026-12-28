import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { sharedStorage } from "@/lib/host/shared-storage"
import { hostOf, pullRequestTerm } from "@/lib/pull-requests/hosts"
import type { Conversation, Prompt } from "@/models/chat"

const KEPT = 100

interface Review {
  url: string
  chatId: string
  /** Whether it was asked in the chat for everything else about it. */
  isShared?: boolean
}

interface AgentReviews {
  /** The last AI review of each pull request of either kind, latest first. */
  reviews: Review[]
}

/** Kept on this computer, so a review is still found after a restart. */
export const useAgentReviews = create<AgentReviews>()(
  persist((): AgentReviews => ({ reviews: [] }), {
    name: "rcode-ai-reviews",
    storage: createJSONStorage(() => sharedStorage),
  })
)

export function keepAgentReview(
  url: string,
  chatId: string,
  isShared = false
): void {
  useAgentReviews.setState(({ reviews }) => ({
    reviews: [
      { url, chatId, isShared },
      ...reviews.filter(
        (review) => review.url !== url || Boolean(review.isShared) !== isShared
      ),
    ].slice(0, KEPT),
  }))
}

/** How every request for a review starts, which is how it's found again. */
export function reviewRequest(url: string): string {
  return `Review this ${pullRequestTerm(hostOf(url))}: ${url}\n`
}

/**
 * Whether a chat is only there to review a pull request. Only the last one of
 * each is kept, so older ones are known by the message they began with.
 */
export function isReviewChat(
  { id, turns }: Pick<Conversation, "id" | "turns">,
  url: string
): boolean {
  const kept = useAgentReviews
    .getState()
    .reviews.find(({ chatId }) => chatId === id)
  if (kept) return !kept.isShared
  return turns[0]?.prompt?.text.startsWith(reviewRequest(url)) ?? false
}

export interface FoundReview {
  chatId: string
  startedAt: number
  activity?: "running" | "waiting"
  status?: "completed" | "failed" | "interrupted"
}

/**
 * The latest review of a pull request asked in these chats, and how it's
 * going, however it was asked. A chat that began with it is all about it;
 * in any other only that reply counts, not what was asked before or after.
 */
export function findReview(
  chats: readonly Conversation[],
  url: string
): FoundReview | undefined {
  const request = reviewRequest(url)
  const asks = (prompt: Prompt | undefined) =>
    prompt?.text.startsWith(request) ?? false
  return chats
    .flatMap(({ id: chatId, turns, queue, requests }): FoundReview[] => {
      if (queue.some(asks)) {
        return [
          { chatId, startedAt: Number.MAX_SAFE_INTEGER, activity: "running" },
        ]
      }
      const asked = turns.findLast(({ prompt }) => asks(prompt))
      if (!asked) return []
      const { status } = (asked === turns[0] && turns.at(-1)) || asked
      const { startedAt } = asked
      if (status !== "running") return [{ chatId, startedAt, status }]
      const activity = requests.length ? "waiting" : "running"
      return [{ chatId, startedAt, activity }]
    })
    .sort((a, b) => b.startedAt - a.startedAt)[0]
}
