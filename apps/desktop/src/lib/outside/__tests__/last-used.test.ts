import { expect, test } from "bun:test"

import { describeLastUse, endsSoon } from "../last-used"

const now = new Date(2026, 11, 29, 12)
const hour = 60 * 60_000

test("says when an app was last used", () => {
  const before = (ms: number) => describeLastUse(now.getTime() - ms, now)
  expect(before(5_000)).toBe("Used just now")
  expect(before(2 * hour)).toBe("Used 2h ago")
  expect(before(8 * 24 * hour)).toBe("Used 1w ago")
  expect(before(60 * 24 * hour)).toStartWith("Last used ")
})

test("a sign-in ends soon in its last three days", () => {
  expect(endsSoon(now.getTime() + 71 * hour, now)).toBe(true)
  expect(endsSoon(now.getTime() + 73 * hour, now)).toBe(false)
})
