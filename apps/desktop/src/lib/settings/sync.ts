import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { create } from "zustand"
import { persist } from "zustand/middleware"

import { callDesktop } from "@/lib/desktop"
import { errorMessage } from "@/lib/errors"
import { isElsewhere } from "@/lib/host/host"
import { sharedStorageLoaded } from "@/lib/host/shared-storage"
import { saveProject, useProjectStore } from "@/lib/projects/store"
import {
  applyLocalSettings,
  onLocalSettings,
  readLocalSettings,
} from "@/lib/settings/local"
import {
  isSameSetting,
  mergeSettings,
  readSettingsFile,
} from "@/lib/settings/merge"
import { mergeProjects, readLinks } from "@/lib/settings/projects"
import { readRemotes } from "@/lib/settings/remotes"
import { mergeSkills } from "@/lib/settings/skills"
import {
  applySyncedSkills,
  currentSkills,
  loadSkills,
  onSkills,
  toSyncedSkills,
} from "@/lib/skills/skills"
import type { Project } from "@/models/project"
import {
  type SettingsFile,
  type SettingsRevision,
  type SyncedSettings,
  settingsFileSchema,
} from "@/models/settings-sync"
import type { SyncedSkills } from "@/models/skills"
import {
  type LinkedProjects,
  type SyncedProject,
  syncedProjectSchema,
} from "@/models/synced-project"

/** Long enough to change a few settings, or type one, in a single commit. */
const SETTLE_MS = 1500
const POLL_MS = 5 * 60_000
/** Coming back to the window again and again asks the server only once. */
const FOCUS_MS = 20_000
const MAX_TRIES = 5

type SettingsSync = {
  /** The address of the repository, or `null` while nothing syncs. */
  repository: string | null
  /** The last one connected, to offer it again. */
  lastRepository: string | null
  /** What the repository had last time. */
  known: Partial<SyncedSettings>
  /** The projects it had, the ones that aren't on this computer included. */
  knownProjects: SyncedProject[]
  linkedProjects: LinkedProjects
  /** The entries someone took out here that it may still have. */
  removedProjects: string[]
  /** The skills it had. */
  knownSkills: SyncedSkills
  /** Why the last try failed. */
  error: string | null
}

const nothingKnown = {
  known: {},
  knownProjects: [],
  linkedProjects: {},
  removedProjects: [],
  knownSkills: {},
  error: null,
}

/** Where this computer's settings sync to. */
export const useSettingsSync = create<SettingsSync>()(
  persist(
    (): SettingsSync => ({
      repository: null,
      lastRepository: null,
      ...nothingKnown,
    }),
    {
      name: "rcode-settings-sync",
      partialize: ({ error, ...kept }) => kept,
    }
  )
)

let running: Promise<void> | undefined
let next: Promise<void> | undefined
let lastSync = 0
let timer: ReturnType<typeof setTimeout> | undefined
/** The last time someone chose where to sync, which calls off the others. */
let choice = 0
/** The projects as they were in the last sync. */
let syncedProjects: readonly Project[] | undefined
/** The skills as they were in the last sync. */
let syncedSkills: SyncedSkills | undefined

function read(url: string): Promise<SettingsFile> {
  return callDesktop("read_synced_settings", { url }, settingsFileSchema)
}

function write(
  url: string,
  content: string,
  revision: SettingsRevision
): Promise<boolean> {
  const args = { url, content, revision }
  return callDesktop("write_synced_settings", args, z.boolean())
}

/** Whether this repository is still the one connected. */
function isCurrent(url: string): boolean {
  return useSettingsSync.getState().repository === url
}

/** Brings both sides up to date, again when another computer pushed first. */
async function syncOnce(url: string): Promise<void> {
  for (let attempt = 0; attempt < MAX_TRIES; attempt += 1) {
    const { content, revision } = await read(url)
    if (!isCurrent(url)) return
    const file = readSettingsFile(content)
    const projects = await syncProjects(file.projects)
    if (!isCurrent(url)) return
    // The rest still syncs when they can't.
    let failure: unknown
    const skills = await syncSkills(file.skills).catch((error: unknown) => {
      failure = error
      return undefined
    })
    if (!isCurrent(url)) return
    // Read only now, so what changed while the server answered counts.
    const { known, linkedProjects } = useSettingsSync.getState()
    const others = {
      ...(projects?.file && { projects: projects.file }),
      ...(skills?.file && { skills: skills.file }),
    }
    const merged = mergeSettings(readLocalSettings(), known, file, others)
    // First, so applying them doesn't look like a change made here.
    useSettingsSync.setState({
      known: merged.known,
      ...(skills && { knownSkills: skills.known }),
      ...(projects && {
        knownProjects: projects.known,
        // What was taken out of one here still has to be pushed.
        linkedProjects: {
          ...readLinks(projects.known, projects.linked),
          ...linkedProjects,
        },
      }),
    })
    applyLocalSettings(merged.settings)
    const isWritten =
      merged.file === null || (await write(url, merged.file, revision))
    if (!isCurrent(url)) return
    if (isWritten) {
      useSettingsSync.setState({ known: merged.settings })
      if (projects) keepProjects(projects)
      if (skills) useSettingsSync.setState({ knownSkills: skills.next })
      if (failure) throw failure
      return
    }
  }
  throw new Error("Other computers keep changing the settings. Try again.")
}

