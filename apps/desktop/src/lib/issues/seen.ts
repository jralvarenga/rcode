import { create } from "zustand"
import { persist } from "zustand/middleware"

const KEPT = 500

interface Seen {
  /** What was updated before this counts as seen, so nothing starts as new. */
  since: number
  /** When each issue had last changed, the last time it was open. */
  updates: Record<string, number>
}

/** Kept on this computer: the trackers' own notifications aren't read. */
export const useSeenIssues = create<Seen>()(
  persist((): Seen => ({ since: Date.now(), updates: {} }), {
    name: "rcode-seen-issues",
  })
)

// `persist` only writes on a change, and `since` must stay the first one.
if (typeof localStorage !== "undefined") useSeenIssues.setState({})

export function markIssueSeen(url: string, updatedAt: number): void {
  const { updates } = useSeenIssues.getState()
  if ((updates[url] ?? 0) >= updatedAt) return
  const { [url]: _, ...others } = updates
  useSeenIssues.setState({
    updates: Object.fromEntries(
      [...Object.entries(others), [url, updatedAt] as const].slice(-KEPT)
    ),
  })
}

/** Whether something happened in an issue since it was last open. */
export function isUnseenIssue(
  { since, updates }: Seen,
  { url, updatedAt }: { url: string; updatedAt: Date }
): boolean {
  return updatedAt.getTime() > Math.max(since, updates[url] ?? 0)
}
