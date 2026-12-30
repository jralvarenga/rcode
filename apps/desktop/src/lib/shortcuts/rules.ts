import {
  type Binding,
  formatBinding,
  globalPlaceOf,
  isModifierPair,
  type Platform,
  parseBinding,
  toAccelerator,
} from "@/lib/shortcuts/keys"
import {
  type Shortcut,
  sharePlace,
  shortcutScopes,
} from "@/lib/shortcuts/registry"

/** Keys the system keeps for itself, whatever rcode asks. */
const SYSTEM_KEYS: Record<Platform, readonly string[]> = {
  mac: [
    "meta+q",
    "meta+h",
    "alt+meta+h",
    "meta+m",
    "meta+tab",
    "shift+meta+tab",
    "meta+space",
    "meta+`",
    "ctrl+meta+q",
    "ctrl+meta+f",
    "alt+meta+escape",
  ],
  other: ["alt+f4", "alt+tab", "alt+shift+tab", "ctrl+alt+delete"],
}

/** What every text field does with these: copy, paste, undo and the rest. */
const EDITING_KEYS: Record<Platform, readonly string[]> = {
  mac: ["meta+c", "meta+v", "meta+x", "meta+z", "shift+meta+z", "meta+a"],
  other: [
    "ctrl+c",
    "ctrl+v",
    "ctrl+x",
    "ctrl+z",
    "ctrl+shift+z",
    "ctrl+y",
    "ctrl+a",
  ],
}

/** Off a Mac, a terminal copies and pastes with these. */
const TERMINAL_EDITING_KEYS = ["ctrl+shift+c", "ctrl+shift+v"]

/** Keys that move around the page or close what's open, held on their own. */
const MOVING_KEYS = new Set([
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
])

/** Whether a key types a character, rather than moving or naming a key. */
function isCharacter(key: string): boolean {
  return key.length === 1 || key === "space" || key === "plus"
}

/**
 * Why keys can't be a shortcut there, or `undefined` when they can: a key
 * that types text where text is typed, the system's own, or the keys every
 * text field copies, pastes and undoes with.
 */
export function refusal(
  binding: Binding,
  shortcut: Shortcut,
  platform: Platform
): string | undefined {
  if (isModifierPair(binding)) {
    return shortcut.scope === "global" && platform === "mac"
      ? undefined
      : "Both sides of a modifier only work for Window capture."
  }
  const parsed = parseBinding(binding)
  if (!parsed) return "Those keys can’t be read."
  const keys = formatBinding(binding, platform)
  const isBare = !parsed.ctrl && !parsed.alt && !parsed.meta
  if (
    shortcut.scope === "global" &&
    (!globalPlaceOf(parsed.key) || !toAccelerator(binding))
  ) {
    return "Choose a letter, number or named key for this global shortcut."
  }
  if (
    shortcut.scope === "global" &&
    !parsed.meta &&
    !(parsed.ctrl && (parsed.shift || parsed.alt))
  ) {
    return "Hold Command, or hold Control with Shift or Option."
  }
  if (isBare && MOVING_KEYS.has(parsed.key)) {
    return `${keys} moves around the page, so it can’t be a shortcut.`
  }
  // On a Mac, ⌥ with a key types a character too (⌥E starts an accent).
  const typesCharacter =
    isBare ||
    (platform === "mac" &&
      parsed.alt &&
      !parsed.ctrl &&
      !parsed.meta &&
      isCharacter(parsed.key))
  if (typesCharacter && shortcutScopes[shortcut.scope].typesText) {
    return `${keys} types text there. Hold ${platform === "mac" ? "⌘ or ⌃" : "Ctrl or Alt"} with it.`
  }
  // Ctrl with a key is the shell's: ⌃C stops, ⌃D ends the input.
  if (
    shortcut.scope === "terminal" &&
    parsed.ctrl &&
    !parsed.alt &&
    !parsed.shift &&
    !parsed.meta &&
    isCharacter(parsed.key)
  ) {
    return `${keys} belongs to the shell in a terminal.${platform === "mac" ? " Hold ⌘ with it." : " Hold Shift with it too."}`
  }
  if (SYSTEM_KEYS[platform].includes(binding)) {
    return `${keys} belongs to the system.`
  }
  if (platform === "other" && parsed.meta) {
    return "Keys with the Windows key belong to the system."
  }
  const editing = [
    ...EDITING_KEYS[platform],
    ...(platform === "other" && shortcut.scope === "terminal"
      ? TERMINAL_EDITING_KEYS
      : []),
  ]
  if (editing.includes(binding)) {
    return `${keys} copies, pastes or undoes, so it stays as it is.`
  }
  return undefined
}

/**
 * The other shortcut that already has these keys in the same place, so the
 * Keyboard page can offer to move them over.
 */
export function findConflict(
  binding: Binding,
  shortcut: Shortcut,
  all: readonly Shortcut[],
  bindings: (shortcut: Shortcut) => readonly Binding[]
): Shortcut | undefined {
  return all.find(
    (other) =>
      other.id !== shortcut.id &&
      sharePlace(shortcut, other) &&
      bindings(other).includes(binding)
  )
}

/**
 * Why keys pressed at `code` can't be a global shortcut, or `undefined`
 * when they can. A global shortcut fires at the place a US keyboard has its
 * character, so on another layout it would be other keys than the ones shown.
 */
export function placeRefusal(
  binding: Binding,
  code: string,
  shortcut: Shortcut
): string | undefined {
  if (shortcut.scope !== "global" || isModifierPair(binding)) return undefined
  const key = parseBinding(binding)?.key
  if (key?.length !== 1) return undefined
  return globalPlaceOf(key) === code
    ? undefined
    : "This keyboard has that key somewhere else than global shortcuts expect. Choose another key."
}
