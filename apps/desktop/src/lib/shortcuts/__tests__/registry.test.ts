import { describe, expect, test } from "bun:test"

import {
  bindingOf,
  isBinding,
  type Platform,
  toAccelerator,
} from "@/lib/shortcuts/keys"
import {
  resolveBindings,
  withBindings,
  withDefaultsBack,
  withoutChanges,
} from "@/lib/shortcuts/overrides"
import {
  isShortcutId,
  listShortcuts,
  type Shortcut,
  sharePlace,
} from "@/lib/shortcuts/registry"
import { findConflict, placeRefusal, refusal } from "@/lib/shortcuts/rules"

const platforms: Platform[] = ["mac", "other"]

function shortcut(id: string, platform: Platform): Shortcut {
  const found = listShortcuts(platform).find((one) => one.id === id)
  if (!found) throw new Error(`No shortcut ${id}`)
  return found
}

describe.each(platforms)("the defaults on %s", (platform) => {
  const all = listShortcuts(platform)

  test("are bindings in their one order", () => {
    for (const { defaults } of all) {
      for (const binding of defaults) expect(isBinding(binding)).toBe(true)
    }
  })

  test("never clash in the same place", () => {
    const clashes = all.flatMap((one) =>
      one.defaults.flatMap((binding) => {
        const owner = findConflict(binding, one, all, (other) => other.defaults)
        return owner ? [`${one.id} and ${owner.id}: ${binding}`] : []
      })
    )
    expect(clashes).toEqual([])
  })

  test("are keys that can work there", () => {
    const refused = all.flatMap((one) =>
      one.defaults.flatMap((binding) => {
        const reason = refusal(binding, one, platform)
        return reason ? [`${one.id}: ${reason}`] : []
      })
    )
    expect(refused).toEqual([])
  })
})

test("closing the window is only a Mac's, where the menu bar runs it", () => {
  expect(isShortcutId("window.close")).toBe(true)
  expect(listShortcuts("mac").some(({ id }) => id === "window.close")).toBe(
    true
  )
  expect(listShortcuts("other").some(({ id }) => id === "window.close")).toBe(
    false
  )
})

test("terminals keep their keys apart from the window's", () => {
  const close = shortcut("terminal.close", "mac")
  const closeTab = shortcut("tabs.close", "mac")
  expect(close.defaults).toEqual(closeTab.defaults)
  expect(sharePlace(close, closeTab)).toBe(false)
  // Showing the terminal works in one too.
  expect(sharePlace(shortcut("terminal.toggle", "mac"), close)).toBe(true)
})

test("a terminal's keys need Shift off a Mac, since Ctrl is the shell's", () => {
  const split = shortcut("terminal.splitRight", "other")
  const pressed = bindingOf({
    key: "D",
    code: "KeyD",
    metaKey: false,
    ctrlKey: true,
    altKey: false,
    shiftKey: true,
  })
  expect(split.defaults).toEqual(["ctrl+shift+d"])
  expect(pressed).toBe("ctrl+shift+d")
  expect(shortcut("terminal.splitRight", "mac").defaults).toEqual(["meta+d"])
})

describe("refusing keys", () => {
  const newChat = shortcut("tabs.new", "mac")

  test("a bare letter where text is typed", () => {
    expect(refusal("k", newChat, "mac")).toContain("types text")
    expect(refusal("shift+k", newChat, "mac")).toContain("types text")
    expect(refusal("k", shortcut("pullRequests.next", "mac"), "mac")).toBe(
      undefined
    )
  })

  test("the system's own keys", () => {
    expect(refusal("meta+q", newChat, "mac")).toContain("system")
    expect(refusal("meta+h", newChat, "mac")).toContain("system")
    expect(refusal("meta+tab", newChat, "mac")).toContain("system")
    expect(refusal("alt+f4", shortcut("tabs.new", "other"), "other")).toContain(
      "system"
    )
    expect(refusal("meta+k", shortcut("tabs.new", "other"), "other")).toContain(
      "Windows key"
    )
  })

  test("copy, paste and undo", () => {
    expect(refusal("meta+c", newChat, "mac")).toContain("copies")
    expect(refusal("shift+meta+z", newChat, "mac")).toContain("copies")
    expect(refusal("ctrl+v", shortcut("tabs.new", "other"), "other")).toContain(
      "copies"
    )
    expect(
      refusal("ctrl+shift+c", shortcut("terminal.find", "other"), "other")
    ).toContain("copies")
  })

  test("keys that move around the page", () => {
    expect(
      refusal("escape", shortcut("pullRequests.next", "mac"), "mac")
    ).toContain("moves around")
    expect(refusal("tab", shortcut("history.back", "mac"), "mac")).toContain(
      "moves around"
    )
  })

  test("⌥ with a key on a Mac, which types a character", () => {
    expect(refusal("alt+e", newChat, "mac")).toContain("types text")
    expect(refusal("alt+shift+e", newChat, "mac")).toContain("types text")
    expect(refusal("alt+arrowleft", newChat, "mac")).toBeUndefined()
    expect(
      refusal("alt+e", shortcut("pullRequests.next", "mac"), "mac")
    ).toBeUndefined()
  })

  test("Ctrl with a key in a terminal, which the shell has", () => {
    for (const platform of platforms) {
      const find = shortcut("terminal.find", platform)
      expect(refusal("ctrl+c", find, platform)).toContain("shell")
      expect(refusal("ctrl+d", find, platform)).toContain("shell")
    }
    expect(
      refusal("ctrl+shift+g", shortcut("terminal.find", "other"), "other")
    ).toBeUndefined()
    expect(refusal("ctrl+d", newChat, "mac")).toBeUndefined()
  })

  test("but not keys held with a modifier", () => {
    expect(refusal("alt+meta+k", newChat, "mac")).toBeUndefined()
  })
})

