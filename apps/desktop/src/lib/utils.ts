const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const WEEK = 7 * DAY

/**
 * Formats how long ago a date was in a compact form for dense lists:
 * `now`, `5m`, `12h`, `3d`, `2w`, then a short calendar date.
 */
export function formatRelativeTime(date: Date, now: Date = new Date()): string {
  const elapsed = Math.max(0, now.getTime() - date.getTime())
  if (elapsed < MINUTE) {
    return "now"
  }
  if (elapsed < HOUR) {
    return `${Math.floor(elapsed / MINUTE)}m`
  }
  if (elapsed < DAY) {
    return `${Math.floor(elapsed / HOUR)}h`
  }
  if (elapsed < WEEK) {
    return `${Math.floor(elapsed / DAY)}d`
  }
  if (elapsed < 5 * WEEK) {
    return `${Math.floor(elapsed / WEEK)}w`
  }
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

/** The same inside a sentence: `just now`, `5m ago`, `on Dec 3`. */
export function formatSince(date: Date, now: Date = new Date()): string {
  const time = formatRelativeTime(date, now)
  if (time === "now") return "just now"
  return /^\d+[a-z]$/.test(time) ? `${time} ago` : `on ${time}`
}
