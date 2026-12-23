import { expect, test } from "bun:test"

import { toWeeks } from "@/lib/home/heatmap"
import { placeholderYear } from "@/lib/home/placeholder"

test("the placeholder year is GitHub's 53 weeks, ending today", () => {
  // 2026-12-22 is a Tuesday.
  const days = placeholderYear(new Date(2026, 11, 22, 15, 30))
  expect(days[0]?.date).toBe("2025-12-21")
  expect(days.at(-1)?.date).toBe("2026-12-22")
  expect(days.every(({ count, level }) => count === 0 && level === 0)).toBe(
    true
  )
  const weeks = toWeeks(days)
  expect(weeks).toHaveLength(53)
  expect(weeks[0]?.[0]?.date).toBe("2025-12-21")
  expect(weeks.at(-1)?.slice(3)).toEqual([null, null, null, null])
})

test("on a Sunday the last week holds only today", () => {
  const weeks = toWeeks(placeholderYear(new Date(2026, 11, 20)))
  expect(weeks).toHaveLength(53)
  expect(weeks.at(-1)?.[0]?.date).toBe("2026-12-20")
})
