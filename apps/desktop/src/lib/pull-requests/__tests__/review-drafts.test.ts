import { expect, test } from "bun:test"
import { parsePatchFiles } from "@pierre/diffs"

import {
  addPending,
  anchorComment,
  changeReview,
  followPush,
  type PendingComment,
  readReview,
  removePending,
} from "@/lib/pull-requests/review-drafts"

const URL = "https://github.com/a/b/pull/1"

function parse(patch: string) {
  const file = parsePatchFiles(patch)[0]?.files[0]
  if (!file) throw new Error("No file")
  return file
}

const header = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n"
const first = parse(`${header}@@ -1,2 +1,3 @@
 one
-two
+2
+3
@@ -20,1 +21,2 @@
 twenty
+more
`)
const pushed = parse(`${header}@@ -1,2 +1,5 @@
+top
+top
 one
-two
+2
+3
`)

function pend(start: number, end: number, isRanged = true): PendingComment {
  const anchor = anchorComment(first, { start, end }, isRanged)
  if (!anchor) throw new Error("No anchor")
  return { ...anchor, id: `${start}`, body: "Why?", commit: "old" }
}

test("a comment is anchored by its first and last lines", () => {
  expect(pend(1, 3)).toMatchObject({
    path: "a.ts",
    oldPath: undefined,
    start: { kind: "removed", old: 2, new: 2 },
    end: { kind: "added", old: 3, new: 3 },
  })
  expect(pend(2, 2).start).toBeUndefined()
})

test("where several lines can't be commented on, the last one is", () => {
  const last = { start: undefined, end: { kind: "added", new: 3 } }
  expect(pend(1, 3, false)).toMatchObject(last)
  // Hosts refuse a comment over two parts of the diff.
  expect(pend(3, 5)).toMatchObject({
    start: undefined,
    end: { kind: "added", new: 22 },
  })
})

test("a push moves comments along, except ones whose lines are gone", () => {
  const files = new Map([["a.ts", pushed]])
  const [kept, gone] = followPush([pend(2, 3), pend(5, 5)], files, "new")
  expect(kept).toMatchObject({
    commit: "new",
    start: { kind: "added", new: 4 },
    end: { kind: "added", new: 5 },
  })
  expect(gone?.commit).toBe("old")
})

test("a review keeps its comments until they're removed", () => {
  addPending(URL, pend(2, 2))
  changeReview(URL, { body: "Hi" })
  addPending(URL, pend(3, 3))
  removePending(URL, ["2"])
  expect(readReview(URL)).toMatchObject({ body: "Hi", comments: [{ id: "3" }] })
  removePending(URL, ["3"])
  changeReview(URL, { body: "" })
  expect(readReview(URL)).toEqual({
    body: "",
    verdict: "comment",
    comments: [],
  })
})
