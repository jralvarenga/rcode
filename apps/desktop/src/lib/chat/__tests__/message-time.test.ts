import { expect, test } from "bun:test"

import { formatMessageTime } from "@/lib/chat/message-time"

const now = new Date(2026, 11, 27, 13, 50).getTime()
/** Some versions of ICU put a narrow space before AM and PM. */
const format = (...date: [number, number, number, number, number]) =>
  formatMessageTime(new Date(...date).getTime(), now).replace(/\s/g, " ")

test("a message says its time, and its day once that is over", () => {
  expect(format(2026, 11, 27, 13, 27)).toBe("1:27 PM")
  expect(format(2026, 11, 26, 23, 59)).toBe("Dec 26, 11:59 PM")
  expect(format(2025, 11, 27, 13, 27)).toBe("Dec 27, 2025, 1:27 PM")
})
