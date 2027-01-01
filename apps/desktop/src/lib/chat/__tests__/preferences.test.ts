import { expect, test } from "bun:test"

import {
  DEFAULT_BRANCH_PREFIX,
  migratePreferences,
  usePreferences,
} from "@/lib/chat/preferences"

test("where new chats start isn't chosen until the person chooses", () => {
  // Unchosen, a project's rcode.json can say, else the main checkout.
  expect(usePreferences.getInitialState().newChatsIn).toBeUndefined()
  // The old default was saved like a choice.
  const saved = { newChatsIn: "worktree", followUps: "queue" } as const
  expect(migratePreferences(saved, 3)).toEqual({ followUps: "queue" })
  expect(migratePreferences(saved, 4)).toEqual(saved)
})

test("defaults saved as if chosen stop hiding what rcode.json says", () => {
  const saved = {
    newChatsIn: "checkout",
    worktreeBranchPrefix: DEFAULT_BRANCH_PREFIX,
    followUps: "queue",
  } as const
  expect(migratePreferences(saved, 4)).toEqual({ followUps: "queue" })
  // Real choices stay.
  const chosen = {
    newChatsIn: "worktree",
    worktreeBranchPrefix: "feat/",
  } as const
  expect(migratePreferences(chosen, 4)).toEqual(chosen)
  expect(migratePreferences(saved, 5)).toEqual(saved)
})

test("the sidebar shows one list unless the person chooses by project", () => {
  expect(usePreferences.getInitialState().sidebarChats).toBe("list")
  // The old default was saved like a choice.
  const saved = { sidebarChats: "projects", followUps: "queue" } as const
  expect(migratePreferences(saved, 5)).toEqual({ followUps: "queue" })
  expect(migratePreferences(saved, 6)).toEqual(saved)
})
