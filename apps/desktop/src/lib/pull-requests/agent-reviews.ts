import { create } from "zustand"
import { persist } from "zustand/middleware"

const KEPT = 100

interface AgentReviews {
  /** The chat of each pull request's last AI review, the latest first. */
  reviews: { url: string; chatId: string }[]
}

/** Kept on this computer, so a review is still found after a restart. */
export const useAgentReviews = create<AgentReviews>()(
  persist((): AgentReviews => ({ reviews: [] }), { name: "rcode-ai-reviews" })
)

export function keepAgentReview(url: string, chatId: string): void {
  useAgentReviews.setState(({ reviews }) => ({
    reviews: [
      { url, chatId },
      ...reviews.filter((review) => review.url !== url),
    ].slice(0, KEPT),
  }))
}
