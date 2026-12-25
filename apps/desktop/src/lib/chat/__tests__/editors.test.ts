import { expect, test } from "bun:test"

import { defaultApp } from "@/lib/chat/editors"

const cursor = { id: "cursor", name: "Cursor" }
const zed = { id: "zed", name: "Zed" }
const files = { id: "files", name: "Finder" }

test("opens in the first installed editor until one is chosen", () => {
  expect(defaultApp([cursor, zed, files], undefined)).toBe(cursor)
  expect(defaultApp([cursor, zed, files], "zed")).toBe(zed)
  expect(defaultApp([cursor, zed, files], "files")).toBe(files)
})

test("falls back when the chosen editor was removed", () => {
  expect(defaultApp([cursor, files], "zed")).toBe(cursor)
  expect(defaultApp([files], "zed")).toBe(files)
})
