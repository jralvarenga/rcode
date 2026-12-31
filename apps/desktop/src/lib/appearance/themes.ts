import { z } from "zod"

import {
  type Color,
  colorSchema,
  contrast,
  lightness,
  mix,
  withAlpha,
} from "@/lib/appearance/colors"

export type Mode = "light" | "dark"

/** The few colors a theme chooses for a mode. The rest come from them. */
export const paletteSchema = z.object({
  background: colorSchema,
  foreground: colorSchema,
  accent: colorSchema,
})

export type Palette = z.infer<typeof paletteSchema>

/** A theme people make: a name and a palette for light and one for dark. */
export const customThemeSchema = z.object({
  name: z.string().trim().min(1).max(40),
  light: paletteSchema,
  dark: paletteSchema,
})

export type CustomTheme = z.infer<typeof customThemeSchema>

/** A theme to pick from, with its id. */
export type ColorTheme = CustomTheme & { id: string; isBuiltIn: boolean }

export const DEFAULT_THEME_ID = "rcode"

/**
 * rcode's own colors, as its stylesheet has them. Choosing it sets nothing,
 * so it looks exactly as it always has; these only start a theme made from it.
 * Its accent is the stylesheet's `link`.
 */
const rcode: ColorTheme = {
  id: DEFAULT_THEME_ID,
  name: "rcode",
  isBuiltIn: true,
  light: { background: "#ffffff", foreground: "#0a0a0a", accent: "#0064be" },
  dark: { background: "#0a0a0a", foreground: "#fafafa", accent: "#3fb3ff" },
}

/** The themes rcode comes with, its own first. Their ids are saved. */
export const builtInThemes: readonly ColorTheme[] = [
  rcode,
  {
    id: "paper",
    name: "Paper",
    isBuiltIn: true,
    light: { background: "#f7f4ef", foreground: "#2a2420", accent: "#a8492a" },
    dark: { background: "#1d1a17", foreground: "#ebe5de", accent: "#e08a5f" },
  },
  {
    id: "harbor",
    name: "Harbor",
    isBuiltIn: true,
    light: { background: "#f3f6f8", foreground: "#1b2631", accent: "#2b63a6" },
    dark: { background: "#111920", foreground: "#dce5ec", accent: "#72a7e0" },
  },
  {
    id: "moss",
    name: "Moss",
    isBuiltIn: true,
    light: { background: "#f5f6f0", foreground: "#232a1f", accent: "#46703a" },
    dark: { background: "#151a13", foreground: "#e1e7da", accent: "#93c27a" },
  },
  {
    id: "dusk",
    name: "Dusk",
    isBuiltIn: true,
    light: { background: "#f7f5fa", foreground: "#26222f", accent: "#6a4cb0" },
    dark: { background: "#18151f", foreground: "#e6e1ef", accent: "#ab93e8" },
  },
]

/** Every token a theme sets. The stylesheet has the rest, like status colors. */
export const THEME_TOKENS = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "border",
  "input",
  "ring",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "sidebar",
  "sidebar-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-border",
  "sidebar-ring",
  "link",
  "terminal-selection",
] as const

export type ThemeToken = (typeof THEME_TOKENS)[number]

/** How far toward the text each surface goes, as rcode's own colors do. */
const STEPS: Record<
  Mode,
  {
    card: number
    muted: number
    mutedText: number
    border: number
    input: number
    ring: number
    sidebar: number
    sidebarAccent: number
    vibrancy: number
    selection: number
  }
> = {
  light: {
    card: 0,
    muted: 0.04,
    mutedText: 0.63,
    border: 0.1,
    input: 0.1,
    ring: 0.35,
    sidebar: 0.04,
    sidebarAccent: 0.07,
    vibrancy: 0.55,
    selection: 0.22,
  },
  dark: {
    card: 0.07,
    muted: 0.13,
    mutedText: 0.66,
    border: 0.1,
    input: 0.15,
    ring: 0.45,
    sidebar: 0.07,
    sidebarAccent: 0.09,
    vibrancy: 0.6,
    selection: 0.28,
  },
}

type PrimaryColors = { primary: Color; "primary-foreground": Color }

/** The stylesheet's `primary` colors, which buttons keep in every theme. */
const PRIMARY: Record<Mode, PrimaryColors> = {
  light: { primary: "#171717", "primary-foreground": "#fafafa" },
  dark: { primary: "#e5e5e5", "primary-foreground": "#171717" },
}

/**
 * The `primary` colors that stand out on a background: the mode's own, unless
 * someone made a light theme with a dark background or the other way around.
 */
