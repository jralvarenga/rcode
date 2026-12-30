import { isSameSetting } from "@/lib/settings/merge"
import { type SyncedSkills, syncedSkillSchema } from "@/models/skills"

type Merged = {
  /** The skills that are new here, or have another version. */
  wanted: SyncedSkills
  /** The ones another computer removed. */
  removed: string[]
  /** What the repository has now, to tell later which side changed. */
  known: SyncedSkills
  /** What every computer should have. */
  next: SyncedSkills
  /** What `settings.json` should have, with what rcode can't read. */
  file: Record<string, unknown>
}

/**
 * Joins the skills here with the repository's, one by one, so computers that
 * each add or remove one don't undo each other. What changed here since the
 * last sync wins, and anything else comes from the repository.
 */
export function mergeSkills(
  mine: SyncedSkills,
  known: SyncedSkills,
  file: Record<string, unknown>
): Merged {
  const merged: Merged = {
    wanted: {},
    removed: [],
    known: {},
    next: {},
    file: { ...file },
  }
  const names = new Set([mine, known, file].flatMap(Object.keys))
  for (const name of names) {
    const own = mine[name]
    const last = known[name]
    const isInFile = Object.hasOwn(file, name)
    const parsed = syncedSkillSchema.safeParse(file[name])
    // One a newer rcode wrote stays there, and nothing changes here.
    if (isInFile && !parsed.success) {
      if (own) merged.next[name] = own
      if (last) merged.known[name] = last
      continue
    }
    const theirs = parsed.data
    if (theirs) merged.known[name] = theirs

    const isNewThere = theirs !== undefined && last === undefined
    const isChangedHere = !isNewThere && !isSameSetting(own, last)
    const next = isChangedHere ? own : theirs
    if (next) {
      merged.next[name] = next
      if (!isSameSetting(next, theirs)) merged.file[name] = next
      if (!isSameSetting(next, own)) merged.wanted[name] = next
    } else {
      delete merged.file[name]
      if (own) merged.removed.push(name)
    }
  }
  return merged
}
