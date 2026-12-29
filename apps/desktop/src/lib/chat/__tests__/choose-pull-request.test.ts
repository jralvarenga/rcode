import { expect, test } from "bun:test"

import { choosePullRequest } from "@/lib/chat/pull-request-links"

test("takes a pull request's link, or the chat's own", () => {
  const chat = {
    pullRequests: [
      { url: "https://github.com/me/old/pull/1", isHidden: true },
      { url: "https://github.com/me/app/pull/7" },
    ],
  }
  expect(choosePullRequest(undefined, chat)).toBe(
    "https://github.com/me/app/pull/7"
  )
  expect(
    choosePullRequest("github.com/me/app/pull/9/files", { pullRequests: [] })
  ).toBe("https://github.com/me/app/pull/9")
  expect(() => choosePullRequest("https://evil.example/x", chat)).toThrow(
    "isn't a link"
  )
  expect(() => choosePullRequest(undefined, { pullRequests: [] })).toThrow(
    "no pull request linked"
  )
})
