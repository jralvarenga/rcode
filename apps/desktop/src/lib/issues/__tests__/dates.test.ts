import { expect, test } from "bun:test"

import {
  formatEstimate,
  fromDateField,
  isPast,
  readDate,
  readEstimate,
  toDateField,
} from "@/lib/issues/dates"

test("a date without a time is that day here", () => {
  expect(readDate("2026-05-04")?.getDate()).toBe(4)
  expect(toDateField(readDate("2026-05-04"))).toBe("2026-05-04")
  expect(readDate("soon")).toBeUndefined()
  expect(readDate(null)).toBeUndefined()
})

test("a date field goes to milliseconds and back", () => {
  const day = fromDateField("2026-05-04")
  expect(day?.on).toBe("2026-05-04")
  expect(toDateField(new Date(day?.at ?? 0))).toBe("2026-05-04")
  expect(fromDateField("")).toBeNull()
})

test("something is late once its day ends", () => {
  const due = new Date(2026, 4, 4)
  expect(isPast(due, new Date(2026, 4, 4, 18))).toBe(false)
  expect(isPast(due, new Date(2026, 4, 5, 1))).toBe(true)
})

test.each([
  ["1h 30m", 90],
  ["1.5h", 90],
  ["45m", 45],
  ["2", 120],
  ["0,5", 30],
])("reads the estimate %p", (text, minutes) => {
  expect(readEstimate(text)).toBe(minutes)
})

test("tells no estimate from a wrong one", () => {
  expect(readEstimate(" ")).toBeNull()
  expect(readEstimate("soon")).toBeUndefined()
  expect(readEstimate("0h")).toBeUndefined()
})

test("writes an estimate as people do", () => {
  expect(formatEstimate(90)).toBe("1h 30m")
  expect(formatEstimate(45)).toBe("45m")
  expect(formatEstimate(120)).toBe("2h")
})
