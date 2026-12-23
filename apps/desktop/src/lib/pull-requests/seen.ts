import { create } from "zustand"
import { persist } from "zustand/middleware"

const KEPT = 500

interface Seen {
  /** What was updated before this counts as seen, so nothing starts as new. */
  since: number
  /** When each pull request had last changed, the last time it was open. */
  updates: Record<string, number>
}

/** Kept on this computer: GitHub only knows about its own notifications. */
export const useSeenPullRequests = create<Seen>()(
  persist((): Seen => ({ since: Date.now(), updates: {} }), {
    name: "rcode-seen-pull-requests",
  })
)

// `persist` only writes on a change, and `since` must stay the first one.
if (typeof localStorage !== "undefined") useSeenPullRequests.setState({})

export function markSeen(url: string, updatedAt: number): void {
  const { updates } = useSeenPullRequests.getState()
  if ((updates[url] ?? 0) >= updatedAt) return
  const { [url]: _, ...others } = updates
  useSeenPullRequests.setState({
    updates: Object.fromEntries(
      [...Object.entries(others), [url, updatedAt] as const].slice(-KEPT)
    ),
  })
}

/** Whether something happened in a pull request since it was last open. */
export function isUnseen(
  { since, updates }: Seen,
  { url, updatedAt }: { url: string; updatedAt: Date }
): boolean {
  return updatedAt.getTime() > Math.max(since, updates[url] ?? 0)
}
