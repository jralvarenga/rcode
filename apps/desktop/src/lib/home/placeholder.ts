import type { ContributionDay } from "@/models/github"

/** `YYYY-MM-DD` of a date in UTC, the way the heatmap reads days. */
function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/**
 * The past year as empty days, ending today, so the heatmap can lay out its
 * real grid and month names before GitHub answers. GitHub's year starts on
 * the Sunday 52 weeks back, and so does this one.
 */
export function placeholderYear(now = new Date()): ContributionDay[] {
  const today = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  )
  const start = new Date(today)
  start.setUTCDate(start.getUTCDate() - 52 * 7 - today.getUTCDay())
  const days: ContributionDay[] = []
  for (const day = start; day <= today; day.setUTCDate(day.getUTCDate() + 1)) {
    days.push({ date: utcDay(day), count: 0, level: 0 })
  }
  return days
}

const PREFIX = "rcode.home."

/**
 * What a section looked like last time, such as how many rows it had, so
 * its placeholder takes the same room. It's a convenience: anything it can't
 * read is `undefined`.
 */
export function readShape<T>(
  key: string,
  isShape: (value: unknown) => value is T
): T | undefined {
  try {
    const value: unknown = JSON.parse(
      localStorage.getItem(PREFIX + key) ?? "null"
    )
    return isShape(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** Keeps a section's shape for its next placeholder. */
export function keepShape(key: string, shape: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(shape))
  } catch {
    // Storage can be full or blocked; the placeholder just guesses then.
  }
}
