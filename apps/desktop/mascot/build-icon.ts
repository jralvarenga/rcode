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
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { catFrames } from "@repo/ui/lib/mascot/frames"

const app = join(import.meta.dir, "..")
const icons = join(app, "src-tauri/icons")
const theme = readFileSync(
  join(app, "../../packages/ui/src/styles/globals.css"),
  "utf8"
)

/** macOS's grid: a tile of 824 in the middle of 1024. */
const TILE = { at: 100, size: 824, radius: 185 }
/** How big a unit of the cat is. Hers are 64 a side. */
const UNIT = 18
/** Her head and her body, without the tail beside it, which the corner cuts. */
const OUTLINE = "M0 0h48v38h-4v26h-44z"
/** Centers her, and leaves her paws under the tile's bottom edge. */
const CAT = { x: 512 - 32 * UNIT, y: 96 }

/** A token of the theme as a hex color, since the icon tools don't read oklch. */
function token(name: string, scope: ":root" | ".dark"): string {
  const block = theme.slice(theme.indexOf(`\n${scope} {`))
  const value = block.match(
    new RegExp(`--${name}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\)`)
  )
  if (!value) throw new Error(`There is no oklch color --${name} in ${scope}`)
  const [lightness, chroma, hue] = value.slice(1).map(Number) as [
    number,
    number,
    number,
  ]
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

/** Has Tauri draw an SVG, in all of its sizes or only the ones asked for. */
function render(name: string, svg: string, sizes: number[] = []): string {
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