type ProjectSync = {
  /** What to write, or `undefined` when the file has it already. */
  file: unknown[] | undefined
  known: SyncedProject[]
  next: SyncedProject[]
  linked: LinkedProjects
  removed: readonly string[]
}

/**
 * Joins the projects with the file's and changes the ones here. Returns nothing
 * when they can't sync now: before they are loaded, or with a file that has
 * something else in their place.
 */
async function syncProjects(value: unknown): Promise<ProjectSync | undefined> {
  if (!useProjectStore.getState().isLoaded) return undefined
  syncedProjects = useProjectStore.getState().projects
  if (value !== undefined && !Array.isArray(value)) return undefined
  const { knownProjects, linkedProjects } = useSettingsSync.getState()
  for (;;) {
    const { projects } = useProjectStore.getState()
    const folders = projects.flatMap((project) => project.folders)
    const remotes = await readRemotes(folders, knownProjects, linkedProjects)
    // Someone changed them meanwhile, and a sync never goes over that.
    if (projects !== useProjectStore.getState().projects) continue

    const { removedProjects: removed } = useSettingsSync.getState()
    const merged = mergeProjects({
      projects,
      remotes,
      // A file without any was started over, so nobody took them out.
      known: value ? knownProjects : [],
      linked: value ? linkedProjects : {},
      removed,
      file: value ?? [],
    })
    if (!(await applyProjects(projects, merged.changes))) continue
    const isSame =
      value === undefined
        ? merged.file.length === 0
        : isSameSetting(merged.file, value)
    syncedProjects = useProjectStore.getState().projects
    return {
      file: isSame ? undefined : merged.file,
      known: merged.known,
      next: [...parseProjects(merged.file), ...merged.waiting],
      linked: merged.linked,
      removed,
    }
  }
}

/** Saves the projects that change, and stops when someone changed one first. */
async function applyProjects(
  before: readonly Project[],
  changes: readonly Project[]
): Promise<boolean> {
  for (const project of changes) {
    const { projects } = useProjectStore.getState()
    const isAsRead = before.some(
      (other) => other.id === project.id && projects.includes(other)
    )
    if (!isAsRead) return false
    await saveProject(project)
  }
  return true
}

