import { expect, test } from "bun:test"

import { canSettle, isMerged, isQuiet } from "@/lib/chat/settling"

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

test("an agent that merges it itself is done, but a later message isn't", () => {
  // Its reply went on for a while after the merge.
  const own = chat({ askedAt: ago(3), updatedAt: ago(1) })
  expect(isMerged(own, [merged(2)], settings)).toBe(true)
  expect(isMerged({ ...own, isUnread: true }, [merged(2)], settings)).toBe(
    false
  )
  const later = chat({ askedAt: ago(1), updatedAt: ago(1) })
  expect(isMerged(later, [merged(2)], settings)).toBe(false)
})
