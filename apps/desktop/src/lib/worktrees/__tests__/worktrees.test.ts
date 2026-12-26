import { expect, test } from "bun:test"

import { branchName } from "@/lib/worktrees/branch-name"
import {
  chatsIn,
  checkedOut,
  describeStatus,
  findHolder,
  isInside,
  listRemovable,
  sortWorktrees,
  worktreeName,
} from "@/lib/worktrees/describe"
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
  // Only a new worktree gets a branch of its own.
  expect(placeOf(chosen)).toEqual({})
  expect(placeOf({ kind: "new", base: "dev" })).toEqual({
    newWorktree: { base: "dev", branch: undefined },
  })
  expect(placeOf(undefined)).toEqual({})
  expect(placeOf({ kind: "worktree", path: "/t", branch: "a" })).toEqual({
    worktree: "/t",
    branch: "a",
  })
})

const tree = (folder: string, more = {}) => ({
  path: folder,
  folder,
  branch: folder,
  head: "4f1c2ab990",
  isMain: false,
  isCurrent: false,
  isLocked: false,
  isMissing: false,
  committedAt: 1,
  subject: null,
  ...more,
})

test("lists what can be removed once, without the checkouts that stay", () => {
  const main = tree("/w", { isMain: true, isCurrent: true })
  const shared = [main, tree("/t/a"), tree("/t/b", { committedAt: 2 })]
  // Two folders of one repository, and a project open in a worktree.
  const places = [
    { folder: "/w", worktrees: shared },
    { folder: "/w/docs", worktrees: shared },
    { folder: "/t/c", worktrees: [tree("/t/c", { isCurrent: true })] },
  ]
  const listed = listRemovable(places)
  expect(listed.map(({ folder }) => folder)).toEqual(["/w"])
  expect(listed[0]?.worktrees.map(({ path }) => path)).toEqual(["/t/b", "/t/a"])
})

test("a worktree keeps its name whatever is checked out in it", () => {
  const billing = tree("/trees/app/billing", { branch: "feat/a" })
  expect(worktreeName(billing)).toBe("billing")
  expect(worktreeName(tree(billing.path, { branch: "fix/b" }))).toBe("billing")
  expect(checkedOut(billing)).toBe("feat/a")
  expect(checkedOut({ ...billing, branch: null })).toBe("Commit 4f1c2ab")
})

test("lists the main checkout, then the latest, and missing ones last", () => {
  const all = [
    tree("old", { committedAt: 2 }),
    tree("gone", { committedAt: 9, isMissing: true }),
    tree("new", { committedAt: 5 }),
    tree("main", { isMain: true }),
  ]
  expect(sortWorktrees(all).map(({ path }) => path)).toEqual([
    "main",
    "new",
    "old",
    "gone",
  ])
})

test("finds the other worktree that has a branch", () => {
  const all = [tree("/w", { branch: "main" }), tree("/t", { branch: "a" })]
  expect(findHolder(all, "a", "/w")?.path).toBe("/t")
  expect(findHolder(all, "a", "/t")).toBeUndefined()
  expect(findHolder(all, "free", "/w")).toBeUndefined()
  // A new worktree can't have any that is taken.
  expect(findHolder(all, "main", undefined)?.path).toBe("/w")
})

test("tells a folder inside a worktree from one beside it", () => {
  expect(isInside("/t/a", "/t/a")).toBe(true)
  expect(isInside("/t/a/web", "/t/a")).toBe(true)
  expect(isInside("/t/a-2", "/t/a")).toBe(false)
  expect(isInside(undefined, "/t/a")).toBe(false)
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
