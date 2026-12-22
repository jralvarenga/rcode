// Pace rules adapted from T3 Code, Copyright (c) 2026 T3 Tools Inc.
// SPDX-License-Identifier: MIT. See THIRD_PARTY_NOTICES.

import type { UsageLimit } from "@/models/agents/usage"

/** How far from even, in points, still counts as on pace. */
const PACE_MARGIN = 5

export type LimitPace = "ahead" | "on" | "under"

/**
 * How much of the limit's window has passed, from 0 to 1, or `null` when
 * the CLI didn't say how long the window is or when it resets.
 */
export function elapsedShare(limit: UsageLimit, now: number): number | null {
  if (!limit.resetsAt || !limit.windowMinutes || limit.windowMinutes <= 0) {
    return null
  }
  const length = limit.windowMinutes * 60_000
  const left = limit.resetsAt.getTime() - now
  return Math.min(1, Math.max(0, (length - left) / length))
}

/**
 * Whether the limit is being used faster than its window passes: 40% used
 * halfway through a window is under pace, 70% is ahead.
 */
export function paceOf(limit: UsageLimit, now: number): LimitPace | null {
  const elapsed = elapsedShare(limit, now)
  if (elapsed === null) return null
  const gap = limit.usedPercent - elapsed * 100
  if (gap > PACE_MARGIN) return "ahead"
  return gap < -PACE_MARGIN ? "under" : "on"
}

/** Joins names the way a sentence lists them: "A", "A and B", "A, B and C". */
export function listNames(names: readonly string[]): string {
  if (names.length < 2) return names.join("")
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}
