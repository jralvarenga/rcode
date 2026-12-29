import { findTheme, loadColorTheme, loadThemes } from "@/lib/appearance/store"
import {
  DEFAULT_THEME_ID,
  deriveTokens,
  type Mode,
  THEME_TOKENS,
} from "@/lib/appearance/themes"
import { loadTheme, type Theme } from "@/lib/theme"

const COLOR_SCHEME_QUERY = "(prefers-color-scheme: dark)"

/**
 * Changes on the root whenever the theme's colors do, so what reads them
 * (terminals, rendered pages) knows to read again: `class` and this.
 */
export const COLORS_ATTRIBUTE = "data-theme-colors"

let lastColors = ""
let version = 0

/** Light or dark, with the system's answer for `system`. */
export function resolveMode(theme: Theme = loadTheme()): Mode {
  if (theme !== "system") return theme
  return window.matchMedia(COLOR_SCHEME_QUERY).matches ? "dark" : "light"
}

/** Whether the system's light or dark can change while rcode runs. */
export function onSystemModeChange(onChange: () => void): () => void {
  const query = window.matchMedia(COLOR_SCHEME_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

/**
 * Shows the chosen mode and color theme on the whole window: the `light` or
 * `dark` class, and the theme's tokens on the root, where everything reads
 * them, terminals and the pages agents render included. rcode's own theme
 * sets none, so it's its stylesheet exactly. Run before the first render, so
 * the window never shows another theme first.
 */
export function applyAppearance(): void {
  const root = document.documentElement
  const mode = resolveMode()
  if (!root.classList.contains(mode)) {
    root.classList.remove("light", "dark")
    root.classList.add(mode)
  }
  const id = loadColorTheme()
  const theme =
    id === DEFAULT_THEME_ID ? undefined : findTheme(id, loadThemes())
  const tokens = theme
    ? deriveTokens(theme[mode], mode, root.dataset.tauri !== undefined)
    : undefined
  for (const token of THEME_TOKENS) {
    const value = tokens?.[token]
    if (value) root.style.setProperty(`--${token}`, value)
    else root.style.removeProperty(`--${token}`)
  }
  const colors = tokens ? Object.values(tokens).join() : ""
  if (colors !== lastColors || !root.hasAttribute(COLORS_ATTRIBUTE)) {
    lastColors = colors
    version += 1
    root.setAttribute(COLORS_ATTRIBUTE, String(version))
  }
}
