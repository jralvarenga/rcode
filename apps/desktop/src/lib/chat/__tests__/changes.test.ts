import { expect, test } from "bun:test"

import {
  isMixed,
  isWhole,
  joinEdits,
  listEdits,
  numberLines,
} from "@/lib/chat/changes"
import type { FileDiff } from "@/models/agents/session"

function edit(
  path: string,
  change: FileDiff["change"] = "edited",
  lines = ["-a", "+b"]
): FileDiff {
  return {
    path,
    change,
    lines,
    added: 1,
    removed: 1,
    isBinary: false,
    starts: [],
  }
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

test("only edits known in full can be taken back", () => {
  expect(isWhole(edit("a"))).toBe(true)
  expect(isWhole({ ...edit("a"), added: 700 })).toBe(false)
  expect(isWhole({ ...edit("a"), isBinary: true })).toBe(false)
})

test("what a command changed counts over what the tools say", () => {
  const tool = {
    id: "t",
    kind: "edit" as const,
    subject: "a",
    status: "done" as const,
    output: null,
    diffs: [edit("a")],
    parentId: null,
  }
  const parts = [{ type: "tool" as const, id: "t", tool, startedAt: 0 }]
  expect(listEdits({ parts })).toEqual([edit("a")])
  expect(listEdits({ parts, changes: [edit("b")] })).toEqual([edit("b")])
  expect(listEdits({ parts, changes: [] })).toEqual([])
})

test("numbers the lines the way the new file has them", () => {
  const lines = [" a", "-b", "+c", "@@", " d"]
  const numbers = (diff: FileDiff) =>
    numberLines(diff).map(({ number }) => number)
  const diff = { ...edit("a", "edited", lines), starts: [4, 20] }
  expect(numbers(diff)).toEqual([4, undefined, 5, undefined, 20])
  expect(numbers({ ...diff, starts: [] }).some(Boolean)).toBe(false)
  const gone = { ...edit("a", "deleted", ["-a", "-b"]), starts: [1] }
  expect(numbers(gone)).toEqual([1, 2])
})

test("keeps the signs of a new file that was edited afterwards", () => {
  const created = edit("a", "created", ["+a", "+b"])
  expect(isMixed(created)).toBe(false)
  const edited = edit("a", "edited", [" a", "-b", "+c"])
  const [joined] = joinEdits([created, edited], undefined)
  expect(joined && isMixed(joined)).toBe(true)
  expect(isMixed(edit("a", "edited", ["+a"]))).toBe(true)
})