test("a conflict names the shortcut that has the keys in the same place", () => {
  const all = listShortcuts("mac")
  const settings = shortcut("settings.open", "mac")
  expect(findConflict("meta+w", settings, all, (one) => one.defaults)?.id).toBe(
    "tabs.close"
  )
  expect(findConflict("meta+k", settings, all, (one) => one.defaults)?.id).toBe(
    "palette.open"
  )
  // ⌘D splits a terminal, which is another place.
  expect(
    findConflict("meta+d", settings, all, (one) => one.defaults)
  ).toBeUndefined()
  // Its own keys aren't a conflict.
  expect(
    findConflict("meta+,", settings, all, (one) => one.defaults)
  ).toBeUndefined()
})

describe("chosen keys", () => {
  const newChat = shortcut("tabs.new", "mac")

  test("replace the defaults on their platform only", () => {
    const overrides = withBindings({}, "tabs.new", "mac", ["alt+meta+n"])
    expect(resolveBindings(newChat, overrides, "mac")).toEqual(["alt+meta+n"])
    expect(
      resolveBindings(shortcut("tabs.new", "other"), overrides, "other")
    ).toEqual(["ctrl+t", "ctrl+n"])
  })

  test("can be none, and reset to the defaults", () => {
    const cleared = withBindings({}, "tabs.new", "mac", [])
    expect(resolveBindings(newChat, cleared, "mac")).toEqual([])
    const reset = withBindings(cleared, "tabs.new", "mac", undefined)
    expect(reset).toEqual({})
    expect(resolveBindings(newChat, reset, "mac")).toEqual(newChat.defaults)
  })

  test("keep ids and values a newer rcode wrote", () => {
    const file = {
      "tabs.future": { mac: ["meta+u"] },
      "tabs.new": { mac: ["alt+meta+n"], linux: { chord: true } },
    }
    const reset = withoutChanges(file, ["tabs.new"], "mac")
    expect(reset).toEqual({
      "tabs.future": { mac: ["meta+u"] },
      "tabs.new": { linux: { chord: true } },
    })
  })

  test("that aren't valid count as the defaults, and don't break the rest", () => {
    const overrides = {
      "tabs.new": { mac: "meta+n", other: ["ctrl+alt+n"] },
      "tabs.close": ["meta+w"],
      "tabs.reopen": { mac: ["meta+shift+t"] },
    }
    expect(resolveBindings(newChat, overrides, "mac")).toEqual(newChat.defaults)
    expect(
      resolveBindings(shortcut("tabs.new", "other"), overrides, "other")
    ).toEqual(["ctrl+alt+n"])
    expect(
      resolveBindings(shortcut("tabs.close", "mac"), overrides, "mac")
    ).toEqual(["meta+w"])
    // Out of order, so not a binding.
    expect(
      resolveBindings(shortcut("tabs.reopen", "mac"), overrides, "mac")
    ).toEqual(["shift+meta+t"])
  })
})

