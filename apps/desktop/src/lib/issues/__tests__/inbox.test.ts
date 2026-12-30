import { describe, expect, test } from "bun:test"

import {
  filterIssues,
  issueSections,
  listScopes,
  mergeIssueInboxes,
  nextIssueSort,
  sortIssues,
} from "@/lib/issues/inbox"
import type { IssueInbox, IssueSummary } from "@/models/issue"

function issue(change: Partial<IssueSummary> = {}): IssueSummary {
  return {
    tracker: "github",
    host: "github.com",
    place: "me/app",
    key: "1",
    url: "https://github.com/me/app/issues/1",
    title: "Fix the list",
    author: null,
    state: { category: "open", name: "Open", color: null },
    createdAt: new Date(0),
    updatedAt: new Date(0),
    closedAt: null,
    assignees: [],
    labels: [],
    commentCount: null,
    priority: null,
    dueAt: null,
    ...change,
  }
}

function inbox(change: Partial<IssueInbox> = {}): IssueInbox {
  return {
    login: "me",
    notice: null,
    assigned: [],
    created: [],
    involved: [],
    others: [],
    closed: [],
    ...change,
  }
}

const task = issue({
  tracker: "clickup",
  place: "Sprint",
  key: "OPS-4",
  title: "Write docs",
  updatedAt: new Date(5),
  labels: [{ name: "docs", id: null, color: null }],
})

describe("the list", () => {
  test("puts accounts together, the latest first", () => {
    const { assigned } = mergeIssueInboxes([
      inbox({ assigned: [issue()] }),
      undefined,
      inbox({ assigned: [task] }),
    ])
    expect(assigned.map(({ key }) => key)).toEqual(["OPS-4", "1"])
  })

  test("narrows to a tracker, a place, and words", () => {
    const sections = issueSections(
      mergeIssueInboxes([inbox({ assigned: [issue(), task] })])
    )
    const keys = (scope: string | undefined, text = "") =>
      filterIssues(sections, { scope, text })[0]?.rows.map(({ key }) => key)
    expect(keys("clickup")).toEqual(["OPS-4"])
    expect(keys("github:me/app")).toEqual(["1"])
    expect(keys(undefined, "DOCS ops-4")).toEqual(["OPS-4"])
    expect(keys(undefined, "nothing")).toEqual([])
    expect(listScopes(sections)).toEqual([
      { tracker: "clickup" },
      { tracker: "clickup", place: "Sprint" },
      { tracker: "github" },
      { tracker: "github", place: "me/app" },
    ])
  })

  test("sorts the urgent first and those without a priority last", () => {
    const rows = [null, 4, 1].map((priority) => issue({ priority }))
    const sorted = sortIssues(rows, { key: "priority", isDescending: true })
    expect(sorted.map(({ priority }) => priority)).toEqual([1, 4, null])
  })

  test("a second click on a column turns it around", () => {
    const first = nextIssueSort({ key: "updated", isDescending: true }, "title")
    expect(first).toEqual({ key: "title", isDescending: false })
    expect(nextIssueSort(first, "title").isDescending).toBe(true)
  })
})
