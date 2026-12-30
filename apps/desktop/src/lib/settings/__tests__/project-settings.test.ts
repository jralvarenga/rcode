import { expect, test } from "bun:test"

import { mergeProjectSettings } from "@/lib/settings/project-settings"

test("an entry from an rcode without settings never takes them away", () => {
  const mine = { followUps: "queue", access: "full" } as const
  const merged = mergeProjectSettings({
    mine,
    last: undefined,
    hasLink: true,
    theirs: undefined,
  })
  expect(merged.settings).toEqual(mine)
  // Access stays here.
  expect(merged.entry).toEqual({ followUps: "queue" })
})

test("access is never synced, either way", () => {
  const merged = mergeProjectSettings({
    mine: { access: "ask" },
    last: {},
    hasLink: true,
    theirs: { access: "full" },
  })
  expect(merged.settings).toEqual({ access: "ask" })
  expect(merged.entry).toEqual({})
})

test("what changed here since the last sync wins, the rest comes from there", () => {
  const merged = mergeProjectSettings({
    mine: { followUps: "queue", settleOnMerge: true },
    last: { followUps: "steer", settleOnMerge: true },
    hasLink: true,
    theirs: {
      followUps: "steer",
      settleOnMerge: false,
      newChatsIn: "worktree",
    },
  })
  expect(merged.settings).toEqual({
    followUps: "queue",
    settleOnMerge: false,
    newChatsIn: "worktree",
  })
  expect(merged.entry).toEqual({
    followUps: "queue",
    settleOnMerge: false,
    newChatsIn: "worktree",
  })
})

test("one taken back on another computer goes here too", () => {
  const merged = mergeProjectSettings({
    mine: { followUps: "queue" },
    last: { followUps: "queue" },
    hasLink: true,
    theirs: {},
  })
  expect(merged.settings).toBeUndefined()
  expect(merged.entry).toEqual({})
})

test("a value or key from a newer rcode stays in the file", () => {
  const merged = mergeProjectSettings({
    mine: { followUps: "queue" },
    last: { followUps: "queue", settleAfterDays: "soon" },
    hasLink: true,
    theirs: { followUps: "queue", settleAfterDays: "soon", later: 1 },
  })
  expect(merged.settings).toEqual({ followUps: "queue" })
  expect(merged.entry).toEqual({
    followUps: "queue",
    settleAfterDays: "soon",
    later: 1,
  })
})

test("before the first sync, this computer's settings join the file's", () => {
  const merged = mergeProjectSettings({
    mine: { followUps: "queue", resolveConflicts: false },
    last: undefined,
    hasLink: false,
    theirs: { resolveConflicts: true },
  })
  expect(merged.settings).toEqual({
    followUps: "queue",
    resolveConflicts: true,
  })
})
