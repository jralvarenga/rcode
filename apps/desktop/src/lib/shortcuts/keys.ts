/** Which keyboard a binding is for: ⌘ on a Mac, Ctrl everywhere else. */
export type Platform = "mac" | "other"

/**
 * Keys pressed together, written the same way every time:
 * `ctrl+alt+shift+meta+<key>`, each modifier only when it's held, so two
 * bindings are the same keys exactly when their text is.
 */
export type Binding = string

type Pressed = Pick<
  KeyboardEvent,
  "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
>

type Parsed = {
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
  key: string
}

export const modifierPairs = {
  "pair-shift": "Both Shift keys",
  "pair-control": "Both Control keys",
  "pair-option": "Both Option keys",
  "pair-command": "Both Command keys",
} as const

export function isModifierPair(binding: string): boolean {
  return Object.hasOwn(modifierPairs, binding)
}

const MODIFIERS = ["ctrl", "alt", "shift", "meta"] as const

/** Keys with a name instead of the character they type. */
const NAMED_KEYS = new Set([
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
])

/** Printable ASCII, which a layout types as it is. */
const PRINTABLE = /^[\x21-\x7e]$/

/**
 * The key an event is for, named the way bindings name it, or `undefined`
 * for a modifier on its own or a key with no name. It goes by the character
 * the layout types, as rcode always has, except where that character moves:
 * brackets go by their place (Shift turns `[` into `{`), and so do digits
 * with Shift or Option and letters with Option, whose characters change.
 * A layout that doesn't type Latin letters goes by the letter's place too.
 */
export function keyOf({ key, code, altKey, shiftKey }: Pressed) {
  if (code === "BracketLeft") return "["
  if (code === "BracketRight") return "]"
  if (/^Digit\d$/.test(code) && (altKey || shiftKey)) return code.slice(5)
  if (/^Key[A-Z]$/.test(code) && (altKey || !PRINTABLE.test(key))) {
    return code.slice(3).toLowerCase()
  }
  if (key === " ") return "space"
  if (key === "+") return "plus"
  if (PRINTABLE.test(key)) return key.toLowerCase()
  const named = key.toLowerCase()
  return NAMED_KEYS.has(named) ? named : undefined
}

/** The binding an event presses, or `undefined` while only modifiers are. */
export function bindingOf(event: Pressed): Binding | undefined {
  const key = keyOf(event)
  if (key === undefined) return undefined
  const held = {
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
    meta: event.metaKey,
  }
  return [...MODIFIERS.filter((name) => held[name]), key].join("+")
}

/** Reads a binding, or `undefined` when it isn't one. */
export function parseBinding(binding: string): Parsed | undefined {
  const parts = binding.split("+")
  const key = parts.pop()
  if (!key || !(PRINTABLE.test(key) || NAMED_KEYS.has(key))) return undefined
  if (key !== key.toLowerCase()) return undefined
  const held = new Set(parts)
  if (held.size !== parts.length) return undefined
  if (parts.some((part) => !(MODIFIERS as readonly string[]).includes(part))) {
    return undefined
  }
  return {
    ctrl: held.has("ctrl"),
    alt: held.has("alt"),
    shift: held.has("shift"),
    meta: held.has("meta"),
    key,
  }
}

/** Writes a binding in its one order, or `undefined` when it isn't one. */
export function normalizeBinding(binding: string): Binding | undefined {
  if (isModifierPair(binding)) return binding
  const parsed = parseBinding(binding)
  if (!parsed) return undefined
  return [...MODIFIERS.filter((name) => parsed[name]), parsed.key].join("+")
}

/** Whether a binding is in its one order, so it compares by its text. */
export function isBinding(value: string): boolean {
  return normalizeBinding(value) === value
}

/**
 * Turns `mod`, the key shortcuts are held with, into ⌘ on a Mac and Ctrl
 * elsewhere, and writes the binding in its one order.
 */
export function forPlatform(binding: string, platform: Platform): Binding {
  const parts = binding
    .split("+")
    .map((part) =>
      part === "mod" ? (platform === "mac" ? "meta" : "ctrl") : part
    )
  const normal = normalizeBinding(parts.join("+"))
  if (!normal) throw new Error(`Not a binding: ${binding}`)
  return normal
}

const MAC_SYMBOLS = { ctrl: "⌃", alt: "⌥", shift: "⇧", meta: "⌘" }
const OTHER_NAMES = { ctrl: "Ctrl", alt: "Alt", shift: "Shift", meta: "Win" }

