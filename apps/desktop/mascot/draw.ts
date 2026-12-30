/** What the scripts that draw the cat outside of the app share. */
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const app = join(import.meta.dir, "..")
const theme = readFileSync(
  join(app, "../../packages/ui/src/styles/globals.css"),
  "utf8"
)

/**
 * A token of the theme as a hex color, since the icon tools don't read oklch.
 * `asLight` takes the same color to another lightness.
 */
export function token(
  name: string,
  scope: ":root" | ".dark",
  asLight?: number
): string {
  const block = theme.slice(theme.indexOf(`\n${scope} {`))
  const value = block.match(
    new RegExp(`--${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`)
  )
  if (!value) throw new Error(`There is no oklch color --${name} in ${scope}`)
  const [ownLightness, chroma, hue] = value.slice(1).map(Number) as [
    number,
    number,
    number,
  ]
  const lightness = asLight ?? ownLightness
  const a = chroma * Math.cos((hue * Math.PI) / 180)
  const b = chroma * Math.sin((hue * Math.PI) / 180)
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((linear) => {
    const value =
      linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055
    const byte = Math.round(Math.min(1, Math.max(0, value)) * 255)
    return byte.toString(16).padStart(2, "0")
  })
  return `#${channels.join("")}`
}

/** Has Tauri draw a square SVG, in all of its sizes or only the ones asked for. */
export function render(
  work: string,
  name: string,
  svg: string,
  sizes: number[] = []
): string {
  const source = join(work, `${name}.svg`)
  const out = join(work, name)
  writeFileSync(source, svg)
  execFileSync(
    "bunx",
    [
      "tauri",
      "icon",
      source,
      "-o",
      out,
      ...sizes.flatMap((s) => ["-p", `${s}`]),
    ],
    { cwd: app, stdio: "ignore" }
  )
  return out
}
