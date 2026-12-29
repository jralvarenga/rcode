import { expect, test } from "bun:test"

import {
  browserTab,
  followPage,
  insertTab,
  isIssueTab,
  isPullRequestTab,
  keepTabs,
  neighborOf,
  readPageTab,
  runTab,
  searchTabs,
  type Tabs,
  terminalTab,
  workflowTab,
} from "@/lib/chat/tabs"

const kept = (...ids: string[]): Tabs => ({ ids, preview: undefined })

test("an issue's tab is known by its link, and isn't a pull request's", () => {
  const issue = "https://github.com/me/app/issues/12"
  expect(isIssueTab(issue)).toBe(true)
  expect(isPullRequestTab(issue)).toBe(false)
  expect(isIssueTab("https://github.com/me/app/pull/12")).toBe(false)
  expect(isIssueTab("chat/call")).toBe(false)
})

test("a new tab goes after the one it came from, or at the end", () => {
  expect(insertTab(["a", "b", "c"], "x", "a")).toEqual(["a", "x", "b", "c"])
  expect(insertTab(["a", "b"], "x")).toEqual(["a", "b", "x"])
  expect(insertTab(["a", "b"], "x", "missing")).toEqual(["a", "b", "x"])
})

test("a tab that is open already keeps its place", () => {
  expect(insertTab(["a", "b"], "a", "b")).toEqual(["a", "b"])
})

test("something new opens as the preview tab after the current one", () => {
  expect(followPage(kept("a", "b"), "a", "x")).toEqual({
    ids: ["a", "x", "b"],
    preview: "x",
  })
})

test("the next plain click replaces the preview tab, wherever it is", () => {
  const tabs: Tabs = { ids: ["a", "p", "b"], preview: "p" }
  expect(followPage(tabs, "p", "x")).toEqual({
    ids: ["a", "x", "b"],
    preview: "x",
  })
  // From a kept tab too.
  expect(followPage(tabs, "b", "x")).toEqual({
    ids: ["a", "x", "b"],
    preview: "x",
  })
})

test("going to something that has a tab only switches to it", () => {
  const tabs: Tabs = { ids: ["a", "p"], preview: "p" }
  expect(followPage(tabs, "p", "a")).toBe(tabs)
})

test("from a page that isn't a tab, the preview tab goes at the end", () => {
  expect(followPage(kept("a"), undefined, "x")).toEqual({
    ids: ["a", "x"],
    preview: "x",
  })
  // The tab it came from was closed on the way.
  expect(followPage(kept("a"), "gone", "x")).toEqual({
    ids: ["a", "x"],
    preview: "x",
  })
})

test("leaving the tabs changes nothing", () => {
  const tabs = kept("a", "b")
  expect(followPage(tabs, "a", undefined)).toBe(tabs)
})

test("a tab opened on purpose is kept, and keeps a preview one", () => {
  expect(keepTabs({ ids: ["a", "p"], preview: "p" }, "x", "a")).toEqual({
    ids: ["a", "x", "p"],
    preview: "p",
  })
  expect(keepTabs({ ids: ["a", "p"], preview: "p" }, "p")).toEqual(
    kept("a", "p")
  )
})

test("pages are read from their path", () => {
  expect(readPageTab("/docs")).toEqual({ kind: "docs" })
  expect(readPageTab("/projects/p1")).toEqual({
    kind: "project",
    projectId: "p1",
  })
  expect(readPageTab("/terminals")).toBeUndefined()
  expect(readPageTab(terminalTab("ttys003:30"))).toEqual({
    kind: "terminal",
    terminalId: "ttys003:30",
  })
  expect(readPageTab("/workflows")).toBeUndefined()
  expect(readPageTab(workflowTab("w1"))).toEqual({
    kind: "workflow",
    workflowId: "w1",
  })
  expect(readPageTab(runTab("r1"))).toEqual({ kind: "run", runId: "r1" })
  expect(readPageTab("chat-1")).toBeUndefined()
  expect(readPageTab("chat-1/call-2")).toBeUndefined()
})

test("closing a tab goes to the next one, else the one before", () => {
  expect(neighborOf(["a", "b", "c"], "b")).toBe("c")
  expect(neighborOf(["a", "b", "c"], "c")).toBe("b")
  expect(neighborOf(["a"], "a")).toBeUndefined()
  expect(neighborOf(["a"], "x")).toBeUndefined()
})

test("searching tabs keeps the ones whose title matches, in order", () => {
  const titles = new Map([
    ["a", "Fix the login page"],
    ["b", "Review this PR"],
    ["c", "login flow"],
  ])
  expect(searchTabs(["a", "b", "c"], titles, " LOGIN ")).toEqual(["a", "c"])
  expect(searchTabs(["a", "b", "c"], titles, "")).toEqual(["a", "b", "c"])
  expect(searchTabs(["a", "missing"], titles, "zzz")).toEqual([])
})

test("a pull request's tab is its link on any host, never a chat's id", () => {
  for (const url of [
    "https://github.com/me/app/pull/7",
    "https://gitlab.com/g/app/-/merge_requests/7",
    "https://bitbucket.org/team/app/pull-requests/7",
    "https://cursor.com/codebase/acme/app/pull/7",
  ]) {
    expect(isPullRequestTab(url)).toBe(true)
  }
  for (const id of [
    "4f1c2b7e-9d3a-4b8e-a1f0-2c3d4e5f6a7b",
    "chat/https://github.com/me/app/pull/7",
    "/projects/p1",
    "github.com/me/app/pull/7",
  ]) {
    expect(isPullRequestTab(id)).toBe(false)
  }
})

test("a page of the built-in browser has a tab of its own", () => {
  expect(readPageTab(browserTab("t1"))).toEqual({
    kind: "browser",
    tabId: "t1",
  })
  expect(readPageTab("/browser/")).toBeUndefined()
})
