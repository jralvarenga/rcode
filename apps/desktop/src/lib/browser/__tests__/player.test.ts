import { expect, test } from "bun:test"

import {
  GAP,
  moveFrame,
  placeFrame,
  resizeFrame,
} from "@/lib/browser/player-layout"

const room = { width: 1000, height: 700 }
const wide = { width: 1600, height: 900 }
const phone = { width: 400, height: 800 }

test("the player starts in the top right corner, with the page's shape", () => {
  expect(placeFrame(undefined, wide, room)).toEqual({
    x: 1000 - 320 - GAP,
    y: GAP,
    width: 320,
    height: 180,
  })
  // A phone is held by its height instead of its width.
  expect(placeFrame(undefined, phone, room)).toMatchObject({
    width: 160,
    height: 320,
  })
})

test("the player comes back into a chat that got smaller", () => {
  const frame = placeFrame({ x: 900, y: 650, width: 320 }, wide, {
    width: 400,
    height: 300,
  })
  expect(frame).toEqual({ x: 68, y: 108, width: 320, height: 180 })
})

test("dragging stops at the edges", () => {
  const start = placeFrame(undefined, wide, room)
  expect(moveFrame(start, { x: -5000, y: 5000 }, room)).toMatchObject({
    x: GAP,
    y: 700 - 180 - GAP,
  })
})

test("resizing keeps the shape and the corner across from it", () => {
  const start = { x: 400, y: 200, width: 320, height: 180 }
  const grown = resizeFrame(start, "nw", { x: -160, y: 0 }, wide, room)
  expect(grown).toEqual({ x: 240, y: 110, width: 480, height: 270 })
  expect(grown.x + grown.width).toBe(start.x + start.width)
  expect(grown.y + grown.height).toBe(start.y + start.height)
})

test("resizing goes neither under the smallest size nor out of the chat", () => {
  const start = { x: 400, y: 200, width: 320, height: 180 }
  const small = resizeFrame(start, "se", { x: -900, y: -900 }, wide, room)
  expect(small.width).toBe(240)
  const large = resizeFrame(start, "e", { x: 5000, y: 0 }, wide, room)
  expect(large.x + large.width).toBeLessThanOrEqual(room.width - GAP)
  expect(large.y + large.height).toBeLessThanOrEqual(room.height - GAP)
})
