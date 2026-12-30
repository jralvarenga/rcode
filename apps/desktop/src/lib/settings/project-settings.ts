import { isSameSetting } from "@/lib/settings/merge"
import {
  localProjectSettingKeys,
  type ProjectSettingKey,
  type ProjectSettings,
  projectSettingKeys,
  projectSettingsSchema,
} from "@/models/project-settings"

/** A project's settings as `settings.json` has them, newer keys included. */
type SyncedSettings = Record<string, unknown>

const syncedKeys = projectSettingKeys.filter(
  (key) => !localProjectSettingKeys.includes(key)
)

/** What of a project's settings goes to the other computers. */
export function toSyncedSettings(
  settings: ProjectSettings | undefined
): SyncedSettings | undefined {
  const entries = syncedKeys.flatMap((key) =>
    settings?.[key] === undefined ? [] : [[key, settings[key]]]
  )
  return entries.length ? Object.fromEntries(entries) : undefined
}

/** One setting as the file has it, or `undefined` when this rcode can't read it. */
function readSetting(raw: SyncedSettings | undefined, key: ProjectSettingKey) {
  const value = raw?.[key]
  if (value === undefined) return undefined
  const parsed = projectSettingsSchema.shape[key].safeParse(value)
  return parsed.success ? parsed.data : undefined
}

interface Input {
  mine: ProjectSettings | undefined
  /** What the repository had last time, or nothing without a link. */
  last: SyncedSettings | undefined
  hasLink: boolean
  theirs: SyncedSettings | undefined
}

interface Merged {
  /** The project's settings here. */
  settings: ProjectSettings | undefined
  /** What its entry has, `{}` once there were some. */
  entry: SyncedSettings | undefined
}

/**
 * Joins a project's settings key by key (FR-PR-6), as the other settings
 * are: what changed here since the last sync wins, the rest comes from the
 * repository. An entry without them is from an rcode that doesn't know them,
 * so it never takes this computer's away, and a value this rcode can't read
 * stays in the file. Access never leaves this computer.
 */
export function mergeProjectSettings({
  mine,
  last,
  hasLink,
  theirs,
}: Input): Merged {
  if (theirs === undefined) {
    return { settings: mine, entry: toSyncedSettings(mine) }
  }
  const settings: Record<string, unknown> = {}
  const entry: SyncedSettings = { ...theirs }
  delete entry.access
  for (const key of syncedKeys) {
    const own = mine?.[key]
    const known = readSetting(last, key)
    const raw = theirs[key]
    const their = readSetting(theirs, key)
    const isUnreadable = raw !== undefined && their === undefined
    const changedHere = hasLink
      ? !isSameSetting(own, known)
      : their === undefined && !isUnreadable
    if (changedHere || isUnreadable) {
      if (own !== undefined) settings[key] = own
      if (isUnreadable && !changedHere) continue
      if (own === undefined) delete entry[key]
      else entry[key] = own
      continue
    }
    if (their !== undefined) settings[key] = their
  }
  for (const key of localProjectSettingKeys) {
    if (mine?.[key] !== undefined) settings[key] = mine[key]
  }
  return {
    settings: Object.keys(settings).length
      ? (settings as ProjectSettings)
      : undefined,
    entry,
  }
}
