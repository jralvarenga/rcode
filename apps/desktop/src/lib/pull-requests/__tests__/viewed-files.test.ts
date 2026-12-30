import { expect, test } from "bun:test"
import type { FileDiffMetadata } from "@pierre/diffs"

import {
  countViewed,
  fileRevision,
  keepViewed,
  useLocalViewed,
  viewedState,
} from "@/lib/pull-requests/viewed-files"

const base = {
  host: undefined,
  pressed: undefined,
  kept: undefined,
  revision: undefined,
  isOnHost: true,
}

test("a host's answer says how a file stands, until the person presses", () => {
  expect(viewedState({ ...base, host: "viewed" })).toBe("viewed")
  expect(viewedState({ ...base, host: "dismissed" })).toBe("changed")
  expect(viewedState({ ...base, host: "unviewed" })).toBe("unviewed")
  expect(viewedState({ ...base, host: null })).toBe("unviewed")
  expect(viewedState({ ...base, host: "viewed", pressed: false })).toBe(
    "unviewed"
  )
  expect(viewedState({ ...base, host: "dismissed", pressed: true })).toBe(
    "viewed"
  )
})

test("rcode's own record shows a file that changed since as changed", () => {
  const local = { ...base, isOnHost: false }
  expect(viewedState({ ...local })).toBe("unviewed")
  expect(viewedState({ ...local, kept: "a..b", revision: "a..b" })).toBe(
    "viewed"
  )
  expect(viewedState({ ...local, kept: "a..b", revision: "a..c" })).toBe(
    "changed"
  )
  // Before the diff is read, it counts as it was.
  expect(viewedState({ ...local, kept: "a..b" })).toBe("viewed")
  // A host's field never counts where rcode keeps them.
  expect(viewedState({ ...local, host: "viewed" })).toBe("unviewed")
})

test("a file the host didn't list stands as rcode kept it", () => {
  const unlisted = { ...base, revision: "a..b" }
  expect(viewedState(unlisted)).toBe("unviewed")
  expect(viewedState({ ...unlisted, kept: "a..b" })).toBe("viewed")
  expect(viewedState({ ...unlisted, kept: "a..a" })).toBe("changed")
})

test("a file's version is its blobs, or its hunks without them", () => {
  const file = (more: Partial<FileDiffMetadata>) =>
    ({ type: "change", hunks: [], ...more }) as unknown as FileDiffMetadata
  expect(fileRevision(file({ prevObjectId: "a1", newObjectId: "b2" }))).toBe(
    "a1..b2"
  )
  const hunk = {
    deletionStart: 3,
    deletionLines: 1,
    additionStart: 3,
    additionLines: 2,
  }
  const plain = fileRevision(file({ hunks: [hunk] as never }))
  expect(plain).toBe("change:3,1,3,2")
  expect(
    fileRevision(file({ hunks: [{ ...hunk, additionLines: 3 }] as never }))
  ).not.toBe(plain)
})

test("counts the viewed files, not the changed ones", () => {
  const states = new Map([
    ["a", "viewed"],
    ["b", "changed"],
    ["c", "unviewed"],
    ["d", "viewed"],
  ] as const)
  expect(countViewed(states)).toEqual({ viewed: 2, total: 4 })
  expect(countViewed(new Map())).toEqual({ viewed: 0, total: 0 })
})

test("keeps viewed files by pull request, and forgets them", () => {
  const url = "https://gitlab.com/a/b/-/merge_requests/1"
  keepViewed(url, "x.ts", "r1")
  keepViewed(url, "y.ts", "r2")
  expect(useLocalViewed.getState().files[url]).toEqual({
    "x.ts": "r1",
    "y.ts": "r2",
  })
  keepViewed(url, "x.ts", undefined)
  keepViewed(url, "y.ts", undefined)
  expect(useLocalViewed.getState().files[url]).toBeUndefined()
})
