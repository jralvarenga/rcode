import { expect, test } from "bun:test"

import { followPage, insertTab, neighborOf } from "@/lib/chat/tabs"

test("a new tab goes after the one it came from, or at the end", () => {
  expect(insertTab(["a", "b", "c"], "x", "a")).toEqual(["a", "x", "b", "c"])
  expect(insertTab(["a", "b"], "x")).toEqual(["a", "b", "x"])
  expect(insertTab(["a", "b"], "x", "missing")).toEqual(["a", "b", "x"])
})

test("a chat that is open already keeps its place", () => {
  expect(insertTab(["a", "b"], "a", "b")).toEqual(["a", "b"])
})

test("going from a tab to another chat shows it in the same tab", () => {
  expect(followPage(["a", "b", "c"], "b", "x")).toEqual(["a", "x", "c"])
})

test("going to a chat that has a tab only switches to it", () => {
  expect(followPage(["a", "b"], "a", "b")).toEqual(["a", "b"])
})

test("a chat opened from a page that isn't a tab gets a new one", () => {
  expect(followPage(["a"], undefined, "x")).toEqual(["a", "x"])
  // The tab it came from was closed on the way.
  expect(followPage(["a"], "gone", "x")).toEqual(["a", "x"])
})

test("a pull request always gets a tab of its own", () => {
  const pr = "https://github.com/me/app/pull/1"
  const other = "https://github.com/me/app/pull/2"
  expect(followPage(["a", "b"], "a", pr)).toEqual(["a", pr, "b"])
  expect(followPage([pr, "b"], pr, other)).toEqual([pr, other, "b"])
  expect(followPage(["a", pr], "a", pr)).toEqual(["a", pr])
})

test("a chat opened from a pull request doesn't take its tab", () => {
  const pr = "https://github.com/me/app/pull/1"
  expect(followPage([pr, "b"], pr, "x")).toEqual([pr, "x", "b"])
})

test("leaving the chats changes nothing", () => {
  expect(followPage(["a", "b"], "a", undefined)).toEqual(["a", "b"])
})

test("closing a tab goes to the next one, else the one before", () => {
  expect(neighborOf(["a", "b", "c"], "b")).toBe("c")
  expect(neighborOf(["a", "b", "c"], "c")).toBe("b")
  expect(neighborOf(["a"], "a")).toBeUndefined()
  expect(neighborOf(["a"], "x")).toBeUndefined()
})
