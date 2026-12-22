import { expect, test } from "bun:test"

import { elapsedShare, listNames, paceOf } from "@/lib/usage/limits"
import type { UsageLimit } from "@/models/agents/usage"

const now = Date.UTC(2026, 11, 22, 12)
const hour = 3_600_000

function limit(usedPercent: number, hoursLeft: number | null): UsageLimit {
  return {
    scope: null,
    windowMinutes: 5 * 60,
    usedPercent,
    resetsAt: hoursLeft === null ? null : new Date(now + hoursLeft * hour),
  }
}

test("measures how much of the window has passed", () => {
  expect(elapsedShare(limit(0, 2.5), now)).toBe(0.5)
  expect(elapsedShare(limit(0, 5), now)).toBe(0)
  // A reset already past, or further than the window, stays in range.
  expect(elapsedShare(limit(0, -1), now)).toBe(1)
  expect(elapsedShare(limit(0, 9), now)).toBe(0)
})

test("compares use with the time passed, with a margin for even pace", () => {
  expect(paceOf(limit(70, 2.5), now)).toBe("ahead")
  expect(paceOf(limit(53, 2.5), now)).toBe("on")
  expect(paceOf(limit(40, 2.5), now)).toBe("under")
})

test("has no pace without a reset time or a window length", () => {
  expect(paceOf(limit(50, null), now)).toBeNull()
  expect(paceOf({ ...limit(50, 2), windowMinutes: null }, now)).toBeNull()
})

test("lists names as a sentence", () => {
  expect(listNames(["Grok Build"])).toBe("Grok Build")
  expect(listNames(["Gemini", "Grok Build"])).toBe("Gemini and Grok Build")
  expect(listNames(["A", "B", "C"])).toBe("A, B and C")
})
