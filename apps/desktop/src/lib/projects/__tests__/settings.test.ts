import { expect, test } from "bun:test"

import { builtInSettings, resolveSettings } from "@/lib/projects/settings"

test("each setting comes from the project, this computer, rcode.json, then the default", () => {
  const { values, sources } = resolveSettings({
    overrides: { followUps: "queue", newChatsIn: "worktree" },
    computer: { followUps: "steer", newChatsIn: "checkout", access: "edits" },
    file: { newChatsIn: "checkout", branchPrefix: "feat/" },
  })
  expect(values.followUps).toBe("queue")
  expect(sources.followUps).toBe("project")
  expect(values.newChatsIn).toBe("worktree")
  expect(values.access).toBe("edits")
  expect(sources.access).toBe("computer")
  // This computer has no prefix of its own, so the file's counts.
  expect(values.worktreeBranchPrefix).toBe("feat/")
  expect(sources.worktreeBranchPrefix).toBe("file")
  expect(values.settleOnMerge).toBe(true)
  expect(sources.settleOnMerge).toBe("default")
})

test("this computer's choice goes before rcode.json", () => {
  const { values, sources } = resolveSettings({
    overrides: undefined,
    computer: { newChatsIn: "checkout" },
    file: { newChatsIn: "worktree" },
  })
  expect(values.newChatsIn).toBe("checkout")
  expect(sources.newChatsIn).toBe("computer")
})

test("rcode.json can't choose access, even when it says so", () => {
  const file = { access: "full", newChatsIn: "worktree" } as never
  const { values, sources } = resolveSettings({
    overrides: undefined,
    computer: {},
    file,
  })
  expect(values.access).toBe(builtInSettings.access)
  expect(sources.access).toBe("default")
})

test("never settling is a choice, not a missing one", () => {
  const { values, sources } = resolveSettings({
    overrides: { settleAfterDays: null },
    computer: { settleAfterDays: 7 },
    file: undefined,
  })
  expect(values.settleAfterDays).toBeNull()
  expect(sources.settleAfterDays).toBe("project")
})
