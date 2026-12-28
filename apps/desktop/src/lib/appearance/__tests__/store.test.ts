import { describe, expect, test } from "bun:test"

import { findTheme, listCustomThemes } from "@/lib/appearance/store"

const made = {
  name: "Clay",
  light: { background: "#faf7f2", foreground: "#2a2420", accent: "#a8492a" },
  dark: { background: "#1d1a17", foreground: "#ebe5de", accent: "#e08a5f" },
}

describe("listCustomThemes", () => {
  test("lists the themes this version can read, and skips the rest", () => {
    const saved = {
      "custom-1": made,
      "custom-2": { ...made, gradient: "#000000", name: "Newer" },
      "custom-3": { name: "Broken", light: made.light },
      "custom-4": "not a theme",
    }
    const themes = listCustomThemes(saved)
    expect(themes.map((theme) => theme.id)).toEqual(["custom-1", "custom-2"])
    expect(themes[0]).toEqual({ ...made, id: "custom-1", isBuiltIn: false })
    expect(Object.keys(saved)).toHaveLength(4)
  })
})

describe("findTheme", () => {
  test("finds built-in themes and the ones made", () => {
    expect(findTheme("rcode", {})?.isBuiltIn).toBe(true)
    expect(findTheme("custom-1", { "custom-1": made })?.name).toBe("Clay")
  })

  test("finds nothing for a theme this computer can't show", () => {
    expect(findTheme("custom-9", {})).toBeUndefined()
    expect(findTheme("custom-1", { "custom-1": { name: "x" } })).toBeUndefined()
  })
})
