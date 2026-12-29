import { expect, test } from "bun:test"

import { filterSessions } from "@/lib/session-import/search"
import type { ImportableSession } from "@/models/agents/session-import"

const session = (
  id: string,
  changes: Partial<ImportableSession>
): ImportableSession => ({
  agent: "claude",
  id,
  title: null,
  folder: "/work/app",
  worktree: null,
  branch: null,
  updatedAt: 0,
  chatId: null,
  ...changes,
})

test("finds every word in the title, folder or branch", () => {
  const sessions = [
    session("1", { title: "Fix the build" }),
    session("2", { branch: "fix/login" }),
    session("3", {
      agent: "openai",
      title: "Fix the docs",
      folder: "/work/site",
    }),
  ]
  const ids = (query: string, agent?: "openai") =>
    filterSessions(sessions, query, agent).map(({ id }) => id)
  expect(ids("")).toEqual(["1", "2", "3"])
  expect(ids("FIX app")).toEqual(["1", "2"])
  expect(ids("fix", "openai")).toEqual(["3"])
  expect(ids("nothing")).toEqual([])
})
