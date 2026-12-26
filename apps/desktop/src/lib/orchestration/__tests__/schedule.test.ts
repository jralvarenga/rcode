import { expect, test } from "bun:test"

import {
  describeSchedule,
  isMissed,
  nextRun,
} from "@/lib/orchestration/schedule"
import { scheduleSchema } from "@/models/orchestration"

/** Thursday, January 1st, on this computer's clock. */
const at = (hour: number, minute = 0, day = 1) =>
  new Date(2026, 0, day, hour, minute).getTime()
const MINUTE = 60_000

test("an interval keeps its rhythm after a late run and skips what passed", () => {
  const every = { type: "interval", everySeconds: 600 } as const
  expect(nextRun(every, at(9))).toBe(at(9, 10))
  // 3 minutes late, so the one after is still on time.
  expect(nextRun(every, at(9, 13), at(9, 10))).toBe(at(9, 20))
  // Two hours asleep is one run, not twelve.
  expect(nextRun(every, at(11, 4), at(9, 10))).toBe(at(11, 10))
  expect(isMissed(every, at(9, 10), at(11, 4))).toBe(false)
})

test("a daily one runs at its time on its days", () => {
  const daily = { type: "daily", time: "09:00" } as const
  expect(nextRun(daily, at(8))).toBe(at(9))
  expect(nextRun(daily, at(9))).toBe(at(9, 0, 2))
  const weekdays = { ...daily, weekdays: [1, 2, 3, 4, 5] }
  expect(nextRun(weekdays, at(10, 0, 2))).toBe(at(9, 0, 5))
  // Only today, whose time passed: the same day next week.
  expect(nextRun({ ...daily, weekdays: [4] }, at(10))).toBe(at(9, 0, 8))
})

test("a daily run that is late by more than a little is left out", () => {
  const daily = { type: "daily", time: "09:00" } as const
  expect(isMissed(daily, at(9), at(9) + 5 * MINUTE)).toBe(false)
  expect(isMissed(daily, at(9), at(14))).toBe(true)
})

test("one that runs once has no next run after it", () => {
  const once = { type: "once", at: new Date(at(9)).toISOString() } as const
  expect(nextRun(once, at(8))).toBe(at(9))
  expect(nextRun(once, at(9))).toBeUndefined()
  // Late because rcode was closed, it still runs.
  expect(isMissed(once, at(9), at(14))).toBe(false)
})

test("says when it runs", () => {
  const say = (schedule: unknown) =>
    describeSchedule(scheduleSchema.parse(schedule))
  expect(say({ type: "interval", everySeconds: 3600 })).toBe("Every hour")
  expect(say({ type: "interval", everySeconds: 5400 })).toBe("Every 90 minutes")
  expect(say({ type: "daily", time: "09:00" })).toBe("Every day at 09:00")
  expect(say({ type: "daily", time: "09:00", weekdays: [5, 1, 2, 3, 4] })).toBe(
    "Weekdays at 09:00"
  )
  expect(say({ type: "daily", time: "18:30", weekdays: [6, 0] })).toBe(
    "Sun, Sat at 18:30"
  )
})

test("refuses times and intervals that can't work", () => {
  const isValid = (schedule: unknown) =>
    scheduleSchema.safeParse(schedule).success
  expect(isValid({ type: "interval", everySeconds: 5 })).toBe(false)
  expect(isValid({ type: "daily", time: "9:00" })).toBe(false)
  expect(isValid({ type: "daily", time: "24:00" })).toBe(false)
  expect(isValid({ type: "once", at: "2026-01-01T09:00:00" })).toBe(false)
  expect(isValid({ type: "once", at: "2026-01-01T09:00:00-06:00" })).toBe(true)
})
