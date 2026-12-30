/**
 * Draws the window of the macOS DMG: `bun mascot/build-dmg.ts` from
 * `apps/desktop`. Run it again when the cat or her colors change.
 *
 * She walks from rcode to the Applications folder, which is where it has to be
 * dragged. Finder draws both icons, at the places in `tauri.macos.conf.json`.
 * It needs macOS, for `sips`.
 */
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { CAT_FLOOR, CAT_UNITS, catFrames } from "../src/lib/mascot/frames"
import config from "../src-tauri/tauri.macos.conf.json"
import { app, render, token } from "./draw"

const { windowSize, appPosition, applicationFolderPosition } =
  config.bundle.macOS.dmg
const { width, height } = windowSize
/** Two pixels for each point, for Retina screens. */
const SCALE = 2
/** Points for each unit of the cat, a whole number so her pixels stay crisp. */
const UNIT = 2
/** Tauri draws the icons this big. */
const ICON = 128
/**
 * Finder writes the icons' names in black or in white, by the person's theme.
 * Both read at this lightness.
 */
const BETWEEN = 0.57

const floor = appPosition.y + ICON / 2
const cat = {
  x: applicationFolderPosition.x - ICON / 2 - 8 - CAT_UNITS * UNIT,
  y: floor - CAT_FLOOR * UNIT,
}

/** She looks to the left in her frames, so she's drawn mirrored. */
const walking = catFrames("loading")[0]
  ?.paths.map(
    ({ color, d }) =>
      `<path fill="${token(`cat-${color}`, ":root")}" d="${d}"/>`
  )
  .join("")

/** A paw going right, in the cat's own pixels: the pad, then its toes. */
const PAW =
  "M0 2h4v5h-4zM4 3h1v3h-1zM4 0h2v2h-2zM6 2h2v2h-2zM6 5h2v2h-2zM4 7h2v2h-2z"
const steps = [0, 1, 2]
  .map((step) => {
    const x = appPosition.x + ICON / 2 + 16 + step * 28
    const y = floor - (step % 2 === 0 ? 34 : 14)
    return `<path transform="translate(${x} ${y}) scale(${UNIT})" d="${PAW}"/>`
  })
  .join("")

// Tauri only draws squares, so the window is the middle of one.
const top = (height - width) / 2
const scene = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${top} ${width} ${width}" shape-rendering="crispEdges">
<rect y="${top}" width="${width}" height="${width}" fill="${token("cat-sage", ":root", BETWEEN)}"/>
<g fill="${token("cat-shade", ":root")}">${steps}</g>
<g transform="translate(${cat.x + CAT_UNITS * UNIT} ${cat.y}) scale(${-UNIT} ${UNIT})">${walking}</g>
</svg>
`

const work = mkdtempSync(join(tmpdir(), "rcode-dmg-"))
try {
  const pixels = width * SCALE
  const square = join(
    render(work, "dmg", scene, [pixels]),
    `${pixels}x${pixels}.png`
  )
  const folder = join(app, "src-tauri/dmg")
  mkdirSync(folder, { recursive: true })
  const dpi = `${72 * SCALE}`
  execFileSync(
    "sips",
    [
      ...["--cropToHeightWidth", `${height * SCALE}`, `${pixels}`],
      ...["-s", "dpiWidth", dpi, "-s", "dpiHeight", dpi],
      ...[square, "--out", join(folder, "background.png")],
    ],
    { stdio: "ignore" }
  )
} finally {
  rmSync(work, { recursive: true })
}
