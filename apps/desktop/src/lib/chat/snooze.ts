import type { ListedChat } from "@/models/chat"

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
/** When "this evening" is, in local time. */
const EVENING_HOUR = 18
/** When a chat comes back in the morning, in local time. */
const MORNING_HOUR = 9
const MONDAY = 1

export type SnoozeChoice = {
  id: "hour" | "evening" | "tomorrow" | "monday"
  label: string
  until: Date
}

/** What decides whether a snoozed chat comes back. */
export type SnoozeState = Pick<ListedChat, "snoozedUntil" | "activity">

/** A day at an hour, in local time, so a change of clocks keeps the hour. */
function atHour(now: Date, days: number, hour: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour)
}

/**
 * The times a chat can be snoozed until: in an hour, this evening, tomorrow
 * morning and next Monday morning. This evening is left out once it's less
 * than an hour away, and next Monday on Sundays, when it's tomorrow.
 */
export function snoozeChoices(now: Date): SnoozeChoice[] {
  const evening = atHour(now, 0, EVENING_HOUR)
  const daysToMonday = (MONDAY - now.getDay() + 7) % 7 || 7
  return [
    {
      id: "hour" as const,
      label: "In 1 hour",
      until: new Date(now.getTime() + HOUR_MS),
    },
    ...(evening.getTime() - now.getTime() > HOUR_MS
      ? [{ id: "evening" as const, label: "This evening", until: evening }]
      : []),
    {
      id: "tomorrow" as const,
      label: "Tomorrow",
      until: atHour(now, 1, MORNING_HOUR),
    },
    ...(daysToMonday > 1
      ? [
          {
            id: "monday" as const,
            label: "Next Monday",
            until: atHour(now, daysToMonday, MORNING_HOUR),
          },
        ]
      : []),
  ]
}

/**
 * When a snoozed chat comes back, as short as it can be said: "6:00 PM" today,
 * "Tue 9:00 AM" within six days, "Jan 12 at 9:00 AM" after that.
 */
export function formatSnooze(until: Date, now: Date): string {
  // Made at each call, so they follow the zone the computer is in now.
  const isToday = until.toDateString() === now.toDateString()
  const isThisWeek = until.getTime() - now.getTime() < 6 * DAY_MS
  return new Intl.DateTimeFormat("en", {
    hour: "numeric",
    minute: "2-digit",
    ...(isToday
      ? {}
      : isThisWeek
        ? { weekday: "short" }
        : { month: "short", day: "numeric" }),
  }).format(until)
}

/** Whether a chat is snoozed, so it shows in Snoozed instead of its section. */
export function isSnoozed(
  chat: Pick<ListedChat, "snoozedUntil" | "archivedAt" | "settledAt">
): boolean {
  return Boolean(chat.snoozedUntil && !chat.archivedAt && !chat.settledAt)
}

/**
 * Whether a snoozed chat comes back: its time came, its agent started waiting
 * for an answer, or its agent stopped working. `before` is how it was at the
 * last look, missing at the first one.
 */
export function wakesUp(
  chat: SnoozeState,
  before: SnoozeState | undefined,
  now: number
): boolean {
  if (!chat.snoozedUntil) return false
  if (chat.snoozedUntil.getTime() <= now) return true
  if (!before) return false
  const isWaiting = chat.activity === "waiting"
  return (
    (isWaiting && before.activity !== "waiting") ||
    (before.activity === "running" && chat.activity !== "running")
  )
}

/** A local time as a `datetime-local` field writes it: "2026-12-28T09:00". */
export function toFieldTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  return `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * Reads the local time a `datetime-local` field holds, only when it's still to
 * come.
 */
export function readFieldTime(value: string, now: Date): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return undefined
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0] = match
    .slice(1)
    .map(Number)
  const date = new Date(year, month - 1, day, hour, minute)
  return date.getTime() > now.getTime() ? date : undefined
}
