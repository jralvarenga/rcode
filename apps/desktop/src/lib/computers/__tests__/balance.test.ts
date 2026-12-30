import { expect, test } from "bun:test"

import { balancedComputer, checkoutLeftHere } from "@/lib/computers/balance"
import type { ComputerCapacity } from "@/models/computer"
import type { GitStatus } from "@/models/git"

const now = 1_000_000

function machine(
  id: string,
  resource: Partial<ComputerCapacity> = {},
  weight = 50
) {
  return {
    id,
    capacity: {
      cpuCount: 8,
      cpuUtilization: 0.25,
      totalMemoryBytes: 32,
      availableMemoryBytes: 16,
      alwaysOn: null,
      ...resource,
    },
    weight,
    receivedAt: now,
  }
}

test("uses free CPU, free memory and preference to pick a computer", () => {
  const fast = machine("fast", { cpuCount: 10, availableMemoryBytes: 20 })
  const slower = machine("slower", {}, 100)
  expect(balancedComputer([fast, slower], now)).toBe("slower")
  expect(balancedComputer([fast, { ...slower, weight: 25 }], now)).toBe("fast")
})

test("uses an often-offline machine only when the others cannot take the chat", () => {
  const portable = machine("portable", { alwaysOn: false, cpuCount: 24 }, 100)
  const steady = machine("steady", { alwaysOn: true }, 25)
  expect(balancedComputer([portable, steady], now)).toBe("steady")
  expect(balancedComputer([portable, { ...steady, weight: 0 }], now)).toBe(
    "portable"
  )
})

test("excludes stale, overloaded and manual-only machines", () => {
  expect(
    balancedComputer(
      [
        { ...machine("stale"), receivedAt: now - 15_001 },
        { ...machine("future"), receivedAt: now + 5_001 },
        machine("cpu", { cpuUtilization: 0.95 }),
        machine("memory", { availableMemoryBytes: 1 }),
        machine("manual", {}, 0),
      ],
      now
    )
  ).toBeUndefined()
})

function checkout(change: Partial<GitStatus> = {}): GitStatus {
  return {
    root: "/work/app",
    branch: "main",
    defaultBranch: "main",
    head: "abc",
    files: [],
    operation: null,
    remote: "origin",
    hasRemote: true,
    host: "github",
    isPublished: true,
    ahead: 0,
    trackingKnown: true,
    behind: 2,
    ...change,
  }
}

test("sends away only a clean default branch with every commit pushed", () => {
  expect(checkoutLeftHere(checkout())).toBeUndefined()
  expect(checkoutLeftHere(checkout({ branch: "feature" }))).toBe(
    "The other computer won’t have the branch feature. It works on its own copy of the project."
  )
  expect(checkoutLeftHere(checkout({ ahead: 1 }))).toContain(
    "1 unpushed commit."
  )
  expect(checkoutLeftHere(checkout({ trackingKnown: false }))).toContain(
    "commits that may not be on the remote"
  )
  expect(checkoutLeftHere(checkout({ isPublished: false }))).toBeDefined()
  expect(
    checkoutLeftHere(
      checkout({
        operation: "rebase",
        files: [{ path: "a", previousPath: null, status: "modified" }],
      })
    )
  ).toBe(
    "The other computer won’t have a rebase in progress and 1 uncommitted file. It works on its own copy of the project."
  )
})

test("keeps a checkout it can't read here", () => {
  expect(checkoutLeftHere(undefined)).toBeDefined()
  expect(checkoutLeftHere(checkout({ branch: null }))).toBeDefined()
  expect(checkoutLeftHere(checkout({ defaultBranch: null }))).toBeDefined()
  expect(checkoutLeftHere(checkout({ trackingKnown: undefined }))).toBeDefined()
})