function primaryOn(background: Color): PrimaryColors {
  const { light, dark } = PRIMARY
  return contrast(background, light.primary) >=
    contrast(background, dark.primary)
    ? light
    : dark
}

/**
 * Every token of a mode from its palette. Surfaces step from the background
 * toward the text, as rcode's own do, and the sidebar is a tint of the
 * background over the macOS vibrancy (`hasVibrancy`) or a solid surface. The
 * accent colors links and selections, never buttons.
 */
export function deriveTokens(
  palette: Palette,
  mode: Mode,
  hasVibrancy: boolean
): Record<ThemeToken, string> {
  const { background, foreground, accent } = palette
  const step = STEPS[mode]
  const toward = (amount: number) => mix(background, foreground, amount)
  const card = toward(step.card)
  const muted = toward(step.muted)
  const ring = toward(step.ring)
  const isTextLight = lightness(foreground) > lightness(background)
  const [lightEnd, darkEnd] = isTextLight
    ? [foreground, background]
    : [background, foreground]
  const chart = (amount: number) => mix(lightEnd, darkEnd, amount)
  return {
    background,
    foreground,
    card,
    "card-foreground": foreground,
    popover: card,
    "popover-foreground": foreground,
    ...primaryOn(background),
    secondary: muted,
    "secondary-foreground": foreground,
    muted,
    "muted-foreground": toward(step.mutedText),
    accent: muted,
    "accent-foreground": foreground,
    border:
      mode === "dark"
        ? withAlpha(foreground, step.border)
        : toward(step.border),
    input:
      mode === "dark" ? withAlpha(foreground, step.input) : toward(step.input),
    ring,
    "chart-1": chart(0.15),
    "chart-2": chart(0.52),
    "chart-3": chart(0.66),
    "chart-4": chart(0.74),
    "chart-5": chart(0.86),
    sidebar: hasVibrancy
      ? withAlpha(background, step.vibrancy)
      : toward(step.sidebar),
    "sidebar-foreground": foreground,
    "sidebar-accent": withAlpha(foreground, step.sidebarAccent),
    "sidebar-accent-foreground": foreground,
    "sidebar-border": withAlpha(foreground, 0.1),
    "sidebar-ring": ring,
    link: accent,
    "terminal-selection": withAlpha(accent, step.selection),
  }
}

/** Text that is hard to read in a mode, and how hard. */
export type ContrastIssue = {
  /** What is hard to read, as the editor says it. */
  label: string
  ratio: number
  /** The ratio WCAG AA asks for. */
  needed: number
}

/** WCAG AA's least contrast for body text. */
export const TEXT_CONTRAST = 4.5

/**
 * A contrast ratio as the editor shows it. It rounds down, so one that falls
 * just short never reads as the ratio it misses.
 */
export function formatRatio(ratio: number): string {
  return `${(Math.floor(ratio * 10) / 10).toFixed(1)}:1`
}

/**
 * Where text is hard to read against what's behind it in a mode: the text,
 * the quieter text the theme makes from it, and links.
 */
export function contrastIssues(palette: Palette, mode: Mode): ContrastIssue[] {
  const tokens = deriveTokens(palette, mode, false)
  const pairs: [string, Color, Color][] = [
    ["Text", palette.foreground, palette.background],
    ["Quiet text", tokens["muted-foreground"], palette.background],
    ["Link text", tokens.link, palette.background],
  ]
  return pairs.flatMap(([label, text, behind]) => {
    const ratio = contrast(text, behind)
    return ratio < TEXT_CONTRAST
      ? [{ label, ratio, needed: TEXT_CONTRAST }]
      : []
  })
}

/** What a theme file holds, so other computers and people can read it. */
const themeFileSchema = customThemeSchema.extend({
  rcode: z.literal("theme").optional(),
  version: z.number().optional(),
})

/** Writes a theme as the JSON people share. */
export function exportTheme(theme: CustomTheme): string {
  const { name, light, dark } = theme
  return `${JSON.stringify({ rcode: "theme", version: 1, name, light, dark }, null, 2)}\n`
}

/**
 * Reads a theme someone shared. Every color must be `#rrggbb`, so a file
 * can't put anything else in the page's CSS.
 */
export function importTheme(
  text: string
): { theme: CustomTheme } | { error: string } {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return { error: "That isn’t JSON." }
  }
  const parsed = themeFileSchema.safeParse(value)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.join(".")
    return {
      error: where
        ? `“${where}” isn’t right: ${issue?.message}`
        : "That isn’t a theme.",
    }
  }
  const { name, light, dark } = parsed.data
  return { theme: { name, light, dark } }
}
