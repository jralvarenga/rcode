import { expect, test } from "bun:test"

import {
  clampSidebarWidth,
  parseSidebarWidth,
  sidebarWidth,
} from "@/lib/sidebar-width"

test("keeps a width inside the limits", () => {
  expect(clampSidebarWidth(-20)).toBe(sidebarWidth.min)
  expect(clampSidebarWidth(300.4)).toBe(300)
  expect(clampSidebarWidth(5000)).toBe(sidebarWidth.max)
})

test("restores a saved width", () => {
  expect(parseSidebarWidth("312")).toBe(312)
})

test("brings a saved width outside the limits back inside", () => {
  expect(parseSidebarWidth("10")).toBe(sidebarWidth.min)
  expect(parseSidebarWidth("900")).toBe(sidebarWidth.max)
})

test("starts at the default without a usable saved width", () => {
  expect(parseSidebarWidth(null)).toBe(sidebarWidth.default)
  expect(parseSidebarWidth("wide")).toBe(sidebarWidth.default)
})
