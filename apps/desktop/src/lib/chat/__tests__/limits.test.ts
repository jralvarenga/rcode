import { expect, test } from "bun:test"

import {
  describeLimit,
  findUsedUp,
  formatCountdown,
  formatReset,
  formatWait,
  isLimited,
} from "@/lib/chat/limits"
import type { UsageLimit } from "@/models/agents/usage"

const now = new Date(2026, 11, 26, 14, 40).getTime()
const minutes = (count: number) => now + count * 60_000

function limit(
  usedPercent: number,
  resetsIn: number | null,
  scope: string | null = null
): UsageLimit {
  return {
    scope,
    usedPercent,
    windowMinutes: 300,
    resetsAt: resetsIn === null ? null : new Date(minutes(resetsIn)),
  }
}

test("says when a limit resets as briefly as the day allows", () => {
  expect(formatReset(minutes(96), now)).toBe("4:16 PM")
  expect(formatReset(minutes(2 * 24 * 60), now)).toBe("Mon 2:40 PM")
  expect(formatReset(minutes(10 * 24 * 60), now)).toBe("Jan 5")
})

test("counts down in the units that matter, and never to zero", () => {
  expect(formatCountdown(minutes(96), now)).toBe("1h 36m")
  expect(formatCountdown(minutes(76 * 60), now)).toBe("3d 4h")
  expect(formatCountdown(minutes(-1), now)).toBe("1m")
  expect(formatWait(minutes(96), now)).toBe("1h")
  expect(formatWait(minutes(42), now)).toBe("42m")
})

test("describes a limit through its whole life", () => {
  const reached = { resetsAt: minutes(96), windowMinutes: 300 }
  expect(describeLimit(reached, now)).toBe(
    "5-hour limit reached, resets 4:16 PM"
  )
  expect(describeLimit({ ...reached, resumes: true }, now)).toBe(
    "5-hour limit reached, resumes 4:16 PM"
  )
  expect(describeLimit({ ...reached, isOver: true }, now)).toBe(
    "5-hour limit has reset"
  )
  expect(describeLimit({}, now)).toBe("Usage limit reached")
  expect(isLimited(reached)).toBe(true)
  expect(isLimited({ ...reached, isOver: true })).toBe(false)
  expect(isLimited({})).toBe(false)
})

test("waits for the last used up limit of the whole plan", () => {
  const found = (...limits: UsageLimit[]) => findUsedUp(limits, now)?.resetsAt
  expect(found(limit(100, 60), limit(100, 900), limit(40, 2000))).toBe(
    minutes(900)
  )
  expect(found(limit(100, 60), limit(100, 900, "Opus"))).toBe(minutes(60))
  expect(found(limit(100, 900, "Opus"))).toBe(minutes(900))
  expect(found(limit(80, 60), limit(100, null), limit(100, -5))).toBeUndefined()
})
