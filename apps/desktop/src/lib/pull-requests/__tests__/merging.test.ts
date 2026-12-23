import { expect, test } from "bun:test"

import {
  canBypass,
  mergeConditions,
  mergeReadiness,
} from "@/lib/pull-requests/merging"
import type { PullRequestDetail } from "@/models/pull-request"

function pullRequest(
  { merging, ...more }: Record<string, unknown> = {},
  checks: [status: string, isRequired: boolean][] = []
): PullRequestDetail {
  return {
    state: "open",
    reviewDecision: null,
    mergeable: "mergeable",
    baseRef: "main",
    reviewers: [],
    checks: checks.map(([status, isRequired]) => ({ status, isRequired })),
    ...more,
    merging: {
      status: "clean",
      requiredApprovals: 0,
      canBypass: true,
      ...(merging as object),
    },
  } as unknown as PullRequestDetail
}

const labels = (pr: PullRequestDetail) =>
  mergeConditions(pr).map(({ label }) => label)

test("a clean one is ready, with optional checks failing or not", () => {
  expect(mergeReadiness(pullRequest())).toBe("ready")
  const unstable = pullRequest({ merging: { status: "unstable" } }, [
    ["failed", false],
  ])
  expect(mergeReadiness(unstable)).toBe("ready")
  expect(labels(unstable)).toContain("1 optional check failed")
  expect(canBypass(unstable)).toBe(false)
})

test("says each condition that isn't met", () => {
  const pr = pullRequest(
    {
      reviewDecision: "review_required",
      mergeable: "conflicting",
      reviewers: [{ state: "approved" }],
      merging: { status: "dirty", requiredApprovals: 2 },
    },
    [["running", true]]
  )
  expect(labels(pr)).toEqual([
    "Requires 1 more approval",
    "Branch has conflicts",
    "0/1 required check passed",
  ])
  expect(mergeReadiness(pr)).toBe("blocked")
  // No right gets past a conflict.
  expect(canBypass(pr)).toBe(false)
})

test("asks for the approvals of a ruleset GitHub gives no decision on", () => {
  const merging = { status: "blocked", requiredApprovals: 1 }
  expect(labels(pullRequest({ merging }))).toEqual([
    "Requires 1 more approval",
    "No conflicts",
  ])
  const reviewers = [{ state: "approved" }]
  expect(labels(pullRequest({ merging, reviewers }))[0]).toBe("Approved")
})

test("waits while only checks are left, and an admin can go past them", () => {
  const pr = pullRequest({ merging: { status: "blocked" } }, [
    ["queued", true],
    ["passed", true],
  ])
  expect(mergeReadiness(pr)).toBe("waiting")
  expect(canBypass(pr)).toBe(true)
  expect(mergeReadiness(pullRequest({ merging: { status: "unknown" } }))).toBe(
    "waiting"
  )
})

test("a block GitHub doesn't explain, and a draft, are still blocked", () => {
  const blocked = pullRequest({ merging: { status: "blocked" } })
  expect(labels(blocked)).toContain("A rule of the branch blocks it")
  expect(mergeReadiness(blocked)).toBe("blocked")
  expect(mergeReadiness(pullRequest({ state: "draft" }))).toBe("blocked")
})
