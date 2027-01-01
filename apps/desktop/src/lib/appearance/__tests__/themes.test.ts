import { describe, expect, test } from "bun:test"

import { colorSchema, contrast } from "@/lib/appearance/colors"
import {
  builtInThemes,
  contrastIssues,
  DEFAULT_THEME_ID,
  deriveTokens,
  exportTheme,
  formatRatio,
  importTheme,
  THEME_TOKENS,
} from "@/lib/appearance/themes"

const modes = ["light", "dark"] as const

const theme = {
  name: "Clay",
  light: { background: "#faf7f2", foreground: "#2a2420", accent: "#a8492a" },
  dark: { background: "#1d1a17", foreground: "#ebe5de", accent: "#e08a5f" },
}

describe("built-in themes", () => {
  test("start with rcode's own and have unique ids and names", () => {
    expect(builtInThemes[0]?.id).toBe(DEFAULT_THEME_ID)
    const ids = builtInThemes.map((item) => item.id)
    const names = builtInThemes.map((item) => item.name)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(names).size).toBe(names.length)
  })

  test("read well in both modes", () => {
    for (const item of builtInThemes) {
      for (const mode of modes) {
        expect({
          id: item.id,
          mode,
          issues: contrastIssues(item[mode], mode),
        }).toEqual({ id: item.id, mode, issues: [] })
      }
    }
  })
})

describe("deriveTokens", () => {
  test("gives every token a color", () => {
    for (const mode of modes) {
      for (const vibrancy of [true, false]) {
        const tokens = deriveTokens(theme[mode], mode, vibrancy)
        for (const token of THEME_TOKENS) {
          expect(tokens[token]).toMatch(/^#[0-9a-f]{6}([0-9a-f]{2})?$/)
        }
      }
    }
  })

  test("keeps the three main colors as they are, the accent for links", () => {
    const tokens = deriveTokens(theme.light, "light", false)
    expect(tokens.background).toBe(theme.light.background)
    expect(tokens.foreground).toBe(theme.light.foreground)
    expect(tokens.link).toBe(theme.light.accent)
  })

  test("lets the vibrancy through the sidebar only in the app", () => {
    const solid = deriveTokens(theme.dark, "dark", false).sidebar
    const tinted = deriveTokens(theme.dark, "dark", true).sidebar
    expect(colorSchema.safeParse(solid).success).toBe(true)
    expect(tinted).toHaveLength(9)
  })

  test("selects text in terminals with the accent, see-through", () => {
    for (const mode of modes) {
      const selection = deriveTokens(theme[mode], mode, false)[
        "terminal-selection"
      ]
      expect(selection.slice(0, 7)).toBe(theme[mode].accent)
      expect(selection).toHaveLength(9)
    }
  })

  test("starts a copy of rcode's own with links that don't look like text", () => {
    const [rcode] = builtInThemes
    if (!rcode) throw new Error("rcode's own theme is missing")
    for (const mode of modes) {
      const tokens = deriveTokens(rcode[mode], mode, false)
      expect(contrast(tokens.link, tokens.foreground)).toBeGreaterThan(2)
      expect(tokens.link).not.toBe(tokens.primary)
    }
  })

  test("keeps buttons black or white in every built-in theme", () => {
    for (const item of builtInThemes) {
      const light = deriveTokens(item.light, "light", false)
      const dark = deriveTokens(item.dark, "dark", false)
      expect(light.primary).toBe("#171717")
      expect(light["primary-foreground"]).toBe("#fafafa")
      expect(dark.primary).toBe("#e5e5e5")
      expect(dark["primary-foreground"]).toBe("#171717")
    }
  })

  test("keeps buttons in view when a light theme has a dark background", () => {
    const tokens = deriveTokens(theme.dark, "light", false)
    expect(contrast(tokens.primary, theme.dark.background)).toBeGreaterThan(4.5)
    expect(
      contrast(tokens["primary-foreground"], tokens.primary)
    ).toBeGreaterThan(4.5)
  })
})

describe("contrastIssues", () => {
  test("names text that is hard to read", () => {
    const issues = contrastIssues(
      { background: "#ffffff", foreground: "#bbbbbb", accent: "#eeeeee" },
      "light"
    )
    expect(issues.map((issue) => issue.label)).toContain("Text")
    expect(issues.map((issue) => issue.label)).toContain("Link text")
    for (const issue of issues) expect(issue.ratio).toBeLessThan(issue.needed)
  })
})

describe("formatRatio", () => {
  test("never shows a ratio that falls short as the one it misses", () => {
    expect(formatRatio(4.46)).toBe("4.4:1")
    expect(formatRatio(4.5)).toBe("4.5:1")
  })
})

describe("importTheme", () => {
  test("reads what exportTheme writes", () => {
    expect(importTheme(exportTheme(theme))).toEqual({ theme })
  })

  test("takes a theme without the file's marks", () => {
    expect(importTheme(JSON.stringify(theme))).toEqual({ theme })
  })

  test("refuses what isn't JSON", () => {
    expect(importTheme("{ name: Clay")).toEqual({ error: "That isn’t JSON." })
  })

  test("refuses a color that is CSS instead of #rrggbb", () => {
    const result = importTheme(
      JSON.stringify({
        ...theme,
        dark: { ...theme.dark, accent: "red; background: url(x)" },
      })
    )
    expect("error" in result && result.error).toContain("dark.accent")
  })

  test("refuses a theme without a name or a mode", () => {
    expect(
      "error" in importTheme(JSON.stringify({ ...theme, name: " " }))
    ).toBe(true)
    expect(
      "error" in
        importTheme(JSON.stringify({ name: "Clay", light: theme.light }))
    ).toBe(true)
  })

  test("refuses a file of something else", () => {
    expect(
      "error" in importTheme(JSON.stringify({ ...theme, rcode: "workflow" }))
    ).toBe(true)
  })
})
