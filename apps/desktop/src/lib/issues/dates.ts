import type { IssueDay } from "@/models/issue"

const DAY_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Reads a tracker's date. One without a time is that day here: read as UTC, it
 * would be the day before west of Greenwich.
 */
export function readDate(value: string | null): Date | undefined {
  if (!value) return undefined
  const [, year, month, day] = DAY_ONLY.exec(value) ?? []
  const date = year
    ? new Date(Number(year), Number(month) - 1, Number(day))
    : new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** `May 4`, with the year when it isn't this one. */
export function formatDay(date: Date, now = new Date()): string {
  const isThisYear = date.getFullYear() === now.getFullYear()
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(isThisYear ? {} : { year: "numeric" }),
  })
}

/** Whether a day has ended, so what was due on it is late. */
export function isPast(date: Date, now = new Date()): boolean {
  const end = new Date(date)
  end.setHours(23, 59, 59, 999)
  return end < now
}

/** What a date field holds: `2026-05-04`. */
export function toDateField(date: Date | undefined): string {
  if (!date) return ""
  const pad = (part: number) => String(part).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** That day as the trackers take it, or `null` for an empty field. */
export function fromDateField(value: string): IssueDay | null {
  const date = readDate(value)
  return date ? { on: toDateField(date), at: date.getTime() } : null
}

/** `1h 30m`, `45m`, `2h`. */
export function formatEstimate(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = Math.round(minutes % 60)
  return [hours && `${hours}h`, rest && `${rest}m`].filter(Boolean).join(" ")
}

/**
 * Reads a time estimate as people write it: `1h 30m`, `1.5h`, `45m`, or plain
 * hours. `null` for none, `undefined` for what isn't one.
 */
export function readEstimate(text: string): number | null | undefined {
  const value = text.trim().toLowerCase().replaceAll(",", ".")
  if (!value) return null
  const plain = /^\d+(?:\.\d+)?$/.exec(value)
  if (plain) return Math.round(Number(value) * 60) || undefined
  const [, hours, minutes] =
    /^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*m)?$/.exec(value) ?? []
  if (hours === undefined && minutes === undefined) return undefined
  const total = Number(hours ?? 0) * 60 + Number(minutes ?? 0)
  return Math.round(total) || undefined
}
