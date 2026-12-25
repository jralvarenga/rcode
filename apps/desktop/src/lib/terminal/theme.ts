import type { ITheme } from "@xterm/xterm"

const COLORS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
] as const

/** Paints a color to read it back as `#rrggbbaa`, which is what xterm takes. */
function reader(): (token: string) => string {
  const canvas = document.createElement("canvas")
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext("2d", { willReadFrequently: true })
  const styles = getComputedStyle(document.documentElement)
  return (token) => {
    if (!context) return "#000000"
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = styles.getPropertyValue(token).trim()
    context.fillRect(0, 0, 1, 1)
    const pixel = context.getImageData(0, 0, 1, 1).data
    const hex = Array.from(pixel, (part) => part.toString(16).padStart(2, "0"))
    // Solid ones without their alpha, which search marks don't accept.
    return `#${(hex[3] === "ff" ? hex.slice(0, 3) : hex).join("")}`
  }
}

/** The terminal's colors in the theme the window shows now. */
export function readTheme(): ITheme {
  const read = reader()
  const background = read("--background")
  const theme: ITheme = {
    background,
    foreground: read("--foreground"),
    cursor: read("--foreground"),
    cursorAccent: background,
    selectionBackground: read("--terminal-selection"),
    overviewRulerBorder: "#00000000",
  }
  for (const color of COLORS) {
    theme[color] = read(`--terminal-${color}`)
    const bright = `bright${color[0]?.toUpperCase()}${color.slice(1)}`
    theme[bright as "brightRed"] = read(`--terminal-bright-${color}`)
  }
  return theme
}

/** How matches of a search are marked. */
export function readMarks() {
  const read = reader()
  return {
    matchBackground: read("--terminal-match"),
    activeMatchBackground: read("--terminal-match-active"),
    matchOverviewRuler: read("--terminal-match"),
    activeMatchColorOverviewRuler: read("--terminal-match-active"),
  }
}

export function readFont(): string {
  return getComputedStyle(document.documentElement)
    .getPropertyValue("--terminal-font")
    .trim()
}
