import type { ContributionDay } from "@/models/github"

export type HeatmapWeek = (ContributionDay | null)[]

export type MonthLabel = { week: number; label: string }

const monthFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  timeZone: "UTC",
})

/** Reads a `YYYY-MM-DD` date at midnight UTC, so no time zone shifts it. */
export function parseDay(date: string): Date {
  return new Date(`${date}T00:00:00Z`)
}

/**
 * Lays days out in columns of seven, Sunday on top. The first and last
 * weeks can be partial, so their missing days are `null`.
 */
export function toWeeks(days: readonly ContributionDay[]): HeatmapWeek[] {
  const weeks: HeatmapWeek[] = []
  let week: HeatmapWeek = []
  for (const day of days) {
    const weekday = parseDay(day.date).getUTCDay()
    if (weekday === 0 && week.length) {
      weeks.push(week)
      week = []
    }
    if (!week.length) week = Array.from({ length: weekday }, () => null)
    week.push(day)
  }
  if (week.length) {
    while (week.length < 7) week.push(null)
    weeks.push(week)
  }
  return weeks
}

/**
 * Names each month above the week it starts in. A month that starts too
 * close to the previous label is skipped, so names never overlap, except
 * that the first one gives way: the year starts partway through it.
 */
export function monthLabels(
  weeks: readonly HeatmapWeek[],
  minGap = 3
): MonthLabel[] {
  const labels: MonthLabel[] = []
  let lastMonth = -1
  weeks.forEach((week, index) => {
    const first = week.find((day) => day !== null)
    if (!first) return
    const date = parseDay(first.date)
    const month = date.getUTCMonth()
    if (month === lastMonth) return
    lastMonth = month
    const label = { week: index, label: monthFormat.format(date) }
    const previous = labels.at(-1)
    if (!previous || index - previous.week >= minGap) labels.push(label)
    // The year starts partway through a month, which gives way to the next.
    else if (previous.week === 0) labels[0] = label
  })
  return labels
}

/**
 * The longest run of days with contributions, and the run that reaches
 * today. Today may not have any yet, so a run that ended yesterday counts.
 */
export function streaks(days: readonly ContributionDay[]): {
  current: number
  longest: number
} {
  let longest = 0
  let run = 0
  for (const day of days) {
    run = day.count > 0 ? run + 1 : 0
    longest = Math.max(longest, run)
  }
  let current = 0
  const last = days.length - 1
  const start = days[last]?.count === 0 ? last - 1 : last
  for (let index = start; index >= 0 && (days[index]?.count ?? 0) > 0; index--)
    current++
  return { current, longest }
}
