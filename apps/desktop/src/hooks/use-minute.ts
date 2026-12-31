import { useSyncExternalStore } from "react"

import { createTicker } from "@/lib/ticker"

/** Ticks twice a minute for every "ago" label at once. */
const minute = createTicker(30_000)

/**
 * The time now, for what says how long ago something was. Every caller shares
 * one timer, which stops when none is left.
 */
export function useMinute(): Date {
  return useSyncExternalStore(minute.subscribe, minute.read)
}