const KEY_NAMES: Record<string, { mac: string; other: string }> = {
  tab: { mac: "Tab", other: "Tab" },
  enter: { mac: "↵", other: "Enter" },
  escape: { mac: "Esc", other: "Esc" },
  space: { mac: "Space", other: "Space" },
  backspace: { mac: "⌫", other: "Backspace" },
  delete: { mac: "⌦", other: "Delete" },
  arrowup: { mac: "↑", other: "↑" },
  arrowdown: { mac: "↓", other: "↓" },
  arrowleft: { mac: "←", other: "←" },
  arrowright: { mac: "→", other: "→" },
  pageup: { mac: "Page Up", other: "PgUp" },
  pagedown: { mac: "Page Down", other: "PgDn" },
  home: { mac: "Home", other: "Home" },
  end: { mac: "End", other: "End" },
  plus: { mac: "+", other: "Plus" },
}

/** How a key is shown on its own. */
function keyLabel(key: string, platform: Platform): string {
  const named = KEY_NAMES[key]
  if (named) return named[platform]
  return key.toUpperCase()
}

/**
 * How a binding is shown, the way each system writes it: `⌘⇧T` on a Mac,
 * `Ctrl+Shift+T` elsewhere.
 */
export function formatBinding(binding: Binding, platform: Platform): string {
  if (isModifierPair(binding))
    return modifierPairs[binding as keyof typeof modifierPairs]
  const parsed = parseBinding(binding)
  if (!parsed) return binding
  const key = keyLabel(parsed.key, platform)
  if (platform === "mac") {
    const order = ["ctrl", "alt", "shift", "meta"] as const
    return `${order
      .filter((name) => parsed[name])
      .map((name) => MAC_SYMBOLS[name])
      .join("")}${key}`
  }
  return [
    ...MODIFIERS.filter((name) => parsed[name]).map(
      (name) => OTHER_NAMES[name]
    ),
    key,
  ].join("+")
}

const ACCELERATOR_KEYS: Record<string, string> = {
  tab: "Tab",
  enter: "Enter",
  escape: "Escape",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  pageup: "PageUp",
  pagedown: "PageDown",
  home: "Home",
  end: "End",
  plus: "Plus",
}

/**
 * The binding as a menu bar accelerator (`Cmd+Shift+T`), or `undefined` for
 * keys a menu can't show.
 */
export function toAccelerator(binding: Binding): string | undefined {
  const parsed = parseBinding(binding)
  if (!parsed) return undefined
  const key =
    ACCELERATOR_KEYS[parsed.key] ??
    (/^[a-z0-9]$/.test(parsed.key) || /^f\d+$/.test(parsed.key)
      ? parsed.key.toUpperCase()
      : /^[[\]\\;',./`=-]$/.test(parsed.key)
        ? parsed.key
        : undefined)
  if (!key) return undefined
  const modifiers = [
    parsed.ctrl && "Ctrl",
    parsed.alt && "Alt",
    parsed.shift && "Shift",
    parsed.meta && "Cmd",
  ].filter(Boolean)
  return [...modifiers, key].join("+")
}

/** Where a US keyboard has each character a global shortcut can use. */
const US_PLACES: Record<string, string> = {
  "`": "Backquote",
  "\\": "Backslash",
  "[": "BracketLeft",
  "]": "BracketRight",
  ",": "Comma",
  "=": "Equal",
  "-": "Minus",
  ".": "Period",
  "'": "Quote",
  ";": "Semicolon",
  "/": "Slash",
}

/** Named keys a global shortcut can use, by the place they are. */
const NAMED_PLACES: Record<string, string> = {
  tab: "Tab",
  enter: "Enter",
  escape: "Escape",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
  pageup: "PageUp",
  pagedown: "PageDown",
  home: "Home",
  end: "End",
}

/**
 * The place (`event.code`) of a key a global shortcut can use, or
 * `undefined` for one it can't. macOS registers a global shortcut by the
 * place a US keyboard has the key, not by the character it types.
 */
export function globalPlaceOf(key: string): string | undefined {
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`
  if (/^\d$/.test(key)) return `Digit${key}`
  if (/^f([1-9]|1[0-2])$/.test(key)) return key.toUpperCase()
  return US_PLACES[key] ?? NAMED_PLACES[key]
}
