import { beforeEach, expect, test } from "bun:test"

import {
  addTab,
  currentTabOf,
  dropTab,
  moveTab,
  rememberPage,
  selectTab,
  tabsOf,
  useBrowserStore,
} from "@/lib/browser/store"

beforeEach(() =>
  useBrowserStore.setState({ tabs: [], current: {}, recent: [] })
)

const current = (chatId: string) =>
  currentTabOf(useBrowserStore.getState(), chatId)?.id

test("each chat has its own tabs and its own current one", () => {
  const a = addTab("chat", "http://a.test/")
  const b = addTab("other", "http://b.test/")
  expect(
    tabsOf(useBrowserStore.getState(), "chat").map(({ id }) => id)
  ).toEqual([a])
  expect([current("chat"), current("other")]).toEqual([a, b])
})

test("closing the current tab goes on to the one beside it", () => {
  const [a, b, c] = ["a", "b", "c"].map((name) =>
    addTab("chat", `http://${name}.test/`)
  ) as [string, string, string]
  selectTab({ id: b, chatId: "chat" })
  dropTab(b)
  expect(current("chat")).toBe(c)
  dropTab(c)
  expect(current("chat")).toBe(a)
  dropTab(a)
  expect(current("chat")).toBeUndefined()
  expect(useBrowserStore.getState().current).toEqual({})
})

test("recent pages are web pages, once each, the latest first", () => {
  rememberPage("http://a.test/", "A")
  rememberPage("http://b.test/", "B")
  rememberPage("about:blank", "")
  rememberPage("http://a.test/", "A again")
  expect(useBrowserStore.getState().recent).toEqual([
    { url: "http://a.test/", title: "A again" },
    { url: "http://b.test/", title: "B" },
  ])
})

test("a page moves among its chat's, never among another's", () => {
  const [a, b, c] = ["a", "b", "c"].map((name) =>
    addTab("chat", `http://${name}.test/`)
  ) as [string, string, string]
  const other = addTab("other", "http://o.test/")
  const order = () =>
    tabsOf(useBrowserStore.getState(), "chat").map(({ id }) => id)
  moveTab(a, c)
  expect(order()).toEqual([b, c, a])
  moveTab(a, b)
  expect(order()).toEqual([a, b, c])
  moveTab(a, other)
  expect(order()).toEqual([a, b, c])
})
