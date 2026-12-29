import { expect, test } from "bun:test"
import { parsePatchFiles } from "@pierre/diffs"

import {
  diffLines,
  fileLines,
  findQuoted,
  labelLines,
  pickLines,
  quoteLines,
} from "@/lib/line-comments/lines"

const patch = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,4 @@
 one
-two
+2
+two and a half
 three
@@ -10,2 +11,2 @@
 ten
-eleven
+11
`

function parse(text: string) {
  const file = parsePatchFiles(text)[0]?.files[0]
  if (!file) throw new Error("No file")
  return diffLines(file)
}

test("lines know their number in each version and their part", () => {
  expect(parse(patch)).toEqual([
    { mark: " ", text: "one", old: 1, new: 1, part: 0 },
    { mark: "-", text: "two", old: 2, new: 2, part: 0 },
    { mark: "+", text: "2", old: 3, new: 2, part: 0 },
    { mark: "+", text: "two and a half", old: 3, new: 3, part: 0 },
    { mark: " ", text: "three", old: 3, new: 4, part: 0 },
    { mark: " ", text: "ten", old: 10, new: 11, part: 1 },
    { mark: "-", text: "eleven", old: 11, new: 12, part: 1 },
    { mark: "+", text: "11", old: 12, new: 12, part: 1 },
  ])
})

test("a selection dragged up is the same as one dragged down", () => {
  const lines = parse(patch)
  const down = {
    start: 2,
    side: "deletions",
    end: 3,
    endSide: "additions",
  } as const
  const up = {
    start: 3,
    side: "additions",
    end: 2,
    endSide: "deletions",
  } as const
  expect(pickLines(lines, down)).toEqual({ start: 1, end: 3 })
  expect(pickLines(lines, up)).toEqual({ start: 1, end: 3 })
  expect(
    pickLines(lines, { start: 90, side: "additions", end: 90 })
  ).toBeUndefined()
})

test("labels say which lines, with a sign when all share it", () => {
  const lines = parse(patch)
  expect(labelLines(lines, { start: 2, end: 3 })).toBe("+2 to +3")
  expect(labelLines(lines, { start: 1, end: 1 })).toBe("-2")
  expect(labelLines(lines, { start: 0, end: 4 })).toBe("1 to 4")
  expect(labelLines(fileLines("a\nb\n"), { start: 1, end: 1 })).toBe("L2")
})

test("a quote has a header for each part of the diff", () => {
  expect(quoteLines(parse(patch), { start: 4, end: 7 })).toBe(
    "@@ -3,1 +4,1 @@\n three\n@@ -10,2 +11,2 @@\n ten\n-eleven\n+11"
  )
  expect(quoteLines(fileLines("a\nb"), { start: 0, end: 1 })).toBe("a\nb")
})

test("quoted lines are found where they moved, the nearest ones first", () => {
  const before = fileLines("x\nsame\ny\nsame")
  const quote = quoteLines(before, { start: 3, end: 3 })
  const comment = { quote, index: 3, language: "ts" }
  const after = fileLines("new\nx\nsame\ny\nsame")
  expect(findQuoted(after, comment)).toEqual({ start: 4, end: 4 })
  expect(findQuoted(fileLines("x\ny"), comment)).toBeUndefined()
  // A quote out of a diff isn't about the file.
  expect(findQuoted(after, { ...comment, language: "diff" })).toBeUndefined()
})
