import { z } from "zod"

import { type Binding, isBinding, type Platform } from "@/lib/shortcuts/keys"
import {
  type Shortcut,
  type ShortcutId,
  sharePlace,
} from "@/lib/shortcuts/registry"

/**
 * The keys people chose, by shortcut id, then by platform, since ⌘ on a Mac
 * means nothing on another computer that syncs the same settings. Anything
 * this version can't read is kept as it is: an id from a newer rcode, or a
 * value of a shape it doesn't know.
 */
export type ShortcutOverrides = Record<string, unknown>

const keysSchema = z.array(z.string().refine(isBinding))

/** The keys a shortcut has: the chosen ones, else its defaults. */
export function resolveBindings(
  shortcut: Shortcut,
  overrides: ShortcutOverrides,
  platform: Platform
): readonly Binding[] {
  return chosenKeys(overrides, shortcut.id, platform) ?? shortcut.defaults
}

/** Whether a shortcut has keys of its own choosing on this platform. */
export function isChanged(
  id: ShortcutId,
  overrides: ShortcutOverrides,
  platform: Platform
): boolean {
  return chosenKeys(overrides, id, platform) !== undefined
}

/** The keys chosen for a shortcut on a platform, when they can be read. */
function chosenKeys(
  overrides: ShortcutOverrides,
  id: ShortcutId,
  platform: Platform
): Binding[] | undefined {
  return keysSchema.safeParse(asRecord(overrides[id])[platform]).data
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * Gives a shortcut keys of its own on a platform, or its defaults again with
 * `undefined`. An empty list leaves it without keys. The other platform's
 * keys stay.
 */
export function withBindings(
  overrides: ShortcutOverrides,
  id: ShortcutId,
  platform: Platform,
  keys: readonly Binding[] | undefined
): ShortcutOverrides {
  const { [platform]: _, ...rest } = asRecord(overrides[id])
  const entry = keys === undefined ? rest : { ...rest, [platform]: [...keys] }
  const { [id]: __, ...others } = overrides
  return Object.keys(entry).length > 0 ? { ...others, [id]: entry } : others
}

/**
 * Gives every shortcut its defaults again on a platform. What this version
 * doesn't know stays.
 */
export function withoutChanges(
  overrides: ShortcutOverrides,
  known: readonly ShortcutId[],
  platform: Platform
): ShortcutOverrides {
  return known.reduce(
    (next, id) =>
      isChanged(id, next, platform)
        ? withBindings(next, id, platform, undefined)
        : next,
    overrides
  )
}

/**
 * Gives a shortcut its defaults again, taking each back from the other
 * shortcuts in the same place that have it now, so two never run on the same
 * keys.
 */
export function withDefaultsBack(
  overrides: ShortcutOverrides,
  shortcut: Shortcut,
  all: readonly Shortcut[],
  platform: Platform
): ShortcutOverrides {
  let next = withBindings(overrides, shortcut.id, platform, undefined)
  for (const other of all) {
    if (other.id === shortcut.id || !sharePlace(shortcut, other)) continue
    const keys = resolveBindings(other, next, platform)
    const left = keys.filter((binding) => !shortcut.defaults.includes(binding))
    if (left.length < keys.length) {
      next = withBindings(next, other.id, platform, left)
    }
  }
  return next
}
