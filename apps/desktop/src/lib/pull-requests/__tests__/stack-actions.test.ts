import { describe, expect, it } from "bun:test"

import {
  mergeOutcome,
  mergePath,
  mergeScope,
  numbers,
  rebaseOutcome,
  rebaseScope,
  rebaseStatuses,
  rebaseStepWords,
  runMerge,
  type StepStatus,
} from "@/lib/pull-requests/stack-actions"
import type { StackMember, StackPlan } from "@/models/pull-request-stack"

const sha = (n: number) => String(n).repeat(40).slice(0, 40)

function member(
  number: number,
  parent: number | null,
  more: Partial<StackMember> = {}
): StackMember {
  return {
    url: `https://github.com/acme/app/pull/${number}`,
    number,
    title: `PR ${number}`,
    state: "open",
    headRef: `branch-${number}`,
    headSha: sha(number),
    baseRef: parent === null ? "main" : `branch-${parent}`,
    parent,
    isFork: false,
    canPush: true,
    mergeStatus: "clean",
    canBypass: false,
    mergedBelow: null,
    ...more,
  }
}

function plan(
  members: StackMember[],
  more: Partial<StackPlan> = {}
): StackPlan {
  return {
    repository: "acme/app",
    defaultBranch: "main",
    methods: ["merge", "squash"],
    defaultMethod: "squash",
    canWrite: true,
    members,
    native: null,
    ...more,
  }
}

const url = (number: number) => `https://github.com/acme/app/pull/${number}`

// 1 ← 2 ← 3, and 1 ← 4 beside them.
const branching = plan([
  member(1, null),
  member(2, 1),
  member(4, 1),
  member(3, 2),
])

describe("mergeScope", () => {
  it("merges only the path below the chosen one, base first", () => {
    expect(mergePath(branching, url(3)).map(({ number }) => number)).toEqual([
      1, 2, 3,
    ])
    const scope = mergeScope(branching, url(4))
    expect(scope.steps.map(({ number }) => number)).toEqual([1, 4])
    expect(scope.blocker).toBeNull()
    expect(scope.isNative).toBe(false)
  })

  it("moves every one above the bottom onto the trunk, with the head seen", () => {
    const scope = mergeScope(branching, url(3))
    expect(scope.steps.map(({ base, commit }) => [base, commit])).toEqual([
      [null, sha(1)],
      ["main", sha(2)],
      ["main", sha(3)],
    ])
  })

  it("moves the bottom one off a merged base", () => {
    const stack = plan([
      member(2, null, {
        baseRef: "branch-1",
        mergedBelow: { number: 1, headSha: sha(1), baseRef: "main" },
      }),
      member(3, 2),
    ])
    const scope = mergeScope(stack, url(3))
    expect(scope.trunk).toBe("main")
    expect(scope.steps.map(({ base }) => base)).toEqual(["main", "main"])
  })

  it("never merges a draft, or without write access", () => {
    const drafts = plan([member(1, null), member(2, 1, { state: "draft" })])
    expect(mergeScope(drafts, url(2)).blocker).toBe("#2 is still a draft.")
    expect(mergeScope(drafts, url(1)).blocker).toBeNull()
    const readOnly = plan([member(1, null)], { canWrite: false })
    expect(mergeScope(readOnly, url(1)).blocker).toBe(
      "You can’t merge into acme/app."
    )
  })

  it("merges GitHub’s own stack in one request when it matches", () => {
    const native = {
      number: 3,
      base: "main",
      layers: [
        {
          number: 9,
          headSha: sha(9),
          state: "merged" as const,
          isDraft: false,
        },
        { number: 1, headSha: sha(1), state: "open" as const, isDraft: false },
        { number: 2, headSha: sha(2), state: "open" as const, isDraft: false },
      ],
    }
    const linear = plan([member(1, null), member(2, 1)], { native })
    expect(mergeScope(linear, url(2)).isNative).toBe(true)
    const moved = plan([member(1, null), member(2, 1, { headSha: sha(7) })], {
      native,
    })
    expect(mergeScope(moved, url(2)).blocker).toContain("doesn’t match")
  })
})

