import { expect, test } from "bun:test"

import { withReaction } from "@/lib/issues/reactions"
import type { IssueReaction } from "@/models/issue"

const heart: IssueReaction = { emoji: "heart", count: 2, isMine: false }

test("adding a reaction counts it, in the usual order", () => {
  expect(withReaction([heart], "heart", true)).toEqual([
    { emoji: "heart", count: 3, isMine: true },
  ])
  expect(
    withReaction([heart], "thumbsUp", true).map(({ emoji }) => emoji)
  ).toEqual(["thumbsUp", "heart"])
})

test("taking back the only one removes it", () => {
  const mine: IssueReaction = { emoji: "eyes", count: 1, isMine: true }
  expect(withReaction([mine, heart], "eyes", false)).toEqual([heart])
})

test("doing the same twice changes nothing", () => {
  expect(withReaction([heart], "heart", false)).toEqual([heart])
  const mine = { ...heart, isMine: true }
  expect(withReaction([mine], "heart", true)).toEqual([mine])
})
