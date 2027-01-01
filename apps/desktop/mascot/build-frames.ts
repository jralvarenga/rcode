/**
 * Turns the mascot pack's `frames.json` into the cat's frames in rcode:
 * `bun mascot/build-frames.ts <pack>/frames.json` from `apps/desktop`.
 *
 * The pack draws every half-pixel row as its own rectangle, with its colors
 * written out. This joins neighbors of a color into as few rectangles as it
 * can, on a 64-unit grid, writes each one in four characters (see
 * `packages/ui/src/lib/mascot/frames.ts`), and names each color after its theme token, so
 * the same drawing is about a twentieth of the size and follows the theme.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

type PackFrame = { durationMs: number; paths: { fill: string; d: string }[] }
type PackAnimation = {
  name: string
  description: string
  loop: boolean
  frames: PackFrame[]
}

/** The pack's colors, by the token each one becomes. */
const tokens: Record<string, string> = {
  "#302722": "ink",
  "#42352F": "shade",
  "#635248": "outline",
  "#887466": "fur",
  "#BDAA90": "tan",
  "#B9826B": "pink",
  "#F2E8D1": "cream",
  "#A59B60": "iris",
  "#8093A0": "steel",
  "#849E90": "sage",
  "#B9B1A3": "stone",
  "#CC8876": "coral",
}
const palette = Object.values(tokens)
/** One character for each number from 0 to 63. */
const DIGITS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_"
/** Units per pixel of the drawing: the pack has half pixels. */
const SCALE = 2
const SIZE = 32 * SCALE

/** Paints one path's rectangles into the grid. */
function paint(grid: Int8Array, d: string, color: number): void {
  const rect = /M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)h-[\d.]+Z/g
  let count = 0
  for (const [, x, y, w, h] of d.matchAll(rect)) {
    count += 1
    const left = Number(x) * SCALE
    const top = Number(y) * SCALE
    for (let row = top; row < top + Number(h) * SCALE; row += 1)
      for (let col = left; col < left + Number(w) * SCALE; col += 1)
        grid[row * SIZE + col] = color
  }
  if (!count && d) throw new Error(`Unexpected path: ${d.slice(0, 40)}`)
}

/** Covers each color with wide rectangles first, then grows them down. */
function trace(grid: Int8Array): [number, string][] {
  const digit = (value: number) => DIGITS.charAt(value)
  const done = new Uint8Array(grid.length)
  const paths = new Map<number, string>()
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const color = grid[y * SIZE + x] ?? -1
      if (color < 0 || done[y * SIZE + x]) continue
      let width = 1
      while (
        x + width < SIZE &&
        grid[y * SIZE + x + width] === color &&
        !done[y * SIZE + x + width]
      )
        width += 1
      let height = 1
      const fits = (row: number) => {
        for (let col = x; col < x + width; col += 1)
          if (grid[row * SIZE + col] !== color || done[row * SIZE + col])
            return false
        return true
      }
      while (y + height < SIZE && fits(y + height)) height += 1
      for (let row = y; row < y + height; row += 1)
        for (let col = x; col < x + width; col += 1) done[row * SIZE + col] = 1
      paths.set(
        color,
        (paths.get(color) ?? "") +
          digit(x) +
          digit(y) +
          digit(width - 1) +
          digit(height - 1)
      )
    }
  }
  return [...paths].sort(([a], [b]) => a - b)
}

const source = process.argv[2]
if (!source) throw new Error("Pass the pack's frames.json")
const pack = JSON.parse(readFileSync(source, "utf8")) as Record<
  string,
  PackAnimation
>

const animations = Object.fromEntries(
  Object.entries(pack).map(([id, animation]) => [
    id,
    {
      name: animation.name,
      frames: animation.frames.map(({ durationMs, paths }) => {
        const grid = new Int8Array(SIZE * SIZE).fill(-1)
        for (const { fill, d } of paths) {
          const token = tokens[fill.toUpperCase()]
          if (!token) throw new Error(`Unknown color ${fill} in ${id}`)
          paint(grid, d, palette.indexOf(token))
        }
        return { ms: durationMs, rects: trace(grid) }
      }),
    },
  ])
)

const out = join(
  import.meta.dir,
  "../../../packages/ui/src/lib/mascot/frames.json"
)
writeFileSync(out, `${JSON.stringify({ palette, animations })}\n`)
console.log(`Wrote ${out}`)
