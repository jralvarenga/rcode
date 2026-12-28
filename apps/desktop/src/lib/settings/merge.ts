import { hashKey } from "@tanstack/react-query"

import {
  type SyncedSettings,
  syncedSettingsSchema,
} from "@/models/settings-sync"

type Settings = Partial<SyncedSettings>
type Key = keyof SyncedSettings

type Merged = {
  /** What this computer should have now. */
  settings: Settings
  /** What the repository has, to tell later which side changed. */
  known: Settings
  /** The file to push, or `null` when it already has everything. */
  file: string | null
}

const keys = Object.keys(syncedSettingsSchema.shape) as Key[]

/** Compares two values of a setting, whatever the order of their fields. */
export function isSameSetting(a: unknown, b: unknown): boolean {
  // Hashing would take a missing value for a `null` one.
  if (a === undefined || b === undefined) return a === b
  return hashKey([a]) === hashKey([b])
}

/** Keeps the settings that are valid, each on its own. */
export function parseSettings(values: Record<string, unknown>): Settings {
  const entries = keys.flatMap((key) => {
    const parsed = syncedSettingsSchema.shape[key].safeParse(values[key])
    return parsed.success ? [[key, parsed.data]] : []
  })
  return Object.fromEntries(entries)
}

/** Reads `settings.json`. Fails instead of guessing, so it's never replaced. */
export function readSettingsFile(
  content: string | null
): Record<string, unknown> {
  if (!content?.trim()) return {}
  let value: unknown
  try {
    value = JSON.parse(content)
  } catch {
    throw new Error(
      "The settings.json in the repository isn’t valid JSON. Fix it there and try again."
    )
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(
      "The settings.json in the repository has to be a JSON object."
    )
  }
  return value as Record<string, unknown>
}

/** Writes `settings.json` the way people edit it. */
export function writeSettingsFile(values: Record<string, unknown>): string {
  return `${JSON.stringify(values, null, 2)}\n`
}

/**
 * Joins this computer's settings with the repository's, one by one. What
 * changed here since the last sync wins, and anything else comes from the
 * repository, which is everything the first time. What rcode doesn't know in
 * the file stays there: other people's keys, or a newer version's values.
 * `others` are what else the file should have, joined already.
 */
export function mergeSettings(
  local: Settings,
  known: Settings,
  file: Record<string, unknown>,
  others: Record<string, unknown> = {}
): Merged {
  const remote = parseSettings(file)
  const settings: Record<string, unknown> = {}
  const nextKnown: Record<string, unknown> = {}
  const nextFile = { ...file, ...others }

  for (const key of keys) {
    const mine = local[key]
    const theirs = remote[key]
    const last = known[key]
    const isChangedHere =
      mine !== undefined && last !== undefined && !isSameSetting(mine, last)
    const isUnknown = theirs === undefined && Object.hasOwn(file, key)
    const next = isChangedHere || theirs === undefined ? mine : theirs

    if (next !== undefined) settings[key] = next
    // Without a last value, one rcode can't read counts from today's.
    const seen = theirs ?? (isUnknown ? (last ?? mine) : last)
    if (theirs !== undefined) nextKnown[key] = theirs
    else if (seen !== undefined) nextKnown[key] = seen

    if (next === undefined || (isUnknown && !isChangedHere)) continue
    if (!isSameSetting(next, theirs)) nextFile[key] = next
  }

  const isSame = Object.keys(nextFile).every(
    (key) => nextFile[key] === file[key]
  )
  return {
    settings: settings as Settings,
    known: nextKnown as Settings,
    file: isSame ? null : writeSettingsFile(nextFile),
  }
}