function parseProjects(file: readonly unknown[]): SyncedProject[] {
  return file.flatMap((entry) => {
    const parsed = syncedProjectSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
}

/** Remembers the projects once the repository has them. */
function keepProjects({ next, linked, removed }: ProjectSync): void {
  useSettingsSync.setState(({ removedProjects }) => ({
    knownProjects: next,
    linkedProjects: linked,
    removedProjects: removedProjects.filter((id) => !removed.includes(id)),
  }))
}

type SkillSync = {
  /** What to write, or `undefined` when the file has it already. */
  file: Record<string, unknown> | undefined
  known: SyncedSkills
  next: SyncedSkills
}

/**
 * Joins the skills with the file's. The ones another computer removed go from
 * here too, and the ones it added wait until the person allows them. Returns
 * nothing when they can't sync now: when they can't be read, or with a file
 * that has something else in their place.
 */
async function syncSkills(value: unknown): Promise<SkillSync | undefined> {
  const isRecord =
    typeof value === "object" && value !== null && !Array.isArray(value)
  // Read again, since the engine or another window may have changed them.
  const here = await loadSkills().catch(() => undefined)
  if (!here) return undefined
  const mine = toSyncedSkills(here.skills)
  syncedSkills = mine
  if (value !== undefined && !isRecord) return undefined
  const file = isRecord ? (value as Record<string, unknown>) : {}
  // A file without any was started over, so nobody removed them.
  const known = isRecord ? useSettingsSync.getState().knownSkills : {}
  const merged = mergeSkills(mine, known, file)
  const { known: seen, next } = merged
  if (merged.removed.length || Object.keys(merged.wanted).length) {
    // Before what is known, or one that couldn't be removed would look new.
    const { skills } = await applySyncedSkills(merged.wanted, merged.removed)
    syncedSkills = toSyncedSkills(skills)
    // One the engine refused isn't known, or it would look removed here later.
    for (const name of Object.keys(merged.wanted)) {
      if (isSameSetting(syncedSkills[name], merged.wanted[name])) continue
      const last = known[name]
      for (const side of [seen, next]) {
        if (last) side[name] = last
        else delete side[name]
      }
    }
  }
  return {
    file: isSameSetting(merged.file, file) ? undefined : merged.file,
    known: seen,
    next,
  }
}

/** Takes a project out of the synced settings. Computers that have it keep it. */
export function removeSyncedProject(id: string): void {
  if (isElsewhere()) return
  useSettingsSync.setState(({ knownProjects, removedProjects }) => ({
    knownProjects: knownProjects.filter((entry) => entry.id !== id),
    removedProjects: [...removedProjects, id],
  }))
  syncQuietly()
}

async function run(): Promise<void> {
  clearTimeout(timer)
  const { repository } = useSettingsSync.getState()
  // Another computer's projects and settings aren't this one's to sync.
  if (!repository || isElsewhere()) return
  lastSync = Date.now()
  try {
    await syncOnce(repository)
    if (!isCurrent(repository)) return
    useSettingsSync.setState({ error: null })
    // A change undone during the push looked like none until now.
    syncChanges()
  } catch (error) {
    if (!isCurrent(repository)) return
    useSettingsSync.setState({ error: errorMessage(error) })
    throw error
  }
}

/**
 * Syncs now. One at a time: calls made during a sync share the one after it,
 * which sees everything that changed meanwhile.
 */
export function syncSettings(): Promise<void> {
  if (!running) {
    running = run().finally(() => {
      running = undefined
    })
    return running
  }
  next ??= running
    .catch(() => undefined)
    .then(() => {
      next = undefined
      return syncSettings()
    })
  return next
}

/** Settings says when it can't, so nothing interrupts the person. */
function syncQuietly(): void {
  syncSettings().catch(() => undefined)
}

/** Syncs in a moment when something here isn't what the repository has. */
function syncChanges(): void {
  const { repository, known } = useSettingsSync.getState()
  if (!repository) return
  const { projects, isLoaded } = useProjectStore.getState()
  const skills = currentSkills()?.skills
  const isSame =
    (!isLoaded || projects === syncedProjects) &&
    (!skills || isSameSetting(toSyncedSkills(skills), syncedSkills)) &&
    Object.entries(readLocalSettings()).every(([key, value]) =>
      isSameSetting(known[key as keyof SyncedSettings], value)
    )
  clearTimeout(timer)
  if (!isSame) timer = setTimeout(syncQuietly, SETTLE_MS)
}

/** Starts over with a repository, and waits for the first sync. */
async function follow(url: string): Promise<void> {
  useSettingsSync.setState({
    repository: url,
    lastRepository: url,
    ...nothingKnown,
  })
  // It's connected either way, and Settings says when it couldn't sync.
  await syncSettings().catch(() => undefined)
}

/**
 * Connects a repository. Its settings replace this computer's, and it gets the
 * ones it doesn't have. Nothing changes when it can't be read, or when someone
 * chooses something else before it's read.
 */
export async function connectSettings(url: string): Promise<void> {
  choice += 1
  const mine = choice
  try {
    readSettingsFile((await read(url)).content)
  } catch (error) {
    if (mine !== choice) return
    throw error
  }
  if (mine === choice) await follow(url)
}

/** Creates a private repository with this computer's settings. */
export async function createSettings(name: string): Promise<void> {
  choice += 1
  const mine = choice
  const url = await callDesktop(
    "create_settings_repository",
    { name },
    z.string()
  )
  if (mine === choice) await follow(url)
  // It exists all the same, so Connect offers it.
  else useSettingsSync.setState({ lastRepository: url })
}

/**
 * Stops syncing, and calls off a repository that is being connected. The
 * settings stay here and in the repository.
 */
export function disconnectSettings(): void {
  choice += 1
  clearTimeout(timer)
  useSettingsSync.setState({ repository: null, ...nothingKnown })
  callDesktop("forget_settings_repository", {}, z.unknown()).catch(
    () => undefined
  )
}

/**
 * Keeps the settings in sync for as long as the window is open. Not while it
 * shows another computer, whose preferences took the place of this one's.
 */
export function startSettingsSync(): void {
  if (!isTauri() || isElsewhere()) return
  // Until then, the preferences here can be older than the ones kept.
  void sharedStorageLoaded.then(followSettings)
}

function followSettings(): void {
  onLocalSettings(syncChanges)
  useProjectStore.subscribe(syncChanges)
  onSkills(syncChanges)
  window.addEventListener("focus", () => {
    if (Date.now() - lastSync > FOCUS_MS) syncQuietly()
  })
  window.addEventListener("online", syncQuietly)
  setInterval(syncQuietly, POLL_MS)
  syncQuietly()
}
