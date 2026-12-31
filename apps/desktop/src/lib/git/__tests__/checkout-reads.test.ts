import { expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"

// The query client listens to the window.
Object.assign(globalThis, { window: globalThis })
const { checkoutChange, checkoutReader } = await import(
  "@/lib/git/checkout-reads"
)

function tool(
  kind: "edit" | "command" | "read",
  status: "running" | "done" | "failed"
): SessionEvent {
  return {
    type: "tool",
    tool: {
      id: "t",
      kind,
      subject: "x",
      status,
      output: null,
      diffs: [],
      parentId: null,
    },
  }
}

const ended = { type: "turnEnded", outcome: "completed" } as SessionEvent
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test("a reply that ended reads at once, finished edits and commands soon", () => {
  expect(checkoutChange([ended])).toBe("now")
  expect(checkoutChange([tool("edit", "done")])).toBe("soon")
  expect(checkoutChange([tool("command", "failed")])).toBe("soon")
  expect(checkoutChange([tool("command", "running")])).toBeUndefined()
  expect(checkoutChange([tool("read", "done")])).toBeUndefined()
  expect(checkoutChange([])).toBeUndefined()
})

test("a burst of edits is read once it settles", async () => {
  const reads: string[] = []
  const note = checkoutReader({
    read: (folder) => reads.push(folder),
    quietMs: 40,
    mostMs: 1000,
  })
  note("/a", [tool("edit", "done")])
  await wait(15)
  note("/a", [tool("command", "done")])
  await wait(15)
  expect(reads).toEqual([])
  await wait(60)
  expect(reads).toEqual(["/a"])
})

test("edits that never settle are still read now and then", async () => {
  const reads: string[] = []
  const note = checkoutReader({
    read: (folder) => reads.push(folder),
    quietMs: 40,
    mostMs: 80,
  })
  for (let step = 0; step < 8; step++) {
    note("/a", [tool("edit", "done")])
    await wait(20)
  }
  expect(reads.length).toBeGreaterThanOrEqual(1)
})

test("the end of a reply reads at once, and drops what waited", async () => {
  const reads: string[] = []
  const note = checkoutReader({
    read: (folder) => reads.push(folder),
    quietMs: 30,
  })
  note("/a", [tool("edit", "done")])
  note("/a", [ended])
  expect(reads).toEqual(["/a"])
  await wait(60)
  expect(reads).toEqual(["/a"])
  note(undefined, [ended])
  expect(reads).toEqual(["/a"])
})

test("each checkout waits on its own", async () => {
  const reads: string[] = []
  const note = checkoutReader({
    read: (folder) => reads.push(folder),
    quietMs: 20,
  })
  note("/a", [tool("edit", "done")])
  note("/b", [tool("edit", "done")])
  await wait(50)
  expect(reads.toSorted()).toEqual(["/a", "/b"])
})
