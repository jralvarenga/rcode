import { expect, test } from "bun:test"

import {
  formatBucket,
  formatSessions,
  formatShare,
  formatUsage,
} from "@/lib/usage/format"

test("formats zero and sub-cent cost while marking unavailable costs", () => {
  expect(formatUsage(null, "cost")).toBe("—")
  expect(formatUsage(0, "cost")).toBe("$0.00")
  expect(formatUsage(0.002, "cost")).toBe("$0.002")
  expect(formatUsage(0.000001, "cost")).toBe("<$0.0001")
})

test("formats provider shares and singular session counts", () => {
  expect(formatShare(1, 4)).toBe("25%")
  expect(formatShare(0, 0)).toBe("0%")
  expect(formatSessions(1)).toBe("1 session")
  expect(formatSessions(2)).toBe("2 sessions")
})

test("distinguishes repeated local hours by UTC offset in detailed labels", () => {
  expect(formatBucket("2026-11-01T01:00-04:00")).toBe(
    formatBucket("2026-11-01T01:00-05:00")
  )
  expect(formatBucket("2026-11-01T01:00-04:00", true)).toContain("UTC-04:00")
  expect(formatBucket("2026-11-01T01:00-05:00", true)).toContain("UTC-05:00")
})