describe("runMerge", () => {
  it("stops at the first failure and never tries the ones above it", async () => {
    const tried: number[] = []
    const statuses: [number, StepStatus][] = []
    const result = await runMerge({
      scope: mergeScope(branching, url(3)),
      method: "squash",
      bypass: false,
      mergeOne: async ({ number }) => {
        tried.push(number)
        if (number === 2) {
          throw new Error("The branch has conflicts, so it wasn’t merged.")
        }
      },
      mergeNative: async () => {
        throw new Error("not native")
      },
      onStatus: (number, status) => statuses.push([number, status]),
    })
    expect(tried).toEqual([1, 2])
    expect(result).toEqual({
      merged: [1],
      failed: {
        number: 2,
        message: "The branch has conflicts, so it wasn’t merged.",
      },
      skipped: [3],
      isQueued: false,
    })
    expect(statuses.at(-1)).toEqual([3, "skipped"])
    expect(mergeOutcome(result, "main")).toEqual({
      isError: true,
      title: "Couldn’t merge #2",
      description:
        "#1 was merged. #2: The branch has conflicts, so it wasn’t merged. #3 wasn’t tried.",
    })
  })

  it("says everything landed", async () => {
    const result = await runMerge({
      scope: mergeScope(branching, url(2)),
      method: "merge",
      bypass: false,
      mergeOne: async () => {},
      mergeNative: async () => false,
      onStatus: () => {},
    })
    expect(mergeOutcome(result, "main").description).toBe(
      "#1 and #2 were merged, base first."
    )
  })
})

describe("mergeOutcome", () => {
  it("doesn’t claim nothing was merged when GitHub may still be at it", async () => {
    const message = "GitHub is still merging the stack."
    const result = await runMerge({
      scope: { ...mergeScope(branching, url(2)), isNative: true },
      method: "merge",
      bypass: false,
      mergeOne: async () => {},
      mergeNative: async () => {
        throw new Error(message)
      },
      onStatus: () => {},
    })
    expect(mergeOutcome(result, "main").description).toBe(`#2: ${message}`)
  })
})

describe("rebaseScope", () => {
  it("rebases every branch onto the one below it", () => {
    const scope = rebaseScope(branching)
    expect(scope.steps.map(({ number, onto }) => [number, onto])).toEqual([
      [1, "main"],
      [2, "#1"],
      [4, "#1"],
      [3, "#2"],
    ])
    expect(scope.blocker).toBeNull()
  })

  it("names the merged one it goes past, and the branches it can’t push", () => {
    const stack = plan([
      member(2, null, {
        baseRef: "branch-1",
        mergedBelow: { number: 1, headSha: sha(1), baseRef: "main" },
      }),
      member(3, 2, { canPush: false, isFork: true }),
    ])
    const scope = rebaseScope(stack)
    const [first] = scope.steps
    if (!first) throw new Error("No step")
    expect(rebaseStepWords(first)).toBe(
      "Onto main, past merged #1, then moves onto main"
    )
    expect(scope.blocker).toBe("You can’t push to #3.")
  })

  it("reads a report into each one’s status and a toast", () => {
    const scope = rebaseScope(branching)
    const report = {
      layers: [],
      failure: { number: 2, message: "#2 conflicts with #1 in a.ts." },
    }
    expect([...rebaseStatuses(report, scope.steps).values()]).toEqual([
      "skipped",
      "failed",
      "skipped",
      "skipped",
    ])
    expect(rebaseOutcome(report).isError).toBe(true)
    const done = {
      layers: [
        { number: 1, pushed: true, leftOut: 1, retargeted: "main" },
        { number: 2, pushed: false, leftOut: 0, retargeted: null },
      ],
      failure: null,
    }
    expect(rebaseOutcome(done).description).toBe(
      "Pushed #1. #1 now goes into main. 1 commit was left out, since what’s below already had its changes."
    )
  })
})

it("names pull requests in a sentence", () => {
  expect(numbers([1])).toBe("#1")
  expect(numbers([1, 2, 3])).toBe("#1, #2 and #3")
})
