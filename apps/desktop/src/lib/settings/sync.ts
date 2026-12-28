import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { create } from "zustand"
import { persist } from "zustand/middleware"

import { callDesktop } from "@/lib/desktop"
import { errorMessage } from "@/lib/errors"
import { isElsewhere } from "@/lib/host/host"
import { sharedStorageLoaded } from "@/lib/host/shared-storage"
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
import {
  type SettingsFile,
  type SettingsRevision,
  type SyncedSettings,
  settingsFileSchema,
} from "@/models/settings-sync"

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
  /** Why the last try failed. */
  error: string | null
}

/** Where this computer's settings sync to. */
export const useSettingsSync = create<SettingsSync>()(
  persist(
    (): SettingsSync => ({
      repository: null,
      lastRepository: null,
      known: {},
      error: null,
    }),
    {
      name: "rcode-settings-sync",
      partialize: ({ repository, lastRepository, known }) => ({
        repository,
        lastRepository,
        known,
      }),
    }
  )
)

let running: Promise<void> | undefined
let next: Promise<void> | undefined
let lastSync = 0
let timer: ReturnType<typeof setTimeout> | undefined
/** The last time someone chose where to sync, which calls off the others. */
let choice = 0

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
    // Read only now, so what changed while the server answered counts.
    const { known } = useSettingsSync.getState()
    const merged = mergeSettings(readLocalSettings(), known, file)
    // First, so applying them doesn't look like a change made here.
    useSettingsSync.setState({ known: merged.known })
    applyLocalSettings(merged.settings)
    if (merged.file === null) return
    if (await write(url, merged.file, revision)) {
      if (isCurrent(url)) useSettingsSync.setState({ known: merged.settings })
      return
    }
    if (!isCurrent(url)) return
  }
  throw new Error("Other computers keep changing the settings. Try again.")
}

async function run(): Promise<void> {
  clearTimeout(timer)
  const { repository } = useSettingsSync.getState()
  if (!repository) return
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
  const isSame = Object.entries(readLocalSettings()).every(([key, value]) =>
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
    known: {},
    error: null,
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
  useSettingsSync.setState({ repository: null, known: {}, error: null })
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
  window.addEventListener("focus", () => {
    if (Date.now() - lastSync > FOCUS_MS) syncQuietly()
  })
  window.addEventListener("online", syncQuietly)
  setInterval(syncQuietly, POLL_MS)
  syncQuietly()
}
