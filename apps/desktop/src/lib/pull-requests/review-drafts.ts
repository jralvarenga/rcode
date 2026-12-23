import type { Verdict } from "@/models/pull-request"

/** A review being written. */
export interface ReviewDraft {
  body: string
  verdict: Verdict
}

// Kept while the app runs, so closing the form or leaving doesn't lose it.
const drafts = new Map<string, ReviewDraft>()

export function readReview(url: string): ReviewDraft {
  return drafts.get(url) ?? { body: "", verdict: "comment" }
}

export function keepReview(url: string, draft: ReviewDraft): void {
  drafts.set(url, draft)
}

export function dropReview(url: string): void {
  drafts.delete(url)
}
