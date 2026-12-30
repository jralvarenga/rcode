import { expect, test } from "bun:test"

import { formatSince } from "@/lib/utils"

const now = new Date("2026-06-15T12:00:00")
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000)

test("says how long ago something was inside a sentence", () => {
  expect(formatSince(now, now)).toBe("just now")
  expect(formatSince(ago(5), now)).toBe("5m ago")
  expect(formatSince(ago(3 * 24 * 60), now)).toBe("3d ago")
  expect(formatSince(ago(60 * 24 * 60), now)).toStartWith("on ")
})
