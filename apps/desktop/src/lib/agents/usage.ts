import type { ContextUsage, UsageLimit } from "@/models/agents/usage"

const HOUR = 60
const DAY = 24 * HOUR
const MINUTE_MS = 60_000

const WARNING_FROM = 75
const CRITICAL_FROM = 90

export type UsageLevel = "normal" | "warning" | "critical"

export const usageTextClass: Record<UsageLevel, string> = {
  normal: "text-foreground",
  warning: "text-warning",
  critical: "text-destructive",
}

export function usageLevel(percent: number): UsageLevel {
  if (percent >= CRITICAL_FROM) return "critical"
  return percent >= WARNING_FROM ? "warning" : "normal"
}

const tokenFormat = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
})
const resetFormat = new Intl.DateTimeFormat("en", {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
})

/** Names a limit after its window: "5-hour limit", "Weekly limit · Opus". */
export function limitName({ windowMinutes, scope }: UsageLimit): string {
  const name = windowName(windowMinutes)
  return scope ? `${name} · ${scope}` : name
}

function windowName(minutes: number | null): string {
  if (!minutes) return "Usage limit"
  if (minutes === 7 * DAY) return "Weekly limit"
  if (minutes % DAY === 0) return `${minutes / DAY}-day limit`
  if (minutes % HOUR === 0) return `${minutes / HOUR}-hour limit`
  return `${minutes}-minute limit`
}

/** Says when a limit starts over: "Resets in 2h 14m", "Resets Mon 1:00 AM". */
export function resetText(resetsAt: Date, now = Date.now()): string {
  const minutes = Math.ceil((resetsAt.getTime() - now) / MINUTE_MS)
  if (minutes <= 0) return "Resets now"
  if (minutes >= DAY) return `Resets ${resetFormat.format(resetsAt)}`
  const hours = Math.floor(minutes / HOUR)
  const rest = `${minutes % HOUR}m`
  return `Resets in ${hours ? `${hours}h ${rest}` : rest}`
}

export function formatTokens(tokens: number): string {
  return tokenFormat.format(tokens)
}

/** Returns how full the context window is, from 0 to 100. */
export function contextPercent({
  usedTokens,
  maxTokens,
}: ContextUsage): number {
  return maxTokens > 0 ? clampPercent((usedTokens / maxTokens) * 100) : 0
}

export function clampPercent(percent: number): number {
  return Math.min(100, Math.max(0, percent))
}
