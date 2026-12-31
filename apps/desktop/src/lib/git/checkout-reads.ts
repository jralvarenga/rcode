import { isAnyWindowFocused } from "@/lib/chat-windows/windows"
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
/**
 * The longest a read waits while an agent keeps editing, and the shortest time
 * between two of them. An agent can run a command every few seconds, and each
 * read costs over a second of CPU in a large repository.
 */
const GAP_MS = 15_000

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
  /** Whether rcode is in front. It reads on focus, so edits can wait for it. */
  isFocused: () => boolean
  quietMs?: number
  gapMs?: number
  now?: () => number
}

/**
 * Reads a checkout again when its agent's events say it changed: at once
 * when a reply ends, and otherwise once edits and commands settle, no more
 * than once every `gapMs` and only while rcode is in front.
 */
export function checkoutReader({
  read,
  isFocused,
  quietMs = QUIET_MS,
  gapMs = GAP_MS,
  now = Date.now,
}: Reader): (
  folder: string | undefined,
  events: readonly SessionEvent[]
) => void {
  const waiting = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; since: number }
  >()
  const lastRead = new Map<string, number>()
  const stopWaiting = (folder: string) => {
    clearTimeout(waiting.get(folder)?.timer)
    waiting.delete(folder)
  }
  const readNow = (folder: string) => {
    stopWaiting(folder)
    lastRead.set(folder, now())
    read(folder)
  }
  return (folder, events) => {
    if (!folder) return
    const change = checkoutChange(events)
    if (change === "now") return readNow(folder)
    if (change !== "soon" || !isFocused()) return
    const at = now()
    const since = waiting.get(folder)?.since ?? at
    stopWaiting(folder)
    const settled = Math.min(at + quietMs, since + gapMs)
    const allowed = (lastRead.get(folder) ?? Number.NEGATIVE_INFINITY) + gapMs
    const timer = setTimeout(
      () => (isFocused() ? readNow(folder) : stopWaiting(folder)),
      Math.max(0, settled - at, allowed - at)
    )
    waiting.set(folder, { timer, since })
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
export const noteCheckoutWork = checkoutReader({
  read: readCheckoutAgain,
  // The engine runs agents without a window, and shows no checkout.
  isFocused: () => typeof document !== "undefined" && isAnyWindowFocused(),
})
