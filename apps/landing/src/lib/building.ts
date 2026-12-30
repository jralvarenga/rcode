import { randomFrom, rect, rounded } from "@/lib/skyline"

/** The size of a building, in pixels of the art. */
interface Size {
  width: number
  height: number
}

/** A building seen up close, one path per color. */
export interface Building {
  wall: string
  /** Bricks a shade darker than the wall. */
  bricks: string
  /** The roof's ledge, the window frames and their sills. */
  trim: string
  /** Dark windows. */
  glass: string
  /** The one lit window. */
  lit: string
  /** Its light on the wall around it, rings of dither from the widest in. */
  glow: readonly string[]
  /** The shadow under the ledge and down the building's left side. */
  shade: string
  /** A laptop on the lit window's sill, open on rcode. */
  laptop: string
  screen: string
  sidebar: string
  message: string
  /** Where the lit window is, from the building's top left. */
  window: { x: number; y: number; width: number; height: number }
}

/**
 * Draws a building up close: a brick wall with a ledge and a water tank, rows
 * of dark windows, and one lit window in the first column, where a laptop
 * runs rcode.
 */
export function drawBuilding({ width, height }: Size): Building {
  const random = randomFrom(31)
  const columns = [10, 42, 74, 106].filter((x) => x + 22 <= width - 6)
  const rows = [22, 56, 90].filter((y) => y + 26 <= height)
  const top = 6
  const building: Building = {
    wall: rect(0, top, width, height - top),
    bricks: "",
    trim:
      rect(-2, top, width + 4, 3) +
      // A water tank on the roof, on legs.
      rect(width - 34, top - 12, 16, 9) +
      rect(width - 33, top - 13, 14, 1) +
      rect(width - 32, top - 3, 1, 3) +
      rect(width - 21, top - 3, 1, 3),
    glass: "",
    lit: "",
    glow: [],
    shade: rect(0, top + 3, width, 2) + rect(0, top + 5, 3, height - top - 5),
    laptop: "",
    screen: "",
    sidebar: "",
    message: "",
    window: { x: 0, y: 0, width: 22, height: 26 },
  }

  for (let y = top + 4; y < height; y += 3)
    for (let x = (y / 3) % 2 === 0 ? 0 : 3; x < width; x += 6)
      if (random() < 0.22) building.bricks += rect(x, y, 4, 1)

  rows.forEach((y, row) => {
    columns.forEach((x, column) => {
      const isLit = row === 1 && column === 0
      building.trim += rect(x - 2, y - 2, 26, 2) + rect(x - 3, y + 26, 28, 2)
      building.trim += rect(x - 2, y, 2, 26) + rect(x + 22, y, 2, 26)
      building.trim += rect(x + 10, y, 2, 26)
      const panes = rect(x, y, 10, 26) + rect(x + 12, y, 10, 26)
      if (!isLit) {
        building.glass += panes
        return
      }
      building.window = { x: x - 2, y: y - 2, width: 26, height: 30 }
      building.lit += panes
      building.glow = [18, 12, 6].map((spread) =>
        rounded(
          x - spread,
          y - spread,
          22 + spread * 2,
          26 + spread * 2,
          spread
        )
      )
      // The laptop, seen from behind its screen's corner, on the sill.
      building.laptop += rect(x + 2, y + 13, 16, 11) + rect(x, y + 24, 20, 2)
      building.screen += rect(x + 3, y + 14, 14, 9)
      building.sidebar += rect(x + 3, y + 14, 4, 9)
      building.message += rect(x + 10, y + 15, 6, 2)
    })
  })
  return building
}
