import { expect, test } from "bun:test"

import { fitPanel } from "@/lib/chat/panel-width"

test("a panel keeps its share of the window", () => {
  expect(fitPanel(0.5, 2000)).toBe(1000)
})

test("a narrower window leaves room for the chat and for the panel", () => {
  expect(fitPanel(0.83, 1000)).toBe(660)
  expect(fitPanel(0.18, 800)).toBe(360)
})
