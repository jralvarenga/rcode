import { expect, test } from "bun:test"

import { branchName } from "@/lib/worktrees/branch-name"
import { chatsIn, describeStatus } from "@/lib/worktrees/describe"
import { examplePath, locationError } from "@/lib/worktrees/location"
import { draftWorkspace, placeOf } from "@/lib/worktrees/workspace"

test("names a branch after its chat, in whole words", () => {
  expect(branchName("Fix the login, it doesn't work!", "rcode/")).toBe(
    "rcode/fix-the-login-it-doesnt-work"
  )
  expect(branchName("Añade más opciones", "")).toBe("anade-mas-opciones")
  expect(branchName(`${"word ".repeat(20)}`, "")).toHaveLength(39)
  expect(branchName("x".repeat(90), "")).toHaveLength(40)
  // Nothing git could use is left of it.
  expect(branchName("修正", "rcode/")).toMatch(/^rcode\/[0-9a-f]{8}$/)
})

test("takes only whole paths as the location", () => {
  for (const good of ["", "~/trees", "~", "/work/trees", "C:\\trees"]) {
    expect(locationError(good)).toBeUndefined()
  }
  for (const bad of ["trees", "./trees", "~other/trees", "/", "C:\\"]) {
    expect(locationError(bad)).toBeString()
  }
  expect(examplePath("/work/trees/")).toBe("/work/trees/my-app/fix-login")
})

test("a new chat starts in the checkout chosen, or in Settings' one", () => {
  const chosen = { kind: "checkout" } as const
  expect(draftWorkspace("/w", undefined, "worktree")).toEqual({ kind: "new" })
  expect(draftWorkspace("/w", chosen, "worktree")).toEqual(chosen)
  expect(draftWorkspace(undefined, undefined, "worktree")).toEqual(chosen)
  expect(placeOf(chosen)).toEqual({})
  expect(placeOf({ kind: "worktree", path: "/t", branch: "a" })).toEqual({
    worktree: "/t",
    branch: "a",
  })
})

test("finds who works in a checkout, and what is only there", () => {
  const chats = [
    { folder: "/w" },
    { folder: "/w", worktree: "/t" },
    { folder: undefined },
  ]
  expect(chatsIn("/w", chats)).toEqual([{ folder: "/w" }])
  expect(chatsIn("/t", chats)).toHaveLength(1)
  expect(describeStatus({ changed: 2, commits: 1 })).toEqual([
    "2 uncommitted",
    "1 commit",
  ])
  expect(describeStatus({ changed: 0, commits: 0 })).toEqual([])
})
