import { expect, test } from "bun:test"

import { editingKeys, isToggle, terminalAction } from "@/lib/terminal/keys"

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

test("⌘J toggles on macOS and Ctrl+J elsewhere", () => {
  expect(isToggle(press("cmd+j"), true)).toBe(true)
  expect(isToggle(press("ctrl+j"), true)).toBe(false)
  expect(isToggle(press("ctrl+j"), false)).toBe(true)
  expect(isToggle(press("cmd+shift+j"), true)).toBe(false)
})

test("macOS keys act with ⌘ and leave Ctrl to the shell", () => {
  expect(terminalAction(press("cmd+d"), true)).toBe("splitRight")
  expect(terminalAction(press("cmd+shift+D"), true)).toBe("splitDown")
  expect(terminalAction(press("cmd+shift+{", "BracketLeft"), true)).toBe(
    "previous"
  )
  expect(terminalAction(press("ctrl+d"), true)).toBeUndefined()
  expect(terminalAction(press("cmd+c"), true)).toBeUndefined()
  expect(terminalAction(press("cmd+t"), true)).toBeUndefined()
})

test("elsewhere they need Shift, so Ctrl+D still ends the input", () => {
  expect(terminalAction(press("ctrl+d"), false)).toBeUndefined()
  expect(terminalAction(press("ctrl+shift+D"), false)).toBe("splitRight")
  expect(terminalAction(press("ctrl+shift+W"), false)).toBe("close")
})

test("editing keys move by line and word, but not in full-screen programs", () => {
  expect(editingKeys(press("cmd+ArrowLeft"), true, false)).toBe("\x01")
  expect(editingKeys(press("alt+ArrowRight"), true, false)).toBe("\x1bf")
  expect(editingKeys(press("cmd+Backspace"), true, false)).toBe("\x15")
  expect(editingKeys(press("cmd+ArrowLeft"), true, true)).toBeUndefined()
  expect(editingKeys(press("cmd+ArrowLeft"), false, false)).toBeUndefined()
  expect(editingKeys(press("ArrowLeft"), true, false)).toBeUndefined()
})
