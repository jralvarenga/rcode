import { expect, test } from "bun:test"

import { countHidden, joinEdits } from "@/lib/chat/changes"
import type { FileDiff } from "@/models/agents/session"

function edit(
  path: string,
  change: FileDiff["change"] = "edited",
  lines = ["-a", "+b"]
): FileDiff {
  return { path, change, lines, added: 1, removed: 1 }
}

test("joins the edits of a file, however its path is written", () => {
  const files = joinEdits([edit("/w/a"), edit("b"), edit("a")], "/w")
  expect(files.map(({ path }) => path)).toEqual(["a", "b"])
  expect(files[0]).toMatchObject({
    lines: ["-a", "+b", "@@", "-a", "+b"],
    added: 2,
    removed: 2,
  })
})

test("says what became of each file in the end", () => {
  const files = joinEdits(
    [
      edit("new", "created"),
      edit("new"),
      edit("gone"),
      edit("gone", "deleted"),
      edit("temporary", "created"),
      edit("temporary", "deleted"),
      edit("replaced", "deleted"),
      edit("replaced", "created"),
    ],
    undefined
  )
  expect(files.map(({ path, change }) => [path, change])).toEqual([
    ["new", "created"],
    ["gone", "deleted"],
    ["replaced", "edited"],
  ])
})

test("counts the lines that weren't kept", () => {
  expect(countHidden({ ...edit("a"), added: 700 })).toBe(699)
  expect(countHidden(edit("a"))).toBe(0)
})
