import { expect, test } from "bun:test"

import { streamDelay } from "@/lib/chat/save-delay"

const KB = 1024
const MB = 1024 * KB

test("a small reply is saved every second", () => {
  expect(streamDelay(0)).toBe(1000)
  expect(streamDelay(100 * KB)).toBe(1000)
  expect(streamDelay(256 * KB)).toBe(1000)
})

test("a long one waits longer as it grows, up to ten seconds", () => {
  const delays = [300 * KB, 1 * MB, 1.5 * MB, 2 * MB].map(streamDelay)
  expect(delays.toSorted((a, b) => a - b)).toEqual(delays)
  expect(delays[0]).toBeGreaterThan(1000)
  expect(delays[3]).toBe(10_000)
  expect(streamDelay(40 * MB)).toBe(10_000)
})
