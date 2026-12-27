import type { UsageLimit } from "@/models/agents/usage"
import type { ReachedLimit } from "@/models/chat"

const MINUTE_MS = 60_000
const HOUR = 60
const DAY = 24 * HOUR
const WEEK_MS = 7 * DAY * MINUTE_MS
/** CLIs round what they report, so a used up limit can read as 99%. */
const USED_UP_FROM = 99

const timeFormat = new Intl.DateTimeFormat("en", {
  hour: "numeric",
  minute: "2-digit",
})
const dayFormat = new Intl.DateTimeFormat("en", {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
})
const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
})

/** Whether a chat waits for a plan limit that is known to reset. */
export function isLimited(
  limit: ReachedLimit | undefined
): limit is ReachedLimit & { resetsAt: number } {
  return limit?.resetsAt !== undefined && !limit.isOver
}

/** Whether a chat a plan limit stopped comes back by itself when it resets. */
export function isDueBack(limit: ReachedLimit | undefined): boolean {
  return isLimited(limit) && Boolean(limit.resumes || limit.isSnoozed)
}

/** Names the limit after its window: "5-hour limit", "Weekly limit". */
export function limitLabel({ windowMinutes }: ReachedLimit): string {
  if (!windowMinutes) return "Usage limit"
  if (windowMinutes === 7 * DAY) return "Weekly limit"
  if (windowMinutes % DAY === 0) return `${windowMinutes / DAY}-day limit`
  if (windowMinutes % HOUR === 0) return `${windowMinutes / HOUR}-hour limit`
  return "Usage limit"
}

/** When a limit resets: "4:16 PM", "Mon 1:00 AM" or "Jan 12". */
export function formatReset(resetsAt: number, now: number): string {
  const date = new Date(resetsAt)
  if (date.toDateString() === new Date(now).toDateString()) {
    return timeFormat.format(date)
  }
  return (resetsAt - now < WEEK_MS ? dayFormat : dateFormat).format(date)
}

/** The largest unit left until a limit resets, for a narrow column: "2h". */
export function formatWait(resetsAt: number, now: number): string {
  const minutes = minutesLeft(resetsAt, now)
  if (minutes >= DAY) return `${Math.floor(minutes / DAY)}d`
  if (minutes >= HOUR) return `${Math.floor(minutes / HOUR)}h`
  return `${minutes}m`
}

/** How long until a limit resets: "1h 36m", "3d 4h". */
export function formatCountdown(resetsAt: number, now: number): string {
  const minutes = minutesLeft(resetsAt, now)
  if (minutes >= DAY) {
    return `${Math.floor(minutes / DAY)}d ${Math.floor((minutes % DAY) / HOUR)}h`
  }
  if (minutes >= HOUR)
    return `${Math.floor(minutes / HOUR)}h ${minutes % HOUR}m`
  return `${minutes}m`
}

function minutesLeft(resetsAt: number, now: number): number {
  return Math.max(1, Math.ceil((resetsAt - now) / MINUTE_MS))
}

/** One line on a limit: "5-hour limit reached, resets 4:16 PM". */
export function describeLimit(limit: ReachedLimit, now = Date.now()): string {
  const label = limitLabel(limit)
  if (limit.isOver) return `${label} has reset`
  if (!limit.resetsAt) return `${label} reached`
  const verb = limit.resumes ? "resumes" : "resets"
  return `${label} reached, ${verb} ${formatReset(limit.resetsAt, now)}`
}

/**
 * Finds the plan limit that is used up, for CLIs that don't say which one
 * stopped them. With several, the last to reset is the one to wait for. One
 * for a single model only counts when none covers the whole plan.
 */
export function findUsedUp(
  limits: readonly UsageLimit[],
  now: number
): Pick<ReachedLimit, "resetsAt" | "windowMinutes"> | undefined {
  const usedUp = limits.flatMap(
    ({ resetsAt, usedPercent, windowMinutes, scope }) =>
      resetsAt && usedPercent >= USED_UP_FROM && resetsAt.getTime() > now
        ? [
            {
              resetsAt: resetsAt.getTime(),
              windowMinutes: windowMinutes ?? undefined,
              scope,
            },
          ]
        : []
  )
  const general = usedUp.filter(({ scope }) => !scope)
  const [last] = (general.length ? general : usedUp).toSorted(
    (a, b) => b.resetsAt - a.resetsAt
  )
  return last && { resetsAt: last.resetsAt, windowMinutes: last.windowMinutes }
}
