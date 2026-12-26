import { expect, test } from "bun:test"

import {
  defaultSort,
  filterSections,
  inboxRepositories,
  inboxSections,
  nextSort,
  repositoryOwners,
  sortRows,
  stackPlaces,
} from "@/lib/pull-requests/inbox"
import type {
  PullRequestInbox,
  PullRequestSummary,
} from "@/models/pull-request"

function pr(
  number: number,
  changes: Partial<PullRequestSummary> = {}
): PullRequestSummary {
  const repository = changes.repository ?? "me/app"
  return {
    number,
    title: `Pull ${number}`,
    url: `https://github.com/${repository}/pull/${number}`,
    state: "open",
    repository,
    author: null,
    body: "",
    mergedAt: null,
    closedAt: null,
    changedFiles: 0,
    headSha: "",
    createdAt: new Date(0),
    updatedAt: new Date(number),
    additions: 0,
    deletions: 0,
    baseRef: "main",
    headRef: `branch-${number}`,
    isFork: false,
    reviewDecision: null,
    mergeable: null,
    checks: null,
    ...changes,
  }
}

function inbox(changes: Partial<PullRequestInbox>): PullRequestInbox {
  return {
    login: "me",
    review: [],
    mine: [],
    assigned: [],
    watching: [],
    closed: [],
    ...changes,
  }
}

const numbers = (rows: PullRequestSummary[]) => rows.map((row) => row.number)

test("the person's own are split by how their review is going", () => {
  const sections = inboxSections(
    inbox({
      mine: [
        pr(1, { reviewDecision: "changes_requested" }),
        pr(2, { reviewDecision: "approved" }),
        pr(3, { reviewDecision: "review_required" }),
        pr(4),
        pr(5, { state: "draft", reviewDecision: "approved" }),
      ],
    })
  )
  const rows = Object.fromEntries(
    sections.map((section) => [section.id, numbers(section.rows)])
  )
  expect(rows).toEqual({
    review: [],
    returned: [1],
    approved: [2],
    waiting: [3, 4],
    drafts: [5],
    assigned: [],
    watching: [],
    closed: [],
  })
})

test("a filter needs every word, and keeps the empty sections", () => {
  const sections = inboxSections(
    inbox({
      review: [pr(1, { title: "Fix the menu" }), pr(2, { title: "Fix tabs" })],
      watching: [pr(3, { title: "Menu", repository: "me/site" })],
    })
  )
  const found = filterSections(sections, { text: " fix MENU " })
  expect(found).toHaveLength(sections.length)
  expect(found.flatMap(({ rows }) => numbers(rows))).toEqual([1])
  const inSite = filterSections(sections, { text: "", scope: "me/site" })
  expect(inSite.flatMap(({ rows }) => numbers(rows))).toEqual([3])
})

test("an organization keeps only its own repositories", () => {
  const sections = inboxSections(
    inbox({
      review: [
        pr(1, { repository: "acme/app" }),
        pr(2, { repository: "acme/site" }),
        pr(3, { repository: "acme-labs/app" }),
      ],
    })
  )
  const found = filterSections(sections, { text: "", scope: "acme" })
  expect(found.flatMap(({ rows }) => numbers(rows))).toEqual([1, 2])
  expect(repositoryOwners(inboxRepositories(sections))).toEqual([
    "acme",
    "acme-labs",
  ])
})

test("a column sorts, then sorts the other way", () => {
  const rows = [pr(2, { title: "b", additions: 9 }), pr(1, { title: "a" })]
  expect(numbers(sortRows(rows, defaultSort))).toEqual([2, 1])
  const byTitle = nextSort(defaultSort, "title")
  expect(numbers(sortRows(rows, byTitle))).toEqual([1, 2])
  expect(numbers(sortRows(rows, nextSort(byTitle, "title")))).toEqual([2, 1])
  const byChanges = nextSort(byTitle, "changes")
  expect(numbers(sortRows(rows, byChanges))).toEqual([2, 1])
})

test("a stack counts up from the one on the default branch", () => {
  const places = stackPlaces(
    inboxSections(
      inbox({
        mine: [
          pr(1),
          pr(2, { baseRef: "branch-1" }),
          pr(3, { baseRef: "branch-2" }),
          pr(4),
          // The same branch name in another repository isn't the same branch.
          pr(5, { baseRef: "branch-4", repository: "me/site" }),
        ],
      })
    )
  )
  expect([...places.values()]).toEqual([
    { position: 1, total: 3 },
    { position: 2, total: 3 },
    { position: 3, total: 3 },
  ])
})

test("a fork's main and merged branches don't start a stack", () => {
  const places = stackPlaces(
    inboxSections(
      inbox({
        mine: [pr(1, { headRef: "main", isFork: true }), pr(2)],
        watching: [pr(3, { baseRef: "branch-9" })],
        closed: [pr(9, { state: "merged" })],
      })
    )
  )
  expect(places.size).toBe(0)
})

test("two that are on each other don't loop", () => {
  const places = stackPlaces(
    inboxSections(
      inbox({
        mine: [pr(1, { baseRef: "branch-2" }), pr(2, { baseRef: "branch-1" })],
      })
    )
  )
  expect(places.size).toBe(2)
})
