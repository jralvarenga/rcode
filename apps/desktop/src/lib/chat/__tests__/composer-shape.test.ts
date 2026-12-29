import { describe, expect, test } from "bun:test"
import { fitsCompactLine, staysCompact } from "@/lib/chat/composer-shape"

describe("staysCompact", () => {
  test("an empty draft keeps the pill", () => {
    expect(staysCompact("", 0, "")).toBe(true)
    expect(staysCompact("", 200, "14px sans-serif")).toBe(true)
  })

  test("a line break always stacks the composer", () => {
    expect(staysCompact("one\ntwo", 400, "14px sans-serif")).toBe(false)
  })

  test("without a width yet, the pill stays", () => {
    expect(staysCompact("a".repeat(200), 0, "14px sans-serif")).toBe(true)
  })

  test("a short draft fits and a long one stacks", () => {
    expect(staysCompact("Why this file?", 240, "")).toBe(true)
    expect(staysCompact("a".repeat(60), 240, "")).toBe(false)
  })
})

describe("fitsCompactLine", () => {
  test("no width means it doesn't fit", () => {
    expect(fitsCompactLine("hi", 0, "")).toBe(false)
  })
})
