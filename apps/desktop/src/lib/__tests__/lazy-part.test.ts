import { expect, test } from "bun:test"

import { lazyValue } from "@/lib/lazy-part"

test("loads its code once, however often it's asked for", async () => {
  let loads = 0
  const part = lazyValue(async () => ++loads)
  await Promise.all([part.preload(), part.preload()])
  await part.preload()
  expect(loads).toBe(1)
  expect(part.read()).toBe(1)
})

test("tells what listens once the code is there", async () => {
  const part = lazyValue(async () => "loaded")
  let told = 0
  part.subscribe(() => told++)
  expect(part.read()).toBeUndefined()
  await part.preload()
  expect(told).toBe(1)
})

test("a load that failed is tried again, and says why", async () => {
  let attempt = 0
  const part = lazyValue(async () => {
    attempt++
    if (attempt === 1) throw new Error("offline")
    return "loaded"
  })
  await expect(part.preload()).rejects.toThrow("offline")
  expect(part.read()).toBeUndefined()
  expect(await part.preload()).toBe("loaded")
})

test("stops telling a listener that left", async () => {
  const part = lazyValue(async () => "loaded")
  let told = 0
  const stop = part.subscribe(() => told++)
  stop()
  await part.preload()
  expect(told).toBe(0)
})
