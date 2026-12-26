import { expect, test } from "bun:test"

import {
  canBeTold,
  conflictsPrompt,
  hasConflicts,
  isNews,
} from "@/lib/pull-requests/conflicts"

const url = "https://github.com/me/app/pull/7"
const pr = {
  url,
  state: "open" as const,
  mergeable: "conflicting",
  headSha: "a1",
  isMine: true,
}

test("only an open one that GitHub says conflicts has conflicts", () => {
  expect(hasConflicts(pr)).toBe(true)
  expect(hasConflicts({ ...pr, state: "draft" })).toBe(true)
  expect(hasConflicts({ ...pr, state: "merged" })).toBe(false)
  expect(hasConflicts({ ...pr, state: "closed" })).toBe(false)
  for (const mergeable of ["unknown", "mergeable", null]) {
    expect(hasConflicts({ ...pr, mergeable })).toBe(false)
  }
})

test("conflicts are said once per commit", () => {
  expect(isNews(pr, {})).toBe(true)
  expect(isNews(pr, { [url]: "a1" })).toBe(false)
  // A push that didn't resolve them.
  expect(isNews({ ...pr, headSha: "b2" }, { [url]: "a1" })).toBe(true)
  const shouted = { ...pr, url: "https://github.com/Me/App/pull/7" }
  expect(isNews(shouted, { [url]: "a1" })).toBe(false)
})

test("nobody's agent is sent to someone else's pull request", () => {
  expect(isNews({ ...pr, isMine: false }, {})).toBe(false)
})

test("a chat is only woken when it's done", () => {
  expect(canBeTold({ status: "completed" })).toBe(true)
  expect(canBeTold({ status: "completed", activity: "watching" })).toBe(true)
  expect(canBeTold({ activity: "running" })).toBe(false)
  expect(canBeTold({ status: "completed", activity: "waiting" })).toBe(false)
  // Stopped by the person, or out of plan: waking it would go on with it.
  expect(canBeTold({ status: "interrupted" })).toBe(false)
  expect(canBeTold({ status: "failed" })).toBe(false)
  expect(canBeTold({ status: "completed", archivedAt: new Date() })).toBe(false)
})

test("the prompt names the pull request and both branches", () => {
  const text = conflictsPrompt({ url, headRef: "feat/a", baseRef: "main" })
  expect(text).toContain(url)
  expect(text).toContain("`feat/a`")
  expect(text).toContain("`main`")
})
