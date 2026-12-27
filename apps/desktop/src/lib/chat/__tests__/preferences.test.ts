import { expect, test } from "bun:test"

import { migratePreferences, usePreferences } from "@/lib/chat/preferences"

test("new chats start in the main checkout until the person says otherwise", () => {
  expect(usePreferences.getInitialState().newChatsIn).toBe("checkout")
  // The old default was saved like a choice.
  const saved = { newChatsIn: "worktree", followUps: "queue" } as const
  expect(migratePreferences(saved, 3)).toEqual({ followUps: "queue" })
  expect(migratePreferences(saved, 4)).toEqual(saved)
})
