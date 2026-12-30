import { expect, test } from "bun:test"

import { issueTimeline, mergeComments } from "@/lib/issues/timeline"
import type { IssueComment, IssueEvent } from "@/models/issue"

const comment = (id: string, at: number): IssueComment => ({
  id,
  at: new Date(at),
  person: null,
  body: id,
  isInternal: false,
  reactions: [],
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

test("older comments go before the latest, each once", () => {
  const latest = [comment("c", 3), comment("d", 4)]
  // Pages can overlap, and what was read first is kept with them.
  const older = [comment("b", 2), comment("c", 3), comment("a", 1)]
  const merged = mergeComments(latest, [...older, comment("b", 2)])
  expect(merged.map(({ id }) => id)).toEqual(["a", "b", "c", "d"])
})

test("a comment deleted since doesn't stay among the latest", () => {
  const merged = mergeComments([comment("a", 1)], [comment("gone", 2)])
  expect(merged.map(({ id }) => id)).toEqual(["a"])
})
