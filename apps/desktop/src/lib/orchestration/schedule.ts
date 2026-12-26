// When scheduled tasks run. Follows T3 Code's Schedule.ts (MIT).
import type { Schedule } from "@/models/orchestration"

/** How late a daily run can still start, such as after opening rcode. */
const DAILY_GRACE_MS = 10 * 60_000

/**
 * When a task runs next, after `from`. An interval counts from the run that
 * was due, so a late one doesn't push back the others, and what already passed
 * is skipped.
 */
export function nextRun(
  schedule: Schedule,
  from: number,
  due?: number
): number | undefined {
  switch (schedule.type) {
    case "once": {
      const at = Date.parse(schedule.at)
      return at > from ? at : undefined
    }
    case "interval": {
      const every = schedule.everySeconds * 1000
      if (due === undefined) return from + every
      if (due > from) return due
      return from + every - ((from - due) % every)
    }
    case "daily": {
      const [hour = 0, minute = 0] = schedule.time.split(":").map(Number)
      const days = schedule.weekdays?.length ? schedule.weekdays : undefined
      for (let offset = 0; offset <= 7; offset += 1) {
        const at = new Date(from)
        // Set together, so a clock change can't move it to another day.
        at.setDate(at.getDate() + offset)
        at.setHours(hour, minute, 0, 0)
        if (at.getTime() <= from) continue
        if (days && !days.includes(at.getDay())) continue
        return at.getTime()
      }
      return undefined
    }
  }
}

/** Whether a run came so late that its moment is over. */
export function isMissed(
  schedule: Schedule,
  due: number,
  now: number
): boolean {
  return schedule.type === "daily" && now - due > DAILY_GRACE_MS
}

const units = [
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
] as const

const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

/** Says when a task runs, such as "Weekdays at 09:00". */
export function describeSchedule(schedule: Schedule): string {
  if (schedule.type === "interval") {
    const { everySeconds } = schedule
    const [unit, size] = units.find(
      ([, size]) => everySeconds % size === 0
    ) ?? ["second", 1]
    const count = everySeconds / size
    return count === 1 ? `Every ${unit}` : `Every ${count} ${unit}s`
  }
  if (schedule.type === "once") {
    return `Once, ${formatMoment(Date.parse(schedule.at))}`
  }
  const days = [...new Set(schedule.weekdays ?? [])].sort((a, b) => a - b)
  const when =
    days.length === 0 || days.length === 7
      ? "Every day"
      : days.join() === "1,2,3,4,5"
        ? "Weekdays"
        : days.map((day) => dayNames[day]).join(", ")
  return `${when} at ${schedule.time}`
}

/** Writes a moment short: its date and its time. */
export function formatMoment(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}
