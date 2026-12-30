import { describe, expect, test } from "bun:test"

import { isInline, readPixels, shownSize } from "@/lib/pictures/size"

describe("the size of a picture", () => {
  test("is its own when nobody asked for another", () => {
    expect(shownSize({}, { width: 640, height: 320 })).toEqual({
      width: 640,
      height: 320,
    })
  })

  test("follows the width asked for, and keeps the picture's shape", () => {
    expect(shownSize({ width: 300 }, { width: 1200, height: 800 })).toEqual({
      width: 300,
      height: 200,
    })
  })

  test("is known before it's read when both sides are given", () => {
    expect(shownSize({ width: 800, height: 400 })).toEqual({
      width: 800,
      height: 400,
    })
    expect(shownSize({ width: 800 })).toBeUndefined()
  })

  test("is never taller than a text can hold", () => {
    expect(shownSize({}, { width: 1170, height: 2532 })).toEqual({
      width: 259,
      height: 560,
    })
  })

  test("only reads pixels", () => {
    expect(readPixels("450")).toBe(450)
    expect(readPixels("450px")).toBe(450)
    for (const value of ["100%", "auto", "", "0", "-4", undefined]) {
      expect(readPixels(value)).toBeUndefined()
    }
  })

  test("keeps badges in their line", () => {
    expect(isInline({ width: 90, height: 20 })).toBe(true)
    expect(isInline({ width: 90, height: 200 })).toBe(false)
  })
})
