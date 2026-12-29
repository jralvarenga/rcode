import { expect, test } from "bun:test"

import { planGitActions } from "@/lib/git/actions"
import { planQuickAction } from "@/lib/git/quick-action"
import type { GitStatus } from "@/models/git"

const file = { path: "a.ts", previousPath: null, status: "modified" } as const

function plan(
  overrides: Partial<GitStatus> = {},
  { isAgentWorking = false, openPullRequestUrl = "" } = {}
) {
  const status: GitStatus = {
    root: "/repo",
    branch: "feat",
    defaultBranch: "main",
    head: "abc",
    files: [],
    operation: null,
    remote: "origin",
    hasRemote: true,
    host: "github",
    isPublished: false,
    ahead: 0,
    behind: 0,
    ...overrides,
  }
  return planQuickAction(
    status,
    planGitActions({
      status,
      isAgentWorking,
      openPullRequestUrl: openPullRequestUrl || undefined,
    })
  )
}

test("uncommitted files go all the way to a pull request", () => {
  expect(plan({ files: [file] })).toEqual({
    steps: ["commit", "push", "pullRequest"],
    label: "Commit, push and create PR",
    needsApproval: false,
  })
  expect(plan({ files: [file], host: "gitlab" })?.label).toBe(
    "Commit, push and create MR"
  )
})

test("a branch with an open pull request stops at the push", () => {
  const url = "https://github.com/me/app/pull/1"
  const action = plan({ files: [file] }, { openPullRequestUrl: url })
  expect(action?.steps).toEqual(["commit", "push"])
  expect(action?.needsApproval).toBe(false)
})

test("the default branch stops at the push and asks first", () => {
  const action = plan({ files: [file], branch: "main", isPublished: true })
  expect(action?.steps).toEqual(["commit", "push"])
  expect(action?.needsApproval).toBe(true)
})

test("a host without pull requests in rcode stops at the push", () => {
  expect(plan({ files: [file], host: null })?.steps).toEqual(["commit", "push"])
})

test("commits that aren't pushed are pushed and get a pull request", () => {
  expect(plan({ ahead: 2 })?.steps).toEqual(["push", "pullRequest"])
})

test("nothing is offered when one step or none is left", () => {
  expect(plan({ isPublished: true })).toBeUndefined()
  expect(plan({ ahead: 1, branch: "main" })).toBeUndefined()
})

test("nothing is offered when a step would be refused", () => {
  const files = [file]
  expect(plan({ files }, { isAgentWorking: true })).toBeUndefined()
  expect(plan({ files, isPublished: true, behind: 1 })).toBeUndefined()
  expect(plan({ files, operation: "merge" })).toBeUndefined()
  expect(plan({ files, branch: null })).toBeUndefined()
  // It might be the default branch, which it can't ask about then.
  expect(
    plan({ files, branch: "develop", defaultBranch: null })
  ).toBeUndefined()
  expect(plan({ ahead: 1, defaultBranch: null })).toBeUndefined()
  expect(
    plan({ files, hasRemote: false, remote: null, host: null })
  ).toBeUndefined()
})
