import { expect, test } from "bun:test"

import { findReview, reviewRequest } from "@/lib/pull-requests/agent-reviews"
import type { ChatTurn, Conversation, Prompt } from "@/models/chat"

const url = "https://github.com/me/app/pull/7"
const review = `${reviewRequest(url)}\nRead it.`

const prompt = (text: string) => ({ id: text, text }) as Prompt
const turn = (text: string, startedAt: number, status: ChatTurn["status"]) =>
  ({ prompt: prompt(text), startedAt, status }) as ChatTurn
const chat = (id: string, extra: Partial<Conversation>): Conversation => ({
  id,
  title: id,
  updatedAt: new Date(0),
  folder: undefined,
  turns: [],
  queue: [],
  requests: [],
  ...extra,
})

test("findReview follows only the reply that reviews", () => {
  const work = turn("Build it", 1, "completed")
  const later = turn("Now what?", 3, "running")
  const find = (extra: Partial<Conversation>) =>
    findReview([chat("a", extra)], url)

  expect(find({ turns: [work] })).toBeUndefined()
  expect(find({ turns: [work, turn(review, 2, "running")] })?.activity).toBe(
    "running"
  )
  expect(find({ turns: [work], queue: [prompt(review)] })?.activity).toBe(
    "running"
  )
  const over = find({ turns: [work, turn(review, 2, "completed"), later] })
  expect(over).toEqual({ chatId: "a", startedAt: 2, status: "completed" })
  // A chat that began with the review goes on with it.
  expect(
    find({ turns: [turn(review, 2, "interrupted"), later] })?.activity
  ).toBe("running")
})

test("findReview takes the latest one, of that pull request only", () => {
  const chats = [
    chat("old", { turns: [turn(review, 1, "completed")] }),
    chat("new", { turns: [turn(review, 2, "failed")] }),
    chat("other", {
      turns: [turn(`${reviewRequest(`${url}1`)}`, 3, "running")],
    }),
  ]
  expect(findReview(chats, url)?.chatId).toBe("new")
})
