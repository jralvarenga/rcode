import { expect, test } from "bun:test"

import { createSummaryQueue } from "@/lib/context/summary-queue"

test("serializes work, deduplicates a turn and retries once", async () => {
  const queue = createSummaryQueue(0)
  const gate = Promise.withResolvers<void>()
  const runs: string[] = []
  const first = queue.enqueue({
    key: "one",
    async run() {
      runs.push("one")
      await gate.promise
    },
  })
  const duplicate = queue.enqueue({
    key: "one",
    async run() {
      throw new Error("Duplicate summary")
    },
  })
  let attempts = 0
  const second = queue.enqueue({
    key: "two",
    async run() {
      runs.push("two")
      if (attempts++ === 0) throw new Error("Temporary failure")
    },
  })
  await Promise.resolve()
  expect(runs).toEqual(["one"])
  expect(duplicate).toBe(first)
  gate.resolve()
  expect(await second).toBe(true)
  expect(runs).toEqual(["one", "two", "two"])
})

test("skips a cancelled queued summary", async () => {
  const queue = createSummaryQueue(0)
  const controller = new AbortController()
  let ran = false
  const result = queue.enqueue({
    key: "old",
    signal: controller.signal,
    async run() {
      ran = true
    },
  })
  controller.abort()
  expect(await result).toBe(false)
  expect(ran).toBe(false)
})
