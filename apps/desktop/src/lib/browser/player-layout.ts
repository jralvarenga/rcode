// Adapted from T3 Code's floating preview (MIT, Copyright (c) 2026 T3 Tools
// Inc.): its sizes, its corner and how it keeps its shape when it's resized.
// See THIRD_PARTY_NOTICES.
import type { Size } from "@/lib/browser/viewport"

export type Frame = { x: number; y: number } & Size
export type Direction = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw"

/** The space it keeps from the edges. */
export const GAP = 12
const DEFAULT_BOX = 320
const MIN: Size = { width: 240, height: 150 }

const between = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), Math.max(min, max))

/** The widest and narrowest it can be, with the shape of what it shows. */
function widths(source: Size, room: Size): { min: number; max: number } {
  const ratio = source.width / source.height
  const max = Math.max(
    1,
    Math.min(room.width - GAP * 2, (room.height - GAP * 2) * ratio)
  )
  // A tall page is held by its height, so it can be narrower.
  return { min: Math.min(MIN.width, MIN.height * ratio, max), max }
}

function inRoom(frame: Frame, room: Size): Frame {
  return {
    ...frame,
    x: between(frame.x, GAP, room.width - frame.width - GAP),
    y: between(frame.y, GAP, room.height - frame.height - GAP),
  }
}

/** Where the player goes: where it was put, or the top right corner. */
export function placeFrame(
  place: { x: number; y: number; width: number } | undefined,
  source: Size,
  room: Size
): Frame {
  const ratio = source.width / source.height
  const { min, max } = widths(source, room)
  const wanted = place?.width ?? Math.min(DEFAULT_BOX, DEFAULT_BOX * ratio)
  const width = Math.round(between(wanted, min, max))
  const height = Math.round(width / ratio)
  const x = place?.x ?? room.width - width - GAP
  return inRoom({ x, y: place?.y ?? GAP, width, height }, room)
}

export function moveFrame(
  start: Frame,
  by: { x: number; y: number },
  room: Size
): Frame {
  return inRoom({ ...start, x: start.x + by.x, y: start.y + by.y }, room)
}

/** Resizes from an edge or corner, and the ones across from it stay put. */
export function resizeFrame(
  start: Frame,
  direction: Direction,
  by: { x: number; y: number },
  source: Size,
  room: Size
): Frame {
  const ratio = source.width / source.height
  const isWest = direction.includes("w")
  const isNorth = direction.includes("n")
  const right = start.x + start.width
  const bottom = start.y + start.height
  const across =
    direction === "n" || direction === "s"
      ? 0
      : start.width + (isWest ? -by.x : by.x)
  const down =
    direction === "e" || direction === "w"
      ? 0
      : (start.height + (isNorth ? -by.y : by.y)) * ratio
  const { min, max } = widths(source, room)
  const free = Math.min(
    max,
    isWest ? right - GAP : room.width - GAP - start.x,
    (isNorth ? bottom - GAP : room.height - GAP - start.y) * ratio
  )
  const width = Math.round(between(Math.max(across, down), min, free))
  const height = Math.round(width / ratio)
  return {
    x: isWest ? right - width : start.x,
    y: isNorth ? bottom - height : start.y,
    width,
    height,
  }
}
