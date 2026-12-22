import type { UsageMetric } from "@/lib/usage/preferences"

// Figures follow the app's English text, and USD always reads "$", never
// the "US$" some locales use, even with a narrow symbol.
const locale = "en-US"
const compact = new Intl.NumberFormat(locale, {
  notation: "compact",
  maximumFractionDigits: 1,
})
const count = new Intl.NumberFormat(locale)
const money = new Intl.NumberFormat(locale, {
  style: "currency",
  currency: "USD",
})
const smallMoney = new Intl.NumberFormat(locale, {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 4,
})
const percent = new Intl.NumberFormat(locale, {
  style: "percent",
  maximumFractionDigits: 1,
})
const days = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
})
const hours = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  timeZone: "UTC",
})

/** Formats USD estimates and compact token counts. */
export function formatUsage(value: number | null, metric: UsageMetric): string {
  if (value === null) return "—"
  if (metric === "tokens") return compact.format(value)
  if (Math.abs(value) >= 0.01 || value === 0) return money.format(value)
  if (Math.abs(value) >= 0.0001) return smallMoney.format(value)
  return value < 0 ? ">−$0.0001" : "<$0.0001"
}

/** Formats the count of distinct sessions. */
export function formatSessions(sessions: number): string {
  return `${count.format(sessions)} ${sessions === 1 ? "session" : "sessions"}`
}

/** Formats a provider's share of the selected metric. */
export function formatShare(value: number, total: number): string {
  return percent.format(total > 0 ? value / total : 0)
}

/** Renders local wall-clock buckets without applying the system offset again. */
export function formatBucket(bucket: string, detail = false): string {
  const day = days.format(new Date(`${bucket.slice(0, 10)}T00:00:00Z`))
  if (bucket.length === 10) return day
  const hour = hours.format(new Date(`${bucket.slice(0, 16)}:00Z`))
  return detail ? `${day}, ${hour} (UTC${bucket.slice(16)})` : hour
}