test("resetting a shortcut takes its keys back from the one they moved to", () => {
  const all = listShortcuts("mac")
  const closeTab = shortcut("tabs.close", "mac")
  const settings = shortcut("settings.open", "mac")
  const terminalClose = shortcut("terminal.close", "mac")
  let overrides = withBindings({}, "tabs.close", "mac", [])
  overrides = withBindings(overrides, "settings.open", "mac", [
    "meta+,",
    "meta+w",
  ])
  overrides = withDefaultsBack(overrides, closeTab, all, "mac")
  expect(resolveBindings(closeTab, overrides, "mac")).toEqual(["meta+w"])
  expect(resolveBindings(settings, overrides, "mac")).toEqual(["meta+,"])
  // A terminal's own ⌘W isn't in the same place, so it stays.
  expect(resolveBindings(terminalClose, overrides, "mac")).toEqual(["meta+w"])
  const clashes = all.flatMap((one) =>
    resolveBindings(one, overrides, "mac").flatMap((binding) => {
      const owner = findConflict(binding, one, all, (other) =>
        resolveBindings(other, overrides, "mac")
      )
      return owner ? [`${one.id} and ${owner.id}`] : []
    })
  )
  expect(clashes).toEqual([])
})

test("Window capture shares the keyboard rules and reserves chords across scopes", () => {
  const shortcuts = listShortcuts("mac")
  const capture = shortcuts.find(({ id }) => id === "capture.window")
  const terminal = shortcuts.find(({ id }) => id === "terminal.find")
  if (!capture || !terminal) throw new Error("Missing shortcut")
  expect(capture.defaults).toEqual(["pair-shift"])
  expect(refusal("pair-option", capture, "mac")).toBeUndefined()
  expect(refusal("pair-option", terminal, "mac")).toBeDefined()
  expect(refusal("meta+tab", capture, "mac")).toBeDefined()
  expect(sharePlace(capture, terminal)).toBe(true)
  expect(listShortcuts("other").some(({ id }) => id === "capture.window")).toBe(
    false
  )
})

function captureShortcut() {
  const capture = listShortcuts("mac").find(({ id }) => id === "capture.window")
  if (!capture) throw new Error("Missing shortcut")
  return capture
}

test("a global chord is refused where the key isn't at its US place", () => {
  const capture = captureShortcut()
  expect(placeRefusal("meta+shift+a", "KeyA", capture)).toBeUndefined()
  expect(placeRefusal("meta+shift+1", "Digit1", capture)).toBeUndefined()
  expect(placeRefusal("meta+shift+/", "Slash", capture)).toBeUndefined()
  // AZERTY types A where US has Q, Dvorak types / where US has [.
  expect(placeRefusal("meta+shift+a", "KeyQ", capture)).toBeDefined()
  expect(placeRefusal("meta+shift+/", "BracketLeft", capture)).toBeDefined()
  // Named keys and both sides of a modifier have no layout.
  expect(placeRefusal("meta+shift+enter", "NumpadEnter", capture)).toBe(
    undefined
  )
  expect(placeRefusal("pair-shift", "ShiftRight", capture)).toBeUndefined()
  const terminal = listShortcuts("mac").find(({ id }) => id === "terminal.find")
  if (!terminal) throw new Error("Missing shortcut")
  expect(placeRefusal("meta+f", "KeyU", terminal)).toBeUndefined()
})

/** The key names `tauri-plugin-global-shortcut` 2.4 (global-hotkey 0.8) reads. */
const PLUGIN_KEYS = new Set([
  ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
  ..."`\\[],=-.';/",
  ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`),
  "BACKSPACE",
  "ENTER",
  "SPACE",
  "TAB",
  "DELETE",
  "END",
  "HOME",
  "PAGEDOWN",
  "PAGEUP",
  "ESCAPE",
  "UP",
  "DOWN",
  "LEFT",
  "RIGHT",
])

test("every key a global shortcut takes is one the plugin reads", () => {
  const capture = captureShortcut()
  const printable = Array.from({ length: 94 }, (_, index) =>
    String.fromCharCode(33 + index).toLowerCase()
  )
  const named = [
    "tab",
    "enter",
    "escape",
    "space",
    "backspace",
    "delete",
    "arrowup",
    "arrowdown",
    "arrowleft",
    "arrowright",
    "pageup",
    "pagedown",
    "home",
    "end",
    "plus",
    ...Array.from({ length: 12 }, (_, index) => `f${index + 1}`),
  ]
  const taken = [...new Set([...printable, ...named])].filter(
    (key) => isBinding(`meta+${key}`) && !refusal(`meta+${key}`, capture, "mac")
  )
  expect(taken.length).toBeGreaterThan(50)
  for (const key of taken) {
    const accelerator = toAccelerator(`meta+${key}`)
    const name = accelerator?.slice("Cmd+".length).toUpperCase()
    expect(name !== undefined && PLUGIN_KEYS.has(name)).toBe(true)
  }
  expect(refusal("meta+plus", capture, "mac")).toBeDefined()
  expect(refusal("meta+!", capture, "mac")).toBeDefined()
})
