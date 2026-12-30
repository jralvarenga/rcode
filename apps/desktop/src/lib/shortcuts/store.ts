import { isMac, isMacTauri } from "@/lib/platform"
import {
  type Binding,
  bindingOf,
  formatBinding,
  type Platform,
} from "@/lib/shortcuts/keys"
import {
  resolveBindings,
  type ShortcutOverrides,
  withBindings,
  withDefaultsBack,
  withoutChanges,
} from "@/lib/shortcuts/overrides"
import {
  listShortcuts,
  type Shortcut,
  type ShortcutId,
} from "@/lib/shortcuts/registry"

const KEY = "rcode-shortcuts"

/** This computer's keyboard. */
export const platform: Platform = isMac ? "mac" : "other"

/** The shortcuts there are on this computer. */
export const shortcuts: readonly Shortcut[] = listShortcuts(platform).filter(
  ({ scope }) => scope !== "global" || isMacTauri
)

const byId = new Map(shortcuts.map((shortcut) => [shortcut.id, shortcut]))

const listeners = new Set<() => void>()
const recordingListeners = new Set<() => void>()
let cached: { raw: string | null; overrides: ShortcutOverrides } | undefined
let isRecording = false

function readStorage(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/**
 * The keys chosen on this computer, as saved, unknown ids included. A file
 * that can't be read counts as no change, and stays until the next one.
 */
export function loadShortcuts(): ShortcutOverrides {
  const raw = readStorage()
  if (cached?.raw === raw) return cached.overrides
  let overrides: ShortcutOverrides = {}
  try {
    const value: unknown = raw ? JSON.parse(raw) : {}
    if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      overrides = value as ShortcutOverrides
    }
  } catch {
    // Not JSON: the defaults until something is chosen.
  }
  cached = { raw, overrides }
  return overrides
}

/** Saves the chosen keys and tells everything that shows or uses them. */
export function saveShortcuts(overrides: ShortcutOverrides): void {
  localStorage.setItem(KEY, JSON.stringify(overrides))
  for (const listener of listeners) listener()
}

/** Calls `onChange` whenever the keys change, until it's stopped. */
export function onShortcutsChange(onChange: () => void): () => void {
  function handleStorage({ key, storageArea }: StorageEvent): void {
    if (storageArea === localStorage && (key === KEY || key === null)) {
      onChange()
    }
  }
  listeners.add(onChange)
  window.addEventListener("storage", handleStorage)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener("storage", handleStorage)
  }
}

/** The shortcut with an id, when it's there on this computer. */
export function findShortcut(id: ShortcutId): Shortcut | undefined {
  return byId.get(id)
}

/** The keys a shortcut has now. */
export function bindingsOf(id: ShortcutId): readonly Binding[] {
  const shortcut = byId.get(id)
  return shortcut ? resolveBindings(shortcut, loadShortcuts(), platform) : []
}

/** Gives a shortcut new keys, or its defaults again with `undefined`. */
export function setBindings(
  id: ShortcutId,
  keys: readonly Binding[] | undefined
): void {
  saveShortcuts(withBindings(loadShortcuts(), id, platform, keys))
}

/**
 * Gives a shortcut keys that another one in the same place has, which loses
 * them, in one change.
 */
export function moveBinding(
  from: ShortcutId,
  to: ShortcutId,
  binding: Binding
): void {
  const left = bindingsOf(from).filter((one) => one !== binding)
  const overrides = withBindings(loadShortcuts(), from, platform, left)
  saveShortcuts(withBindings(overrides, to, platform, [binding]))
}

/**
 * Gives a shortcut its defaults again. Another shortcut in the same place
 * that has one of them now loses it.
 */
export function resetBindings(id: ShortcutId): void {
  const shortcut = byId.get(id)
  if (!shortcut) return
  saveShortcuts(
    withDefaultsBack(loadShortcuts(), shortcut, shortcuts, platform)
  )
}

/** Gives every shortcut its defaults again on this computer. */
export function resetShortcuts(): void {
  saveShortcuts(
    withoutChanges(
      loadShortcuts(),
      shortcuts.map(({ id }) => id),
      platform
    )
  )
}

/**
 * Whether an event presses one of a shortcut's keys. Never while the
 * Keyboard page records new keys, so they do nothing else meanwhile.
 */
export function matchesShortcut(
  event: Parameters<typeof bindingOf>[0],
  id: ShortcutId
): boolean {
  if (isRecording || byId.get(id)?.scope === "global") return false
  const binding = bindingOf(event)
  return binding !== undefined && bindingsOf(id).includes(binding)
}

/** The first of the shortcuts an event presses. */
export function matchShortcut<T extends ShortcutId>(
  event: Parameters<typeof bindingOf>[0],
  ids: readonly T[]
): T | undefined {
  return ids.find((id) => matchesShortcut(event, id))
}

/** How a shortcut's first keys are shown, or `undefined` without any. */
export function shortcutLabel(id: ShortcutId): string | undefined {
  const [first] = bindingsOf(id)
  return first === undefined ? undefined : formatBinding(first, platform)
}

/** Says whether keys are being recorded, so no shortcut runs meanwhile. */
export function setRecording(recording: boolean): void {
  isRecording = recording
  for (const listener of recordingListeners) listener()
}

export function isRecordingKeys(): boolean {
  return isRecording
}

export function onRecordingChange(listener: () => void): () => void {
  recordingListeners.add(listener)
  return () => recordingListeners.delete(listener)
}
