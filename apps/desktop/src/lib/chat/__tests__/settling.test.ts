import { expect, test } from "bun:test"

import {
  canSettle,
  hasSamePullRequests,
  isMerged,
  isQuiet,
  readAgainAfter,
} from "@/lib/chat/settling"

const DAY = 24 * 60 * 60 * 1000
const now = Date.UTC(2026, 0, 31)
const ago = (days: number) => new Date(now - days * DAY)
const settings = { afterDays: 7, onMerge: true }

const chat = (more = {}) => ({
  id: "a",
  title: "A",
  folder: undefined,
  updatedAt: ago(10),
  ...more,
})
const merged = (days: number) => ({
  state: "merged" as const,
  closedAt: ago(days).toISOString(),
})

test("a chat someone still needs doesn't settle", () => {
  expect(canSettle(chat(), false)).toBe(true)
  expect(canSettle(chat(), true)).toBe(false)
  for (const more of [
    { isPinned: true },
    { activity: "running" as const },
    { isWatching: true },
    { unsettledAt: ago(1) },
    { settledAt: ago(1) },
    { archivedAt: ago(1) },
    { snoozedUntil: ago(-1) },
  ]) {
    expect(canSettle(chat(more), false)).toBe(false)
  }
})

test("a chat is quiet after the chosen days, or never", () => {
  expect(isQuiet(chat({ updatedAt: ago(7) }), settings, now)).toBe(true)
  expect(isQuiet(chat({ updatedAt: ago(6) }), settings, now)).toBe(false)
  expect(isQuiet(chat(), { ...settings, afterDays: null }, now)).toBe(false)
})

test("a chat is done once all of its pull requests are", () => {
  expect(isMerged(chat(), [merged(1)], settings)).toBe(true)
  expect(isMerged(chat(), [], settings)).toBe(false)
  const open = { state: "open" as const, closedAt: null }
  expect(isMerged(chat(), [merged(1), open], settings)).toBe(false)
  expect(isMerged(chat(), [merged(1)], { ...settings, onMerge: false })).toBe(
    false
  )
})

test("one closed without merging neither holds a chat back nor ends it", () => {
  const closed = { state: "closed" as const, closedAt: ago(1).toISOString() }
  expect(isMerged(chat(), [merged(2), closed], settings)).toBe(true)
  expect(isMerged(chat(), [closed], settings)).toBe(false)
})

test("an agent that merges it itself is done, but a later message isn't", () => {
  // Its reply went on for a while after the merge.
  const own = chat({ askedAt: ago(3), updatedAt: ago(1) })
  expect(isMerged(own, [merged(2)], settings)).toBe(true)
  const later = chat({ askedAt: ago(1), updatedAt: ago(1) })
  expect(isMerged(later, [merged(2)], settings)).toBe(false)
})

test("asks again about what can still change", () => {
  const minute = 60_000
  expect(readAgainAfter({ state: "open" }, true)).toBeLessThan(minute)
  expect(readAgainAfter({ state: "draft" }, false)).toBeLessThan(minute)
  expect(readAgainAfter({ state: "merged" }, true)).toBe(Infinity)
  // The branch of a merged one can get another.
  expect(readAgainAfter({ state: "merged" }, false)).toBe(5 * minute)
  // One closed can be opened again, and a branch without one can get it.
  expect(readAgainAfter({ state: "closed" }, true)).toBe(5 * minute)
  expect(readAgainAfter(null, false)).toBe(5 * minute)
})

test("coming back only asks about what can still change", () => {
  const soon = 10_000
  expect(readAgainAfter({ state: "open" }, true, soon)).toBe(soon)
  expect(readAgainAfter({ state: "merged" }, false, soon)).toBe(soon)
  expect(readAgainAfter({ state: "merged" }, true, soon)).toBe(Infinity)
})

test("notices a pull request linked while GitHub answered", () => {
  const link = (number: number) => ({
    url: `https://github.com/o/r/pull/${number}`,
  })
  const before = { folder: "/w", branch: "a", pullRequests: [link(1)] }
  expect(hasSamePullRequests(before, { ...before })).toBe(true)
  const linked = { ...before, pullRequests: [link(1), link(2)] }
  expect(hasSamePullRequests(before, linked)).toBe(false)
  expect(hasSamePullRequests(before, { ...before, branch: "b" })).toBe(false)
})
