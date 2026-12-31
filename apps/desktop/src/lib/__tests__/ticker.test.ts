import { expect, test } from "bun:test"

import { createTicker } from "@/lib/ticker"

function fakeClock() {
  const timers = new Map<number, () => void>()
  let time = 0
  let next = 1
  return {
    timers,
    advance(ms: number) {
      time += ms
      for (const run of timers.values()) run()
    },
    clock: {
      now: () => time,
      setInterval: (run: () => void) => {
        timers.set(next, run)
        return next++
      },
      clearInterval: (id: number) => void timers.delete(id),
    },
  }
}

test("every listener shares one timer", () => {
  const { timers, clock } = fakeClock()
  const ticker = createTicker(30_000, clock)
  ticker.subscribe(() => undefined)
  ticker.subscribe(() => undefined)
  ticker.subscribe(() => undefined)
  expect(timers.size).toBe(1)
})

test("a tick tells every listener, with a new time", () => {
  const { advance, clock } = fakeClock()
  const ticker = createTicker(30_000, clock)
  let told = 0
  ticker.subscribe(() => told++)
  ticker.subscribe(() => told++)
  const before = ticker.read()
  advance(30_000)
  expect(told).toBe(2)
  expect(ticker.read()).not.toBe(before)
  expect(ticker.read().getTime()).toBe(30_000)
})

test("the time stays the same object between ticks", () => {
  const { clock } = fakeClock()
  const ticker = createTicker(30_000, clock)
  ticker.subscribe(() => undefined)
  expect(ticker.read()).toBe(ticker.read())
})

test("the timer stops once nothing listens, and starts again", () => {
  const { timers, clock } = fakeClock()
  const ticker = createTicker(30_000, clock)
  const stopA = ticker.subscribe(() => undefined)
  const stopB = ticker.subscribe(() => undefined)
  stopA()
  expect(timers.size).toBe(1)
  stopB()
  expect(timers.size).toBe(0)
  ticker.subscribe(() => undefined)
  expect(timers.size).toBe(1)
})

test("without listeners, reading gives the time now once a tick is due", () => {
  const fake = fakeClock()
  const ticker = createTicker(30_000, fake.clock)
  fake.advance(10_000)
  expect(ticker.read().getTime()).toBe(0)
  fake.advance(25_000)
  expect(ticker.read().getTime()).toBe(35_000)
})
