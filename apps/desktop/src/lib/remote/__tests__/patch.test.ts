import { expect, test } from "bun:test"

import { toPatch } from "@/lib/remote/patch"
import type { FileDiff } from "@/models/agents/session"

const edited: FileDiff = {
  path: "src/a.ts",
  change: "edited",
  lines: [" one", "-two", "+2", "+2b", "@@", " nine", "-ten"],
  starts: [1, 10],
  added: 2,
  removed: 2,
  isBinary: false,
}

test("counts the lines of an edit in both files", () => {
  expect(toPatch(edited).split("\n")).toEqual([
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,2 +1,3 @@",
    " one",
    "-two",
    "+2",
    "+2b",
    "@@ -9,2 +10,1 @@",
    " nine",
    "-ten",
    "",
  ])
})

test("writes created and deleted files as git does", () => {
  const created = { ...edited, change: "created" as const, starts: [1] }
  expect(toPatch({ ...created, lines: ["+one"] })).toBe(
    "--- /dev/null\n+++ b/src/a.ts\n@@ -0,0 +1,1 @@\n+one\n"
  )
  const deleted = { ...edited, change: "deleted" as const, starts: [1] }
  expect(toPatch({ ...deleted, lines: ["-one"] })).toBe(
    "--- a/src/a.ts\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-one\n"
  )
})
