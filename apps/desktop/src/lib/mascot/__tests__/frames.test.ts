import { expect, test } from "bun:test"

import {
  CAT_FLOOR,
  CAT_UNITS,
  type CatAnimation,
  catCycleMs,
  catFrames,
  catLift,
  decodeRects,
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
