import { expect, test } from "bun:test"

import { issueTimeline } from "@/lib/issues/timeline"
import type { IssueComment, IssueEvent } from "@/models/issue"

const comment = (id: string, at: number): IssueComment => ({
  id,
  at: new Date(at),
  person: null,
  body: id,
  isInternal: false,
})
const event = (id: string, at: number): IssueEvent => ({
  id,
  at: new Date(at),
  kind: "closed",
  person: null,
  detail: null,
  url: null,
})
const ids = (...args: Parameters<typeof issueTimeline>) =>
  issueTimeline(...args).map(({ entry }) => entry.id)

test("comments and events go on one line, oldest first", () => {
  const issue = {
    comments: [comment("b", 2), comment("d", 4)],
    events: [event("a", 1), event("c", 3)],
    hasOlderComments: false,
  }
  expect(ids(issue)).toEqual(["a", "b", "c", "d"])
})

test("what happened before comments that weren't read is left out", () => {
  const issue = {
    comments: [comment("b", 2)],
    events: [event("a", 1), event("c", 3)],
    hasOlderComments: true,
  }
  expect(ids(issue)).toEqual(["b", "c"])
})
