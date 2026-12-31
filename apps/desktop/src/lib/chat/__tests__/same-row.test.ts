import { expect, test } from "bun:test"

import { isSameListing, isSameListings } from "@/lib/chat/same-row"
import type { ListedChat } from "@/models/chat"

function chat(overrides: Partial<ListedChat> = {}): ListedChat {
  return {
    id: "a",
    title: "A",
    updatedAt: new Date(1),
    folder: undefined,
    ...overrides,
  }
}

test("a chat grouped again into a new object is the same row", () => {
  const pullRequests = [{ url: "https://github.com/o/r/pull/1" }]
  const before = chat({ pullRequests } as Partial<ListedChat>)
  const after = { ...before, updatedAt: new Date(1) }
  expect(isSameListing(before, after)).toBe(true)
})

test("a change to what a row shows makes it another row", () => {
  expect(isSameListing(chat(), chat({ title: "B" }))).toBe(false)
  expect(isSameListing(chat(), chat({ activity: "running" }))).toBe(false)
  expect(isSameListing(chat(), chat({ updatedAt: new Date(2) }))).toBe(false)
})

test("lists are the same when they hold the same rows in order", () => {
  const a = chat()
  const b = chat({ id: "b" })
  expect(isSameListings([a, b], [{ ...a }, { ...b }])).toBe(true)
  expect(isSameListings([a, b], [b, a])).toBe(false)
  expect(isSameListings([a], [a, b])).toBe(false)
})
