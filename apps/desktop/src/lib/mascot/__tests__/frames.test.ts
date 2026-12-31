import { expect, test } from "bun:test"

import {
  CAT_FLOOR,
  CAT_UNITS,
  type CatAnimation,
  type CatFrame,
  catCycleMs,
  catFrames,
  catLift,
  decodeRects,
  nextChange,
} from "@repo/ui/lib/mascot/frames"
import data from "@repo/ui/lib/mascot/frames.json"

const animations = Object.keys(data.animations) as CatAnimation[]

test("reads four characters back into one rectangle each", () => {
  expect(decodeRects("")).toBe("")
  expect(decodeRects("A0_1")).toBe("M10 0h64v2h-64z")
  expect(decodeRects("1200z-00")).toBe("M1 2h1v1h-1zM61 62h1v1h-1z")
})

test("has all 25 animations, each drawn inside her square", () => {
  expect(animations).toHaveLength(25)
  for (const animation of animations) {
    const frames = catFrames(animation)
    expect(frames.length).toBeGreaterThan(1)
    expect(catCycleMs(animation)).toBe(
      frames.reduce((total, { ms }) => total + ms, 0)
    )
    for (const { ms, paths } of frames) {
      expect(ms).toBeGreaterThan(0)
      for (const { d } of paths) {
        for (const [, x, y, w, h] of d.matchAll(/M(\d+) (\d+)h(\d+)v(\d+)/g)) {
          expect(Number(x) + Number(w)).toBeLessThanOrEqual(CAT_UNITS)
          expect(Number(y) + Number(h)).toBeLessThanOrEqual(CAT_UNITS)
        }
      }
    }
  }
})

test("her first pose stands on the floor", () => {
  const [first] = catFrames("idle")
  const bottoms = first?.paths.flatMap(({ d }) =>
    [...d.matchAll(/M\d+ (\d+)h\d+v(\d+)/g)].map(
      ([, y, h]) => Number(y) + Number(h)
    )
  )
  expect(Math.max(...(bottoms ?? []))).toBe(CAT_FLOOR)
})

test("lying poses are raised onto the floor, and moving tails aren't", () => {
  expect(catLift("idle")).toBe(0)
  // Belly up, every frame reaches two pixels below where she stands.
  expect(catLift("nap")).toBe(4)
  // Her tail drapes below the floor in some frames only.
  expect(catLift("awaiting-approval")).toBe(0)
})

/** A made-up frame that draws `d` for `ms`. */
function frame(d: string, ms: number): CatFrame {
  return { ms, paths: [{ color: "ink", d }] }
}

test("frames that look like the one before only add their time", () => {
  const frames = [
    frame("a", 100),
    frame("a", 50),
    frame("b", 30),
    frame("a", 20),
  ]
  expect(nextChange(frames, 0)).toEqual({ index: 2, ms: 150 })
  expect(nextChange(frames, 2)).toEqual({ index: 3, ms: 30 })
  // The last frame looks like the first ones, so it goes on to the third.
  expect(nextChange(frames, 3)).toEqual({ index: 2, ms: 170 })
})

test("an animation whose frames all look the same never wakes", () => {
  expect(nextChange([frame("a", 100)], 0)).toBeNull()
  expect(nextChange([frame("a", 100), frame("a", 100)], 1)).toBeNull()
  expect(nextChange([], 0)).toBeNull()
})

test("every animation goes through all of its pictures, and wakes less", () => {
  for (const animation of animations) {
    const frames = catFrames(animation)
    const seen = new Set<number>([0])
    let index = 0
    let ms = 0
    let wakes = 0
    while (ms < catCycleMs(animation)) {
      const next = nextChange(frames, index)
      if (!next) break
      ms += next.ms
      index = next.index
      seen.add(index)
      wakes++
    }
    const pictures = new Set(frames.map(({ paths }) => JSON.stringify(paths)))
    expect(
      new Set([...seen].map((at) => JSON.stringify(frames[at]?.paths))).size
    ).toBe(pictures.size)
    expect(wakes).toBeLessThanOrEqual(frames.length)
  }
  // Her idle blink holds its open eyes over several frames.
  const idle = catFrames("idle")
  expect(nextChange(idle, 0)?.ms).toBeGreaterThan(idle[0]?.ms ?? 0)
})
