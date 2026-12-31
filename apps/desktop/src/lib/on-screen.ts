import type { Query, QueryClient } from "@tanstack/react-query"

import { onAnyWindowFocus } from "@/lib/chat-windows/focus"
import { isAnyWindowFocused } from "@/lib/chat-windows/windows"

/**
 * A Tauri window stays "visible" while another app is in front, so a
 * `refetchInterval` alone polls forever. Reads that only feed what is on
 * screen use `whileFocused` instead, and go on, reading what is stale, once a
 * window of rcode's has the focus back. Reads that something waits for in the background
 * (settling, conflicts, limits, notifications) keep polling as they were.
 */
const ON_SCREEN = Symbol("onScreen")

/** How long focus has to settle, since moving between rcode's windows blurs one before focusing the other. */
const SETTLE_MS = 50

type Tag = { [ON_SCREEN]: true }

/** What to poll at: `every` while focused, `away` otherwise. */
export function focusedPace(
  isFocused: boolean,
  every: number | false,
  away: number | false
): number | false {
  return isFocused ? every : away
}

/**
 * A `refetchInterval` that polls every `every` ms (or at what it works out
 * from the query) while one of rcode's windows has the focus, and every
 * `away` ms (or not at all) otherwise. It's worked out again after each read,
 * and `startOnScreenReads` goes on when the focus comes back.
 */
export function whileFocused(
  every: number,
  away?: number | false
): (() => number | false) & Tag
export function whileFocused<Q>(
  every: (query: Q) => number | false,
  away?: number | false
): ((query: Q) => number | false) & Tag
export function whileFocused<Q>(
  every: number | ((query: Q) => number | false),
  away: number | false = false
): ((query: Q) => number | false) & Tag {
  const interval = (query: Q) =>
    focusedPace(
      isAnyWindowFocused(),
      typeof every === "number" ? every : every(query),
      away
    )
  return Object.assign(interval, { [ON_SCREEN]: true as const })
}

/** Whether something on screen polls this query with `whileFocused`. */
export function isReadOnScreen(query: Query): boolean {
  return query.observers.some(({ options }) => {
    const { refetchInterval, enabled } = options
    return (
      typeof refetchInterval === "function" &&
      ON_SCREEN in refetchInterval &&
      enabled !== false
    )
  })
}

/**
 * Reads what is stale, and starts polling again what is still fresh: a read
 * can start a CLI, so going back and forth between apps mustn't repeat it.
 */
function resumeReads(client: QueryClient): void {
  const queries = client
    .getQueryCache()
    .findAll({ type: "active", predicate: isReadOnScreen })
  for (const query of queries) {
    if (query.isStale()) continue
    for (const observer of query.observers) {
      // Works out the interval again, which stopped while rcode was away.
      observer.setOptions(observer.options)
    }
  }
  void client.refetchQueries(
    {
      type: "active",
      predicate: (query) => query.isStale() && isReadOnScreen(query),
    },
    { cancelRefetch: false }
  )
}

interface FocusSource {
  /** Calls back when a window gets or loses the focus. */
  subscribe: (onChange: () => void) => () => void
  isFocused: () => boolean
}

/**
 * Goes on with what `whileFocused` polls, once one of rcode's windows has the
 * focus back, chat windows included, which TanStack Query doesn't watch.
 */
export function startOnScreenReads(
  client: QueryClient,
  source: FocusSource = {
    subscribe: onAnyWindowFocus,
    isFocused: isAnyWindowFocused,
  }
): () => void {
  let wasFocused = source.isFocused()
  let timer: ReturnType<typeof setTimeout> | undefined
  const look = () => {
    const isFocused = source.isFocused()
    if (isFocused && !wasFocused) resumeReads(client)
    wasFocused = isFocused
  }
  const stop = source.subscribe(() => {
    clearTimeout(timer)
    timer = setTimeout(look, SETTLE_MS)
  })
  return () => {
    clearTimeout(timer)
    stop()
  }
}
