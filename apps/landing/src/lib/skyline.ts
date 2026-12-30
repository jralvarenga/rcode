/** Where a row of buildings stands and how it's built, in pixels of the art. */
interface Row {
  seed: number
  width: number
  /** The street, from the top of the drawing. */
  base: number
  heights: readonly [min: number, max: number]
  widths: readonly [min: number, max: number]
}

/** A row of buildings, one path per part so each takes a color. */
export interface Skyline {
  walls: string
  roofs: string
  windows: string
  lamps: string
}

/** The same numbers for the same seed, so every build draws one city. */
export function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296
    return state / 4_294_967_296
  }
}

/** A rectangle of pixels, as a path. */
export const rect = (x: number, y: number, w: number, h: number) =>
  `M${x} ${y}h${w}v${h}h-${w}z`

/** A rectangle with its corners cut by `radius` steps of one pixel. */
export function rounded(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): string {
  let d = rect(x + radius, y, width - radius * 2, height)
  for (let step = 0; step < radius; step += 1) {
    const inset = radius - step
    d +=
      rect(x + step, y + inset, 1, height - inset * 2) +
      rect(x + width - step - 1, y + inset, 1, height - inset * 2)
  }
  return d
}

/** Rows of a pitched roof. Each is two pixels in from the one under it. */
function gable(x: number, top: number, width: number): string {
  let d = ""
  for (let row = 0; width - row * 4 > 0; row += 1)
    d += rect(x + row * 2, top - row - 1, width - row * 4, 1)
  return d
}

/** A TV antenna: a pole with short bars that hang to one side. */
function antenna(x: number, foot: number): string {
  const bars = [
    [-1, 9, 7],
    [1, 7, 4],
    [1, 5, 3],
  ] as const
  return bars.reduce(
    (d, [left, up, w]) => d + rect(x + left, foot - up, w, 1),
    rect(x, foot - 9, 1, 9)
  )
}

/** Draws a row of rooftops: pitched and flat, with chimneys and antennas. */
export function drawSkyline({ seed, width, base, heights, widths }: Row) {
  const random = randomFrom(seed)
  const between = ([min, max]: readonly [number, number]) =>
    Math.round(min + random() * (max - min))
  const city: Skyline = { walls: "", roofs: "", windows: "", lamps: "" }

  let x = 0
  while (x < width) {
    const w = between(widths) * 2
    const h = between(heights)
    const top = base - h
    city.walls += rect(x, top, w, h)

    if (random() < 0.6) {
      city.roofs += gable(x - 1, top, w + 2)
      const chimney = x + Math.round(w * 0.7)
      city.roofs += rect(chimney, top - Math.round(w / 5) - 3, 3, 6)
    } else {
      city.roofs += rect(x - 1, top - 2, w + 2, 2)
      if (random() < 0.5) {
        const pole = x + Math.round(w * 0.3)
        city.roofs += antenna(pole, top - 2)
      } else {
        const tank = x + Math.round(w * 0.45)
        city.roofs += rect(tank, top - 9, 7, 5) + rect(tank + 1, top - 10, 5, 1)
        city.roofs +=
          rect(tank + 1, top - 4, 1, 2) + rect(tank + 5, top - 4, 1, 2)
      }
    }

    const columns = Math.floor((w - 3) / 6)
    const inset = Math.round((w - (columns * 6 - 3)) / 2)
    for (let y = top + 4; y < base - 4; y += 8)
      for (let column = 0; column < columns; column += 1) {
        const pane = rect(x + inset + column * 6, y, 3, 4)
        if (random() < 0.3) city.lamps += pane
        else city.windows += pane
      }
    x += w + (random() < 0.3 ? 2 : 0)
  }
  return city
}

/** The order an ordered dither fills a 4×4 cell in. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

/** The pixels of a 4×4 cell that are on when `level` of its 16 are. */
export function ditherCell(level: number): string {
  return BAYER.map((order, at) =>
    order < level ? rect(at % 4, Math.floor(at / 4), 1, 1) : ""
  ).join("")
}

/**
 * Stars over the city, thinning out toward it, from `top` down and with none between `clear`,
 * where there is text.
 */
export function drawStars(
  seed: number,
  width: number,
  height: number,
  top: number,
  clear: readonly [left: number, right: number]
): string {
  const random = randomFrom(seed)
  return Array.from({ length: 220 }, () => {
    const y = Math.floor(top + random() ** 1.6 * (height - top))
    const x = Math.floor(random() * width)
    return x > clear[0] && x < clear[1] ? "" : rect(x, y, 1, 1)
  }).join("")
}

/** A filled circle, as rows of pixels. */
export function drawDisc(radius: number): string {
  let d = ""
  for (let row = -radius; row < radius; row += 1) {
    const half = Math.round(Math.sqrt(radius ** 2 - (row + 0.5) ** 2))
    d += rect(radius - half, row + radius, half * 2, 1)
  }
  return d
}
