import { queryClient } from "@/lib/query-client"
import type { SessionEvent } from "@/models/agents/session"

/**
 * How often what reads a whole checkout (its status and its changes) polls
 * while it's on screen and focused. Everything that changes a checkout in
 * rcode reads it again by itself, so this only catches what changed outside.
 */
export const CHECKOUT_READ_MS = 60_000

/** How long an agent's edits have to settle before the checkout is read. */
const QUIET_MS = 2000
/** The longest a read waits while an agent keeps editing. */
const MOST_MS = 10_000

/** When events from an agent make its checkout worth reading again. */
export function checkoutChange(
  events: readonly SessionEvent[]
): "now" | "soon" | undefined {
  if (events.some(({ type }) => type === "turnEnded")) return "now"
  const finished = events.some(
    (event) =>
      event.type === "tool" &&
      (event.tool.kind === "edit" || event.tool.kind === "command") &&
      event.tool.status !== "running"
  )
  return finished ? "soon" : undefined
}

interface Reader {
  /** Reads a checkout again. */
  read: (folder: string) => void
  quietMs?: number
  mostMs?: number
  now?: () => number
}

/**
 * Reads a checkout again when its agent's events say it changed: at once
 * when a reply ends, and once edits and commands settle otherwise.
 */
export function checkoutReader({
  read,
  quietMs = QUIET_MS,
  mostMs = MOST_MS,
  now = Date.now,
}: Reader): (
  folder: string | undefined,
  events: readonly SessionEvent[]
) => void {
  const waiting = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; since: number }
  >()
  const readNow = (folder: string) => {
    clearTimeout(waiting.get(folder)?.timer)
    waiting.delete(folder)
    read(folder)
  }
  return (folder, events) => {
    if (!folder) return
    const change = checkoutChange(events)
    if (change === "now") return readNow(folder)
    if (change !== "soon") return
    const since = waiting.get(folder)?.since ?? now()
    clearTimeout(waiting.get(folder)?.timer)
    const wait = Math.max(0, Math.min(quietMs, since + mostMs - now()))
    waiting.set(folder, {
      timer: setTimeout(() => readNow(folder), wait),
      since,
    })
  }
}

/** Marks a checkout's status and changes as stale, so what shows them reads them. */
function readCheckoutAgain(folder: string): void {
  void queryClient.invalidateQueries({ queryKey: ["git-status", folder] })
  void queryClient.invalidateQueries({
    queryKey: ["workspace-changes", folder],
  })
}

/** Reads an agent's checkout again after what it did there. */
export const noteCheckoutWork = checkoutReader({ read: readCheckoutAgain })
