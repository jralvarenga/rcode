import { expect, test } from "bun:test"

import { keyInput, pointOn, queueInput } from "@/lib/devices/input"
import { codecName } from "@/lib/devices/stream"
import type { DeviceInput } from "@/models/device"

const key = (key: string, more = {}) =>
  keyInput({ key, metaKey: false, ctrlKey: false, ...more })

test("types what is typed and leaves rcode its own keys", () => {
  expect(key("a")).toEqual({ kind: "text", text: "a" })
  expect(key("🙂")).toEqual({ kind: "text", text: "🙂" })
  expect(key("Enter")).toEqual({ kind: "press", button: "enter" })
  for (const name of ["Tab", "Shift", "F5"]) expect(key(name)).toBeUndefined()
  expect(key("w", { metaKey: true })).toBeUndefined()
  expect(key("é", { isComposing: true })).toBeUndefined()
})

test("finds a place on a picture with bars beside it", () => {
  const box = { left: 10, top: 0, width: 200, height: 100 }
  const picture = { width: 50, height: 100 }
  // It takes the middle 50 of the 200.
  expect(pointOn({ x: 110, y: 50 }, box, picture, false)).toEqual({
    x: 0.5,
    y: 0.5,
  })
  expect(pointOn({ x: 20, y: 50 }, box, picture, false)).toBeUndefined()
  expect(pointOn({ x: 20, y: 50 }, box, picture, true)).toEqual({
    x: 0,
    y: 0.5,
  })
  const empty = { width: 0, height: 0 }
  expect(pointOn({ x: 20, y: 50 }, box, empty, true)).toBeUndefined()
})

test("keeps the last of several moves, and every touch and letter", () => {
  const touch = (phase: "begin" | "move" | "end", x: number): DeviceInput => ({
    kind: "touch",
    phase,
    x,
    y: 0,
  })
  const inputs: DeviceInput[] = [
    touch("begin", 0),
    touch("move", 0.1),
    touch("move", 0.2),
    touch("end", 0.3),
    { kind: "text", text: "a" },
    { kind: "text", text: "b" },
    { kind: "press", button: "enter" },
  ]
  expect(inputs.reduce<DeviceInput[]>(queueInput, [])).toEqual([
    touch("begin", 0),
    touch("move", 0.2),
    touch("end", 0.3),
    { kind: "text", text: "ab" },
    { kind: "press", button: "enter" },
  ])
})

test("names the codec of both platforms", () => {
  // An avcC description starts with its version, and an SPS with its type.
  expect(codecName(new Uint8Array([1, 0x64, 0, 0x33]))).toBe("avc1.640033")
  expect(codecName(new Uint8Array([0x67, 0x42, 0xc0, 0x20]))).toBe(
    "avc1.42c020"
  )
})
