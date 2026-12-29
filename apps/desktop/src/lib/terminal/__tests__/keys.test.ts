import { expect, test } from "bun:test"

import { editingKeys } from "@/lib/terminal/keys"

function press(keys: string, code = "") {
  const parts = keys.split("+")
  return {
    key: parts.at(-1) ?? "",
    code,
    metaKey: parts.includes("cmd"),
    ctrlKey: parts.includes("ctrl"),
    altKey: parts.includes("alt"),
    shiftKey: parts.includes("shift"),
  }
}

test("editing keys move by line and word, but not in full-screen programs", () => {
  expect(editingKeys(press("cmd+ArrowLeft"), true, false)).toBe("\x01")
  expect(editingKeys(press("alt+ArrowRight"), true, false)).toBe("\x1bf")
  expect(editingKeys(press("cmd+Backspace"), true, false)).toBe("\x15")
  expect(editingKeys(press("cmd+ArrowLeft"), true, true)).toBeUndefined()
  expect(editingKeys(press("cmd+ArrowLeft"), false, false)).toBeUndefined()
  expect(editingKeys(press("ArrowLeft"), true, false)).toBeUndefined()
})
