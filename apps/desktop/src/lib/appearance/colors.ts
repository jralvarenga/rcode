import { z } from "zod"

/**
 * A color as `#rrggbb`. Themes only ever hold these, checked by this schema,
 * so nothing but a color reaches the page's CSS.
 */
export const colorSchema = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "A color is written #rrggbb.")
  .transform((color) => color.toLowerCase())

export type Color = z.infer<typeof colorSchema>

type Rgb = [number, number, number]

/** Reads `#rrggbb` into red, green and blue from 0 to 1. */
function toRgb(color: Color): Rgb {
  const value = Number.parseInt(color.slice(1), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255].map(
    (part) => part / 255
  ) as Rgb
}

/** Writes red, green and blue from 0 to 1 as `#rrggbb`. */
function toHex(rgb: Rgb): Color {
  return `#${rgb
    .map((part) =>
      Math.round(Math.min(1, Math.max(0, part)) * 255)
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`
}

function toLinear(part: number): number {
  return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4
}

function fromLinear(part: number): number {
  return part <= 0.0031308
    ? part * 12.92
    : 1.055 * Math.max(0, part) ** (1 / 2.4) - 0.055
}

/** sRGB to OKLab, where mixing looks even to the eye. */
function toOklab(color: Color): Rgb {
  const [r, g, b] = toRgb(color).map(toLinear) as Rgb
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

function fromOklab([lightness, a, b]: Rgb): Color {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  return toHex(
    [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map(fromLinear) as Rgb
  )
}

/** A color `amount` of the way from `from` to `to`, mixed in OKLab. */
export function mix(from: Color, to: Color, amount: number): Color {
  const start = toOklab(from)
  const end = toOklab(to)
  return fromOklab(
    start.map(
      (part, index) => part + ((end[index] ?? 0) - part) * amount
    ) as Rgb
  )
}

/** The color at an opacity, as `#rrggbbaa`. */
export function withAlpha(color: Color, opacity: number): string {
  const alpha = Math.round(Math.min(1, Math.max(0, opacity)) * 255)
  return `${color}${alpha.toString(16).padStart(2, "0")}`
}

/** How light a color is to the eye, from 0 to 1 (OKLab's lightness). */
export function lightness(color: Color): number {
  return toOklab(color)[0]
}

/** WCAG's relative luminance. */
function luminance(color: Color): number {
  const [r, g, b] = toRgb(color).map(toLinear) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG's contrast ratio between two colors, from 1 to 21. */
export function contrast(a: Color, b: Color): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05)
}
