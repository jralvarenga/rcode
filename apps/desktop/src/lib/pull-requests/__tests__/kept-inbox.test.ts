import { expect, test } from "bun:test"

import { parseInbox, serializeInbox } from "@/lib/pull-requests/kept-inbox"

const pr = {
  number: 1,
  title: "Fix it",
  url: "https://github.com/me/app/pull/1",
  state: "open" as const,
  repository: "me/app",
  author: null,
  body: "A long description",
  createdAt: new Date(1),
  updatedAt: new Date(2),
  mergedAt: null,
  closedAt: null,
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  baseRef: "main",
  headRef: "fix",
  headSha: "abc",
  isFork: false,
  reviewDecision: null,
  mergeable: null,
  checks: null,
}
const kept = {
  account: "me",
  readAt: 5,
  inbox: {
    login: "me",
    review: [pr],
    mine: [],
    assigned: [],
    watching: [],
    closed: [],
  },
}

test("a kept list comes back the same, dates included", () => {
  expect(parseInbox(serializeInbox(kept), "me")).toEqual(kept)
})

test("one that is too long is kept without its descriptions", () => {
  const found = parseInbox(serializeInbox(kept, 100), "me")
  expect(found?.inbox.review).toEqual([{ ...pr, body: null }])
})

test("another account's list, or a broken one, is never shown", () => {
  expect(parseInbox(serializeInbox(kept), "someone-else")).toBeUndefined()
  expect(parseInbox("{", "me")).toBeUndefined()
  expect(parseInbox('{"account":"me"}', "me")).toBeUndefined()
  expect(parseInbox(null, "me")).toBeUndefined()
})
