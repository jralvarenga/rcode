import { expect, test } from "bun:test"

import { branchName } from "@/lib/worktrees/branch-name"
import { chatsIn, describeStatus, shortList } from "@/lib/worktrees/describe"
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

test("a short list has the latest worktrees and always the one in use", () => {
  const tree = (folder: string, committedAt: number, more = {}) => ({
    path: folder,
    folder,
    branch: folder,
    head: "",
    isMain: false,
    isCurrent: false,
    isLocked: false,
    isMissing: false,
    committedAt,
    subject: null,
    ...more,
  })
  const all = [
    tree("main", 1, { isMain: true }),
    tree("old", 2),
    tree("gone", 9, { isMissing: true }),
    tree("new", 5),
    tree("mid", 4),
    tree("late", 6),
  ]
  const names = (used?: string, limit = 3) =>
    shortList(all, used, limit).map(({ folder }) => folder)
  expect(names()).toEqual(["main", "late", "new", "mid"])
  expect(names("main")).toEqual(names())
  // Choosing one that shows moves nothing.
  expect(names("mid")).toEqual(names())
  expect(names("old")).toEqual(["main", "late", "new", "old"])
  expect(names("old", 9)).toHaveLength(all.length)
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
