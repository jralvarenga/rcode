import { expect, test } from "bun:test"

import { parseInboxes, serializeInboxes } from "@/lib/pull-requests/kept-inbox"

const pr = {
  host: "github" as const,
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
const inbox = {
  login: "me",
  notice: null,
  review: [pr],
  mine: [],
  assigned: [],
  watching: [],
  closed: [],
}
const github = "github:github.com:me"
const gitlab = "gitlab:gitlab.com:gitlab.com"
const gitlabInbox = {
  ...inbox,
  notice: null,
  review: [
    {
      ...pr,
      host: "gitlab" as const,
      url: "https://gitlab.com/me/app/-/merge_requests/1",
      additions: null,
      deletions: null,
      changedFiles: null,
    },
  ],
}
const kept = {
  [github]: { readAt: 5, inbox },
  [gitlab]: { readAt: 6, inbox: gitlabInbox },
}

test("each account's list comes back the same, dates included", () => {
  expect(parseInboxes(serializeInboxes(kept, github))).toEqual(kept)
})

test("lists too long are kept without their descriptions", () => {
  const whole = serializeInboxes(kept, github)
  const short = serializeInboxes(kept, github, whole.length - 1)
  const found = parseInboxes(short)
  expect(found[github]?.inbox.review).toEqual([{ ...pr, body: null }])
  expect(found[gitlab]?.inbox.review[0]?.body).toBeNull()
})

test("past that, only the account just read is kept", () => {
  const whole = serializeInboxes(kept, github)
  const found = parseInboxes(serializeInboxes(kept, gitlab, whole.length / 3))
  expect(Object.keys(found)).toEqual([gitlab])
})

test("a list kept by an older rcode is GitHub's account's", () => {
  const { notice: _, ...old } = inbox
  const legacy = JSON.stringify({
    account: "me",
    readAt: 5,
    inbox: { ...old, review: [{ ...pr, host: undefined }] },
  })
  const found = parseInboxes(legacy)
  expect(Object.keys(found)).toEqual([github])
  expect(found[github]?.inbox.review[0]?.host).toBe("github")
  expect(found[github]?.inbox.notice).toBeNull()
})

test("a broken list, or one entry of it, is dropped alone", () => {
  expect(parseInboxes("{")).toEqual({})
  expect(parseInboxes('{"account":"me"}')).toEqual({})
  expect(parseInboxes(null)).toEqual({})
  const mixed = JSON.stringify({
    accounts: { [github]: { readAt: 5, inbox }, broken: { readAt: "x" } },
  })
  expect(Object.keys(parseInboxes(mixed))).toEqual([github])
})
