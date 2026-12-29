import { expect, test } from "bun:test"

import { packFrame, unpackFrame } from "@/lib/host/frame"

test("a file travels behind a header that says what it is", () => {
  const bytes = new Uint8Array([0, 1, 255])
  const frame = packFrame({ name: "año.png" }, bytes)
  const { header, bytes: back } = unpackFrame(frame.buffer as ArrayBuffer)
  expect(header).toEqual({ name: "año.png" })
  expect(new Uint8Array(back)).toEqual(bytes)
})
