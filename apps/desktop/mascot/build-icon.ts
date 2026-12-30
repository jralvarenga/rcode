/**
 * Draws the app icon, the favicons, the landing page's too, and the cat of the
 * sign-in page for other apps: `bun mascot/build-icon.ts` from `apps/desktop`.
 * Run it again when the cat or the theme's colors change.
 *
 * It's the cat from the chest up, on the dark theme's background. macOS wants
 * its icons with an empty margin around the tile, so `icon.icns` has one, and
 * the rest fill their square. It needs macOS, for `iconutil`.
 */
import { execFileSync } from "node:child_process"
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { catFrames } from "@repo/ui/lib/mascot/frames"
import { app, render as renderIn, token } from "./draw"

const icons = join(app, "src-tauri/icons")

/** macOS's grid: a tile of 824 in the middle of 1024. */
const TILE = { at: 100, size: 824, radius: 185 }
/** How big a unit of the cat is. Hers are 64 a side. */
const UNIT = 18
/** Her head and her body, without the tail beside it, which the corner cuts. */
const OUTLINE = "M0 0h48v38h-4v26h-44z"
/** Centers her, and leaves her paws under the tile's bottom edge. */
const CAT = { x: 512 - 32 * UNIT, y: 96 }

const cat = catFrames("idle")[0]
  ?.paths.map(
    ({ color, d }) =>
      `<path fill="${token(`cat-${color}`, ":root")}" d="${d}"/>`
  )
  .join("\n")

function draw(viewBox: string): string {
  const { at, size, radius } = TILE
  const tile = `x="${at}" y="${at}" width="${size}" height="${size}" rx="${radius}"`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
<title>rcode</title>
<defs>
<clipPath id="tile"><rect ${tile}/></clipPath>
<clipPath id="body"><path d="${OUTLINE}"/></clipPath>
</defs>
<rect ${tile} fill="${token("background", ".dark")}"/>
<g clip-path="url(#tile)">
<g transform="translate(${CAT.x} ${CAT.y}) scale(${UNIT})" shape-rendering="crispEdges"><g clip-path="url(#body)">
${cat}
</g></g>
</g>
<rect x="${at + 2}" y="${at + 2}" width="${size - 4}" height="${size - 4}" rx="${radius - 2}" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="4"/>
</svg>
`
}

/**
 * The pictures in `icon.icns`, by their size in pixels. The ones of 16 and 32
 * are left out: the margin isn't a whole number of pixels there, so macOS
 * doesn't recognize the tile and puts it on a grey one. It scales these down
 * instead.
 */
const MAC_PICTURES: [name: string, pixels: number][] = [
  ["32x32@2x", 64],
  ["128x128", 128],
  ["128x128@2x", 256],
  ["256x256", 256],
  ["256x256@2x", 512],
  ["512x512", 512],
  ["512x512@2x", 1024],
]

const work = mkdtempSync(join(tmpdir(), "rcode-icon-"))
const render = (name: string, svg: string, sizes?: number[]) =>
  renderIn(work, name, svg, sizes)

try {
  const filled = draw(`${TILE.at} ${TILE.at} ${TILE.size} ${TILE.size}`)
  writeFileSync(join(app, "public/icon.svg"), filled)
  writeFileSync(join(app, "../landing/public/icon.svg"), filled)

  // The page is served by Rust, which has no way to read the theme. Her paws
  // end at 52, so she sits on what is under her.
  writeFileSync(
    join(app, "src-tauri/src/remote/outside/cat.svg"),
    `<svg class="cat" viewBox="0 0 64 52" shape-rendering="crispEdges" aria-hidden="true">\n${cat}\n</svg>\n`
  )

  // Tauri also makes icons for phones, which rcode doesn't have.
  const all = render("all", filled)
  const made = new Set(readdirSync(all))
  for (const name of readdirSync(icons)) {
    if (made.has(name)) copyFileSync(join(all, name), join(icons, name))
  }

  const sizes = [...new Set(MAC_PICTURES.map(([, pixels]) => pixels))]
  const mac = render("mac", draw("0 0 1024 1024"), sizes)
  const iconset = join(work, "icon.iconset")
  mkdirSync(iconset)
  for (const [name, pixels] of MAC_PICTURES) {
    copyFileSync(
      join(mac, `${pixels}x${pixels}.png`),
      join(iconset, `icon_${name}.png`)
    )
  }
  execFileSync("iconutil", [
    "--convert",
    "icns",
    iconset,
    "--output",
    join(icons, "icon.icns"),
  ])
} finally {
  rmSync(work, { recursive: true })
}
