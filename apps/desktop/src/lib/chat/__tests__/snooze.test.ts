import { afterAll, beforeAll, expect, test } from "bun:test"

import {
  formatSnooze,
  isSnoozed,
  readFieldTime,
  type SnoozeState,
  snoozeChoices,
  toFieldTime,
  wakesUp,
} from "@/lib/chat/snooze"

const HOUR_MS = 60 * 60 * 1000
const zone = process.env.TZ

// A zone with a change of clocks, so the tests mean the same on any computer.
beforeAll(() => {
  process.env.TZ = "America/New_York"
})
afterAll(() => {
  process.env.TZ = zone
})

function choices(now: Date): Record<string, string> {
  return Object.fromEntries(
    snoozeChoices(now).map(({ id, until }) => [id, toFieldTime(until)])
  )
}

test("offers an hour, this evening, tomorrow and next Monday on a weekday", () => {
  // A Tuesday afternoon.
  expect(choices(new Date(2026, 11, 29, 14, 20))).toEqual({
    hour: "2026-12-29T15:20",
    evening: "2026-12-29T18:00",
    tomorrow: "2026-12-30T09:00",
    monday: "2027-01-04T09:00",
  })
})

test("leaves this evening out once it's less than an hour away", () => {
  expect(choices(new Date(2026, 11, 29, 17, 0)).evening).toBeUndefined()
  expect(choices(new Date(2026, 11, 29, 21, 0)).evening).toBeUndefined()
  expect(choices(new Date(2026, 11, 29, 16, 59)).evening).toBe(
    "2026-12-29T18:00"
  )
})

test("leaves next Monday out on Sunday, when tomorrow is Monday", () => {
  const sunday = choices(new Date(2027, 0, 3, 10, 0))
  expect(sunday.tomorrow).toBe("2027-01-04T09:00")
  expect(sunday.monday).toBeUndefined()
})

test("on a Monday, next Monday is a week away", () => {
  expect(choices(new Date(2027, 0, 4, 8, 0)).monday).toBe("2027-01-11T09:00")
})

test("keeps 9:00 local time across a change of clocks", () => {
  // Clocks go forward at 2:00 on March 14, 2027.
  const saturday = new Date(2027, 2, 13, 20, 0)
  const tomorrow = snoozeChoices(saturday).find(({ id }) => id === "tomorrow")
  expect(tomorrow?.until.getHours()).toBe(9)
  expect(tomorrow && tomorrow.until.getTime() - saturday.getTime()).toBe(
    12 * HOUR_MS
  )
  // An hour is an hour, whatever the clock says then.
  const night = new Date(2027, 2, 14, 1, 30)
  const hour = snoozeChoices(night).find(({ id }) => id === "hour")
  expect(hour && toFieldTime(hour.until)).toBe("2027-03-14T03:30")
})

test("says when it comes back as briefly as the day allows", () => {
  const now = new Date(2026, 11, 29, 14, 20)
  expect(formatSnooze(new Date(2026, 11, 29, 18, 0), now)).toBe("6:00 PM")
  expect(formatSnooze(new Date(2026, 11, 30, 9, 0), now)).toBe("Wed 9:00 AM")
  expect(formatSnooze(new Date(2027, 0, 12, 9, 0), now)).toMatch(
    // Systems put the day and the time together in their own way.
    /^Jan 12(,| at) 9:00 AM$/
  )
})

test("reads a picked time only when it's still to come", () => {
  const now = new Date(2026, 11, 29, 14, 20)
  expect(readFieldTime("2026-12-29T14:30", now)).toEqual(
    new Date(2026, 11, 29, 14, 30)
  )
  expect(readFieldTime("2026-12-29T14:20", now)).toBeUndefined()
  expect(readFieldTime("2026-12-28T09:00", now)).toBeUndefined()
  expect(readFieldTime("", now)).toBeUndefined()
})

const now = new Date(2026, 11, 29, 14, 20).getTime()
const later = new Date(now + HOUR_MS)

function state(change: Partial<SnoozeState> = {}): SnoozeState {
  return { snoozedUntil: later, activity: undefined, ...change }
}

test("wakes a chat when its time comes, also one that passed meanwhile", () => {
  expect(wakesUp(state(), undefined, now)).toBe(false)
  expect(wakesUp(state(), undefined, later.getTime())).toBe(true)
  expect(wakesUp(state(), undefined, later.getTime() + 24 * HOUR_MS)).toBe(true)
})

test("wakes a chat when its agent needs an answer", () => {
  expect(wakesUp(state({ activity: "waiting" }), state(), now)).toBe(true)
  expect(
    wakesUp(state({ activity: "waiting" }), state({ activity: "running" }), now)
  ).toBe(true)
  // One snoozed while it waited stays snoozed.
  expect(
    wakesUp(state({ activity: "waiting" }), state({ activity: "waiting" }), now)
  ).toBe(false)
})

test("wakes a chat when its agent finishes or fails, but not while it works", () => {
  const working = state({ activity: "running" })
  expect(wakesUp(working, working, now)).toBe(false)
  expect(wakesUp(state(), working, now)).toBe(true)
  expect(wakesUp(state({ activity: "watching" }), working, now)).toBe(true)
  expect(wakesUp(state(), state(), now)).toBe(false)
})

test("never wakes a chat that isn't snoozed", () => {
  const awake = state({ snoozedUntil: undefined })
  expect(wakesUp(awake, state({ activity: "running" }), now)).toBe(false)
})

test("a settled or archived chat isn't listed as snoozed", () => {
  expect(isSnoozed({ snoozedUntil: later })).toBe(true)
  expect(isSnoozed({ snoozedUntil: later, settledAt: new Date(now) })).toBe(
    false
  )
  expect(isSnoozed({ snoozedUntil: later, archivedAt: new Date(now) })).toBe(
    false
  )
  expect(isSnoozed({})).toBe(false)
})
