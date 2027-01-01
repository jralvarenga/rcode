import data from "./frames.json"

/**
 * Everything the cat can do, one animation each. `mascot/build-frames.ts`
 * makes `frames.json` from the mascot pack, which names them the same.
 */
export type CatAnimation =
  | "idle"
  | "tail-flick"
  | "ear-twitch"
  | "look-around"
  | "stretch"
  | "paw-wave"
  | "purr"
  | "nap"
  | "yawn"
  | "happy-hop"
  | "thinking"
  | "planning"
  | "coding"
  | "reading"
  | "searching"
  | "debugging"
  | "testing"
  | "terminal"
  | "git-commit"
  | "syncing"
  | "delegating"
  | "awaiting-approval"
  | "success"
  | "error"
  | "loading"

/** A color of the drawing, by its theme token (`--cat-*`). */
export type CatColor =
  | "ink"
  | "shade"
  | "outline"
  | "fur"
  | "tan"
  | "pink"
  | "cream"
  | "iris"
  | "steel"
  | "sage"
  | "stone"
  | "coral"

export type CatFrame = {
  /** How long it shows, at normal speed. */
  ms: number
  /** One path per color, drawn in this order. */
  paths: { color: CatColor; d: string }[]
}

type Encoded = {
  palette: CatColor[]
  animations: Record<
    CatAnimation,
    { name: string; frames: { ms: number; rects: [number, string][] }[] }
  >
}

const source = data as Encoded

/**
 * The drawing's units per side. The art is 32 pixels square with half-pixel
 * details, so a unit is half a pixel.
 */
export const CAT_UNITS = 64
/**
 * Where the cat stands, in units from the top. Tails and props, like the
 * keyboard she types on, can hang below it.
 */
export const CAT_FLOOR = 52

/** One character for each number from 0 to 63, as the build writes them. */
const DIGITS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_"

/**
 * Reads a color's rectangles back into a path. Each is four characters: its
 * left, top, width less one and height less one.
 */
export function decodeRects(rects: string): string {
  let d = ""
  for (let at = 0; at + 3 < rects.length; at += 4) {
    const [x, y, w, h] = [0, 1, 2, 3].map((offset) =>
      DIGITS.indexOf(rects.charAt(at + offset))
    ) as [number, number, number, number]
    d += `M${x} ${y}h${w + 1}v${h + 1}h-${w + 1}z`
  }
  return d
}

const decoded = new Map<CatAnimation, CatFrame[]>()

/** An animation's frames, read the first time it plays. */
export function catFrames(animation: CatAnimation): CatFrame[] {
  const cached = decoded.get(animation)
  if (cached) return cached
  const frames = source.animations[animation].frames.map(({ ms, rects }) => ({
    ms,
    paths: rects.map(([color, encoded]) => ({
      color: source.palette[color] as CatColor,
      d: decodeRects(encoded),
    })),
  }))
  decoded.set(animation, frames)
  return frames
}

const lifts = new Map<CatAnimation, number>()

/**
 * How far to raise an animation, in units, so it rests on the floor. Lying
 * poses, like her belly-up nap, are drawn lower than she stands: every frame
 * reaches below `CAT_FLOOR`. A tail or paw dipping in some frames only is
 * movement, and stays.
 */
export function catLift(animation: CatAnimation): number {
  const cached = lifts.get(animation)
  if (cached !== undefined) return cached
  const lowest = catFrames(animation).map(({ paths }) =>
    Math.max(
      ...paths.flatMap(({ d }) =>
        [...d.matchAll(/M\d+ (\d+)h\d+v(\d+)/g)].map(
          ([, y, h]) => Number(y) + Number(h)
        )
      )
    )
  )
  const lift = Math.max(0, Math.min(...lowest) - CAT_FLOOR)
  lifts.set(animation, lift)
  return lift
}

/** What the animation shows, for people who can't see it. */
export function catName(animation: CatAnimation): string {
  return source.animations[animation].name
}

/** How long one pass of the animation takes, at normal speed. */
export function catCycleMs(animation: CatAnimation): number {
  return source.animations[animation].frames.reduce(
    (total, { ms }) => total + ms,
    0
  )
}

export type CatStep = {
  /** The next frame that looks different. */
  index: number
  /** How long until it shows. */
  ms: number
}

/** Whether two frames draw the same picture. */
function looksSame(one: CatFrame, other: CatFrame): boolean {
  return (
    one.paths.length === other.paths.length &&
    one.paths.every(
      ({ color, d }, at) =>
        other.paths[at]?.color === color && other.paths[at]?.d === d
    )
  )
}

/**
 * When the picture changes after frame `index`, going round from the last
 * frame to the first: frames after it that look the same only add their time,
 * so nothing has to wake to show them. Null when every frame looks the same.
 */
export function nextChange(frames: CatFrame[], index: number): CatStep | null {
  const shown = frames[index]
  if (!shown) return null
  let ms = shown.ms
  for (let step = 1; step < frames.length; step++) {
    const at = (index + step) % frames.length
    const frame = frames[at] as CatFrame
    if (!looksSame(frame, shown)) return { index: at, ms }
    ms += frame.ms
  }
  return null
}
