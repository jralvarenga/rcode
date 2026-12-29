import { expect, test } from "bun:test"

import {
  bindingOf,
  formatBinding,
  forPlatform,
  isBinding,
  normalizeBinding,
  toAccelerator,
} from "@/lib/shortcuts/keys"

function press(
  key: string,
  { code = "", meta = false, ctrl = false, alt = false, shift = false } = {}
) {
  return {
    key,
    code,
    metaKey: meta,
    ctrlKey: ctrl,
    altKey: alt,
    shiftKey: shift,
  }
}

test("a press is written with its modifiers in one order", () => {
  expect(bindingOf(press("T", { code: "KeyT", meta: true, shift: true }))).toBe(
    "shift+meta+t"
  )
  expect(bindingOf(press("Tab", { ctrl: true, shift: true }))).toBe(
    "ctrl+shift+tab"
  )
  expect(bindingOf(press(",", { code: "Comma", ctrl: true }))).toBe("ctrl+,")
  expect(bindingOf(press("d", { code: "KeyD" }))).toBe("d")
})

test("modifiers alone aren't a binding yet", () => {
  expect(bindingOf(press("Meta", { meta: true }))).toBeUndefined()
  expect(bindingOf(press("Shift", { shift: true }))).toBeUndefined()
  expect(bindingOf(press("Dead", { code: "Quote" }))).toBeUndefined()
})

test("brackets go by their place, whatever Shift or the layout types", () => {
  expect(
    bindingOf(press("{", { code: "BracketLeft", meta: true, shift: true }))
  ).toBe("shift+meta+[")
  // A layout that types ü there still has the key in the same place.
  expect(bindingOf(press("ü", { code: "BracketLeft", meta: true }))).toBe(
    "meta+["
  )
})

test("digits with Shift and letters with Option keep their key", () => {
  expect(
    bindingOf(press("!", { code: "Digit1", ctrl: true, shift: true }))
  ).toBe("ctrl+shift+1")
  expect(bindingOf(press("†", { code: "KeyT", alt: true, meta: true }))).toBe(
    "alt+meta+t"
  )
})

test("letters go by what the layout types, as they always have", () => {
  // AZERTY types a where QWERTY has q.
  expect(bindingOf(press("a", { code: "KeyQ", meta: true }))).toBe("meta+a")
  // A layout without Latin letters goes by the place.
  expect(bindingOf(press("е", { code: "KeyT", meta: true }))).toBe("meta+t")
})

test("named keys are lowercased", () => {
  expect(bindingOf(press("ArrowRight", { meta: true, alt: true }))).toBe(
    "alt+meta+arrowright"
  )
  expect(bindingOf(press("PageDown", { ctrl: true }))).toBe("ctrl+pagedown")
  expect(bindingOf(press(" ", { code: "Space", ctrl: true }))).toBe(
    "ctrl+space"
  )
})

test("mod is ⌘ on a Mac and Ctrl elsewhere", () => {
  expect(forPlatform("mod+shift+t", "mac")).toBe("shift+meta+t")
  expect(forPlatform("mod+shift+t", "other")).toBe("ctrl+shift+t")
  expect(forPlatform("mod+alt+arrowright", "mac")).toBe("alt+meta+arrowright")
})

test("only bindings in their one order are bindings", () => {
  expect(isBinding("shift+meta+t")).toBe(true)
  expect(isBinding("meta+shift+t")).toBe(false)
  expect(normalizeBinding("meta+shift+t")).toBe("shift+meta+t")
  expect(isBinding("meta+T")).toBe(false)
  expect(isBinding("meta+meta+t")).toBe(false)
  expect(isBinding("hyper+t")).toBe(false)
  expect(isBinding("meta+")).toBe(false)
  expect(isBinding("")).toBe(false)
})

test("a Mac shows symbols, other systems show names", () => {
  expect(formatBinding("shift+meta+t", "mac")).toBe("⇧⌘T")
  expect(formatBinding("ctrl+alt+shift+meta+k", "mac")).toBe("⌃⌥⇧⌘K")
  expect(formatBinding("ctrl+tab", "mac")).toBe("⌃Tab")
  expect(formatBinding("meta+enter", "mac")).toBe("⌘↵")
  expect(formatBinding("ctrl+shift+t", "other")).toBe("Ctrl+Shift+T")
  expect(formatBinding("ctrl+enter", "other")).toBe("Ctrl+Enter")
  expect(formatBinding("ctrl+alt+arrowleft", "other")).toBe("Ctrl+Alt+←")
  expect(formatBinding("d", "other")).toBe("D")
  expect(formatBinding("meta+,", "mac")).toBe("⌘,")
})

test("the menu bar gets accelerators it can read", () => {
  expect(toAccelerator("shift+meta+t")).toBe("Shift+Cmd+T")
  expect(toAccelerator("meta+w")).toBe("Cmd+W")
  expect(toAccelerator("alt+meta+arrowleft")).toBe("Alt+Cmd+Left")
  expect(toAccelerator("meta+[")).toBe("Cmd+[")
  expect(toAccelerator("meta+plus")).toBe("Cmd+Plus")
})
