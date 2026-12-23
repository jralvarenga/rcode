import { expect, test } from "bun:test"

import { monthLabels, streaks, toWeeks } from "@/lib/home/heatmap"
import type { ContributionDay } from "@/models/github"

/** Consecutive days from `start`, with these counts. */
function days(start: string, counts: number[]): ContributionDay[] {
  const from = new Date(`${start}T00:00:00Z`).getTime()
  return counts.map((count, index) => ({
    date: new Date(from + index * 86_400_000).toISOString().slice(0, 10),
    count,
    level: count ? 1 : 0,
  }))
}

test("lays days out in weeks that start on Sunday", () => {
  // 2026-12-16 is a Wednesday.
  const weeks = toWeeks(days("2026-12-16", [1, 2, 3, 4, 5, 6, 7, 8]))
  expect(weeks).toHaveLength(2)
  expect(weeks[0]?.slice(0, 3)).toEqual([null, null, null])
  expect(weeks[0]?.[3]?.date).toBe("2026-12-16")
  expect(weeks[1]?.[0]?.date).toBe("2026-12-20")
  expect(weeks[1]?.slice(4)).toEqual([null, null, null])
})

test("names months above the week they start in, without crowding", () => {
  const weeks = toWeeks(days("2026-01-04", Array(70).fill(0)))
  const labels = monthLabels(weeks)
  expect(labels.map(({ label }) => label)).toEqual(["Jan", "Feb", "Mar"])
  expect(labels[1]?.week).toBe(4)
  // The year starts on Dec 27, and January takes the first label's place.
  const late = monthLabels(toWeeks(days("2026-12-27", Array(14).fill(0))))
  expect(late).toEqual([{ week: 1, label: "Jan" }])
})

test("counts the current streak even before today's first contribution", () => {
  expect(streaks(days("2026-12-01", [1, 1, 1, 0, 2, 3, 1, 0]))).toEqual({
    current: 3,
    longest: 3,
  })
  expect(streaks(days("2026-12-01", [1, 0, 0]))).toEqual({
    current: 0,
    longest: 1,
  })
  expect(streaks([])).toEqual({ current: 0, longest: 0 })
})
