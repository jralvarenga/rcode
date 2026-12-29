import { expect, test } from "bun:test"

import {
  describeUncommitted,
  planGitActions,
  pullRequestText,
  uniqueBranch,
} from "@/lib/git/actions"
import type { GitStatus } from "@/models/git"

function status(overrides: Partial<GitStatus> = {}): GitStatus {
  return {
    root: "/repo",
    branch: "feat",
    defaultBranch: "main",
    head: "abc",
    files: [],
    operation: null,
    remote: "origin",
    hasRemote: true,
    host: "github",
    isPublished: true,
    ahead: 0,
    behind: 0,
    ...overrides,
  }
}

const file = { path: "a.ts", previousPath: null, status: "modified" } as const

test("uncommitted files make Commit the next step", () => {
  const plan = planGitActions({
    status: status({ files: [file], ahead: 2 }),
    isAgentWorking: false,
  })
  expect(plan.next).toBe("commit")
  expect(plan.commit.isEnabled).toBe(true)
  expect(plan.push.isEnabled).toBe(true)
})

test("unpushed commits make Push the next step", () => {
  const plan = planGitActions({
    status: status({ ahead: 1 }),
    isAgentWorking: false,
  })
  expect(plan.next).toBe("push")
  expect(plan.commit).toEqual({
    isEnabled: false,
    reason: "There’s nothing to commit.",
  })
  expect(plan.pullRequest.pushesFirst).toBe(true)
})

test("a pushed branch without a pull request makes Create PR the next step", () => {
  const plan = planGitActions({ status: status(), isAgentWorking: false })
  expect(plan.next).toBe("pullRequest")
  expect(plan.push.reason).toBe("Everything is pushed.")
  expect(plan.pullRequest.pushesFirst).toBe(false)
})

test("an open pull request turns Create PR into View PR and leaves no next step", () => {
  const plan = planGitActions({
    status: status(),
    isAgentWorking: false,
    openPullRequestUrl: "https://github.com/me/app/pull/1",
  })
  expect(plan.pullRequest.openUrl).toBe("https://github.com/me/app/pull/1")
  expect(plan.pullRequest.isEnabled).toBe(true)
  expect(plan.next).toBeUndefined()
})

test("an agent at work turns Commit off, with the reason", () => {
  const plan = planGitActions({
    status: status({ files: [file] }),
    isAgentWorking: true,
  })
  expect(plan.commit.isEnabled).toBe(false)
  expect(plan.commit.reason).toContain("agent is working")
  expect(plan.next).toBe("pullRequest")
})

test("conflicts, a rebase and a detached head turn Commit off", () => {
  const conflicted = { ...file, status: "conflicted" } as const
  for (const overrides of [
    { files: [conflicted] },
    { files: [file], operation: "rebase" as const },
    { files: [file], branch: null },
  ]) {
    const plan = planGitActions({
      status: status(overrides),
      isAgentWorking: false,
    })
    expect(plan.commit.isEnabled).toBe(false)
  }
})

test("commits on the default branch get a pull request from a new branch", () => {
  const onMain = status({ branch: "main", ahead: 1 })
  const plan = planGitActions({ status: onMain, isAgentWorking: false })
  expect(plan.push.needsApproval).toBe(true)
  expect(plan.pullRequest).toMatchObject({
    isEnabled: true,
    needsBranch: true,
    pushesFirst: true,
  })
  const working = planGitActions({ status: onMain, isAgentWorking: true })
  expect(working.pullRequest.isEnabled).toBe(false)
})

test("the default branch without new commits can't have a pull request", () => {
  const plan = planGitActions({
    status: status({ branch: "main" }),
    isAgentWorking: false,
  })
  expect(plan.pullRequest.isEnabled).toBe(false)
  expect(plan.pullRequest.reason).toContain("default branch")
})

test("a branch the remote moved past can't be pushed", () => {
  const plan = planGitActions({
    status: status({ ahead: 1, behind: 2 }),
    isAgentWorking: false,
  })
  expect(plan.push.isEnabled).toBe(false)
  expect(plan.pullRequest.isEnabled).toBe(false)
  expect(plan.next).toBeUndefined()
})

test("a new branch without its own commits has nothing to push or open", () => {
  const plan = planGitActions({
    status: status({ isPublished: false, ahead: 0 }),
    isAgentWorking: false,
  })
  expect(plan.push.isEnabled).toBe(false)
  expect(plan.pullRequest.isEnabled).toBe(false)
})

test("without a remote or a known host there is no pull request", () => {
  const noRemote = planGitActions({
    status: status({ hasRemote: false, remote: null, host: null }),
    isAgentWorking: false,
  })
  expect(noRemote.push.isEnabled).toBe(false)
  expect(noRemote.pullRequest.isEnabled).toBe(false)
  const unknown = planGitActions({
    status: status({ host: null }),
    isAgentWorking: false,
  })
  expect(unknown.pullRequest.isEnabled).toBe(false)
})

test("GitLab calls it a merge request", () => {
  const plan = planGitActions({
    status: status({ host: "gitlab" }),
    isAgentWorking: false,
  })
  expect(plan.noun).toBe("MR")
})

test("one commit gives its own subject and body", () => {
  expect(
    pullRequestText([{ subject: "Fix login", body: "Why." }], "Chat")
  ).toEqual({ title: "Fix login", body: "Why." })
})

test("several commits give the chat's title and their subjects, oldest first", () => {
  const commits = [
    { subject: "Second", body: "" },
    { subject: "First", body: "x" },
  ]
  expect(pullRequestText(commits, "Fix the login")).toEqual({
    title: "Fix the login",
    body: "- First\n- Second",
  })
  expect(pullRequestText(commits, " ").title).toBe("First")
  expect(pullRequestText([], "Chat")).toEqual({ title: "Chat", body: "" })
})

test("a taken branch name gets a number", () => {
  expect(uniqueBranch("fix", [])).toBe("fix")
  expect(uniqueBranch("fix", ["fix", "fix-2"])).toBe("fix-3")
})

test("says how many files stay out", () => {
  expect(describeUncommitted(0)).toBeUndefined()
  expect(describeUncommitted(1)).toContain("1 file")
  expect(describeUncommitted(3)).toContain("3 files")
})

test("without a remote, Publish comes after the commit", () => {
  const local = { hasRemote: false, remote: null, host: null } as const
  const dirty = planGitActions({
    status: status({ ...local, files: [file] }),
    isAgentWorking: false,
  })
  expect(dirty.next).toBe("commit")
  expect(dirty.publish.isEnabled).toBe(true)
  const clean = planGitActions({ status: status(local), isAgentWorking: false })
  expect(clean.next).toBe("publish")
  const detached = planGitActions({
    status: status({ ...local, branch: null }),
    isAgentWorking: false,
  })
  expect(detached.publish.isEnabled).toBe(false)
})
