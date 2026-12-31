import { expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"

// The query client listens to the window.
Object.assign(globalThis, { window: globalThis })
const { checkoutChange, checkoutReader, noteCheckoutWork } = await import(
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
    isFocused: () => true,
    quietMs: 40,
    gapMs: 1000,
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
    isFocused: () => true,
    quietMs: 40,
    gapMs: 80,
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
    isFocused: () => true,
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
    isFocused: () => true,
    quietMs: 20,
  })
  note("/a", [tool("edit", "done")])
  note("/b", [tool("edit", "done")])
  await wait(50)
  expect(reads.toSorted()).toEqual(["/a", "/b"])
})

test("commands one after another are read once per gap", async () => {
  const reads: string[] = []
  const note = checkoutReader({
    read: (folder) => reads.push(folder),
    isFocused: () => true,
    quietMs: 5,
    gapMs: 200,
  })
  // Each settles before the next, which would read every time without a gap.
  for (let step = 0; step < 6; step++) {
    note("/a", [tool("command", "done")])
    await wait(15)
  }
  expect(reads).toEqual(["/a"])
  // What came after the first read isn't lost.
  await wait(250)
  expect(reads).toEqual(["/a", "/a"])
})

test("edits wait for the focus, and the end of a reply doesn't", async () => {
  const reads: string[] = []
  let isFocused = false
  const note = checkoutReader({
    read: (folder) => reads.push(folder),
    isFocused: () => isFocused,
    quietMs: 5,
  })
  note("/a", [tool("edit", "done")])
  await wait(30)
  expect(reads).toEqual([])
  // Leaving while one waits drops it too.
  isFocused = true
  note("/a", [tool("edit", "done")])
  isFocused = false
  await wait(30)
  expect(reads).toEqual([])
  note("/a", [ended])
  expect(reads).toEqual(["/a"])
})

test("without a window, as in the engine, edits are left alone", () => {
  expect(typeof document).toBe("undefined")
  expect(() => noteCheckoutWork("/a", [tool("edit", "done")])).not.toThrow()
})
