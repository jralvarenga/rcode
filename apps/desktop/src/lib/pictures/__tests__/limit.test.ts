import { expect, test } from "bun:test"

import { limitTo } from "@/lib/pictures/limit"

test("runs a few at a time, and goes on after one that fails", async () => {
  const inTurn = limitTo(2)
  let running = 0
  let most = 0
  const job = (index: number) =>
    inTurn(async () => {
      running += 1
      most = Math.max(most, running)
      await Promise.resolve()
      running -= 1
      if (index === 1) throw new Error("no")
      return index
    })
  const results = await Promise.allSettled([0, 1, 2, 3, 4].map(job))
  expect(most).toBe(2)
  expect(results.map(({ status }) => status)).toEqual([
    "fulfilled",
    "rejected",
    "fulfilled",
    "fulfilled",
    "fulfilled",
  ])
})
