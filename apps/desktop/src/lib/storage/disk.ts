import { z } from "zod"

export const volumeSchema = z.object({
  freeBytes: z.number().int().nonnegative(),
  totalBytes: z.number().int().positive(),
  /** Whether rcode keeps its own data, chats included, on this volume. */
  hasData: z.boolean(),
})

export type Volume = z.infer<typeof volumeSchema>

/** `full` is when agents are about to fail, and the sidebar warns. */
export type DiskLevel = "ok" | "low" | "full"

export type DiskSpace = {
  level: DiskLevel
  /** The volume under the most pressure, or none when nothing could be read. */
  volume: Volume | undefined
  volumes: Volume[]
}

const rank: Record<DiskLevel, number> = { ok: 0, low: 1, full: 2 }
const GiB = 1024 ** 3
/** A level is left only well above where it was entered, so it doesn't flicker. */
const EXIT_RATIO = 1.25

/** Under 5 GiB or 5% is full, under 20 GiB or 15% is low. */
export function diskLevel(
  previous: DiskLevel,
  { freeBytes, totalBytes }: Pick<Volume, "freeBytes" | "totalBytes">
): DiskLevel {
  const below = (level: DiskLevel, limit: number) =>
    freeBytes < (rank[previous] >= rank[level] ? limit * EXIT_RATIO : limit)
  if (below("full", Math.min(5 * GiB, totalBytes * 0.05))) return "full"
  return below("low", Math.min(20 * GiB, totalBytes * 0.15)) ? "low" : "ok"
}

/** The volume under the most pressure decides, so a small full one isn't hidden. */
export function summarizeDisk(
  previous: DiskLevel,
  volumes: Volume[]
): DiskSpace {
  let volume: Volume | undefined
  let level: DiskLevel = "ok"
  for (const next of volumes) {
    const nextLevel = diskLevel(previous, next)
    if (
      !volume ||
      rank[nextLevel] > rank[level] ||
      (rank[nextLevel] === rank[level] && next.freeBytes < volume.freeBytes)
    ) {
      volume = next
      level = nextLevel
    }
  }
  return { level, volume, volumes }
}

export type DiskCell = "own" | "used" | "free"

/**
 * The disk as a row of equal cells: rcode's, the rest of what is used, and
 * what is free. Anything that is there gets a cell, however small it is.
 */
export function diskCells(
  { freeBytes, totalBytes }: Pick<Volume, "freeBytes" | "totalBytes">,
  ownBytes: number,
  count: number
): DiskCell[] {
  const cells = (bytes: number, max: number) =>
    bytes > 0
      ? Math.min(max, Math.max(1, Math.round((bytes / totalBytes) * count)))
      : 0
  const hasOther = totalBytes - freeBytes - ownBytes > 0 ? 1 : 0
  const free = cells(freeBytes, count - hasOther - (ownBytes > 0 ? 1 : 0))
  const own = cells(ownBytes, count - free - hasOther)
  return Array.from({ length: count }, (_, index) => {
    if (index < own) return "own"
    return index < count - free ? "used" : "free"
  })
}

export type DiskHide = "untilClear" | "hour" | "tomorrow"

/** When the warning may show again, or `null` until the disk has room. */
export type DiskDismissal = { until: number | null }

const HOUR = 60 * 60 * 1000

export function dismissDisk(hide: DiskHide, now: number): DiskDismissal {
  if (hide === "untilClear") return { until: null }
  return { until: hide === "hour" ? now + HOUR : tomorrowMorning(now) }
}

/** Whether the warning shows, and the dismissal that still holds. */
export function diskWarning(
  level: DiskLevel,
  dismissal: DiskDismissal | null,
  now: number
): { isShown: boolean; dismissal: DiskDismissal | null } {
  const holds =
    dismissal !== null &&
    (dismissal.until === null ? level === "full" : now < dismissal.until)
  return {
    isShown: level === "full" && !holds,
    dismissal: holds ? dismissal : null,
  }
}

/** 9:00 the next local day. */
function tomorrowMorning(now: number): number {
  const date = new Date(now)
  // Hour first: moving a late time a day can land in a DST gap.
  date.setHours(9, 0, 0, 0)
  date.setDate(date.getDate() + 1)
  return date.getTime()
}

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const units = ["B", "KB", "MB", "GB", "TB"]

/** Sizes the way macOS shows them, in powers of 1000. */
export function formatBytes(bytes: number): string {
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log10(Math.max(1, bytes)) / 3)
  )
  return `${number.format(bytes / 1000 ** index)} ${units[index]}`
}
