import { describe, expect, test } from "bun:test"

import {
  colorSchema,
  contrast,
  lightness,
  mix,
  withAlpha,
} from "@/lib/appearance/colors"

describe("colorSchema", () => {
  test("takes #rrggbb and lowercases it", () => {
    expect(colorSchema.parse("#A8492A")).toBe("#a8492a")
  })

  test("refuses anything that could be more CSS than a color", () => {
    for (const value of [
      "red",
      "#fff",
      "#ffffff80",
      "rgb(0, 0, 0)",
      "#000000; background: url(x)",
      "var(--background)",
    ]) {
      expect(colorSchema.safeParse(value).success).toBe(false)
    }
  })
})

describe("mix", () => {
  test("gives either end at 0 and 1", () => {
    expect(mix("#ffffff", "#000000", 0)).toBe("#ffffff")
    expect(mix("#ffffff", "#000000", 1)).toBe("#000000")
  })

  test("lands between the two", () => {
    const middle = mix("#ffffff", "#000000", 0.5)
    expect(lightness(middle)).toBeGreaterThan(lightness("#000000"))
    expect(lightness(middle)).toBeLessThan(lightness("#ffffff"))
  })
})

describe("withAlpha", () => {
  test("adds the opacity as two hex digits", () => {
    expect(withAlpha("#fafafa", 0.1)).toBe("#fafafa1a")
    expect(withAlpha("#000000", 1)).toBe("#000000ff")
  })
})

describe("contrast", () => {
  test("is 21 for black on white and 1 for a color on itself", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 1)
    expect(contrast("#777777", "#777777")).toBeCloseTo(1, 5)
  })

  test("doesn't depend on the order", () => {
    expect(contrast("#2b63a6", "#f3f6f8")).toBeCloseTo(
      contrast("#f3f6f8", "#2b63a6"),
      5
    )
  })

  test("matches WCAG's figure for #767676 on white", () => {
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 1)
  })
})
