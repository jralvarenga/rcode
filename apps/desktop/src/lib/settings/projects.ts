import { isSameSetting } from "@/lib/settings/merge"
import { describeRepository } from "@/lib/settings/repository"
import type { Project } from "@/models/project"
import {
  type LinkedProjects,
  type ProjectRemote,
  type SyncedProject,
  syncedProjectSchema,
} from "@/models/synced-project"

type Script = NonNullable<Project["scripts"]>[number]
type SyncedScript = NonNullable<SyncedProject["scripts"]>[number]

/** The remote of each folder, or `null` for one without. */
export type Remotes = Readonly<Record<string, ProjectRemote | null>>

interface Input {
  /** The projects of this computer. */
  projects: readonly Project[]
  remotes: Remotes
  /** What the repository had last time. */
  known: readonly SyncedProject[]
  linked: LinkedProjects
  /** The entries someone here took out since. */
  removed: readonly string[]
  /** What `settings.json` has under `projects`. */
  file: readonly unknown[]
}

type Merged = {
  /** The projects of this computer that change. */
  changes: Project[]
  /** What the repository has now, to tell later which side changed. */
  known: SyncedProject[]
  /** The entries it should have, with the ones rcode can't read. */
  file: unknown[]
  linked: LinkedProjects
}

/** Which folder a remote is, whatever the way each computer reaches it. */
export function remoteKey({ url, path }: ProjectRemote): string {
  const { hostname, name } = describeRepository(url)
  return `${hostname}/${name}`.toLowerCase() + (path ? `:${path}` : "")
}

/** Finds the project of this computer that an entry is. */
export function findLinked(
  entry: SyncedProject,
  projects: readonly Project[],
  remotes: Remotes,
  linked: LinkedProjects
): Project | undefined {
  const id = linked[entry.id]?.projectId
  const keys = new Set(entry.repositories.map(remoteKey))
  // Another entry's already, even when it has the same repository.
  const taken = new Set(
    Object.entries(linked)
      .filter(([other]) => other !== entry.id)
      .map(([, { projectId }]) => projectId)
  )
  return (
    projects.find((project) => project.id === id) ??
    projects.find((project) => project.id === entry.id) ??
    projects.find(
      ({ id, folders }) =>
        !taken.has(id) &&
        folders.some((folder) => {
          const remote = remotes[folder]
          return remote ? keys.has(remoteKey(remote)) : false
        })
    )
  )
}

/**
 * Joins this computer's projects with the repository's, one by one and part by
 * part. As with the other settings, what changed here since the last sync wins
 * and the rest comes from the repository. A project whose entry is gone stays
 * here and stops syncing, so a sync never takes one away.
 */
export function mergeProjects(input: Input): Merged {
  const { projects, remotes, known, linked, removed } = input
  const last = new Map(known.map((entry) => [entry.id, entry]))
  const free = new Set(projects)
  const changes: Project[] = []
  const nextKnown: SyncedProject[] = []
  const file: unknown[] = []
  const nextLinked: LinkedProjects = {}
  const ids = new Set<string>()

  for (const raw of input.file) {
    const parsed = syncedProjectSchema.safeParse(raw)
    if (!parsed.success || ids.has(parsed.data.id)) {
      file.push(raw)
      continue
    }
    const theirs = parsed.data
    ids.add(theirs.id)
    if (removed.includes(theirs.id)) continue

    const mine = findLinked(theirs, [...free], remotes, linked)
    if (mine) free.delete(mine)
    const link = linked[theirs.id]
    if (mine?.isSynced === false) {
      // Turned off here. One that never synced here is only the others'.
      if (link) continue
      file.push(raw)
      nextKnown.push(theirs)
      continue
    }
    if (!mine) {
      file.push(raw)
      nextKnown.push(theirs)
      continue
    }

    const merged = mergeProject({
      mine,
      theirs,
      // Without a link, nothing here can be a change of what it was.
      last: link && last.get(theirs.id),
      before: link?.folders ?? {},
      remotes,
    })
    if (!isSameSetting(merged.project, mine)) changes.push(merged.project)
    nextKnown.push(theirs)
    if (!merged.entry) continue
    file.push(
      isSameSetting(merged.entry, theirs)
        ? raw
        : { ...(raw as object), ...merged.entry }
    )
    nextLinked[theirs.id] = linkOf(merged.project, remotes)
  }

  for (const mine of free) {
    if (mine.isSynced === false) continue
    const [id] =
      Object.entries(linked).find(
        ([id, { projectId }]) => projectId === mine.id && !ids.has(id)
      ) ?? []
    if (id && last.has(id)) {
      changes.push({ ...mine, isSynced: false })
      continue
    }
    const repositories = remotesOf(mine.folders, remotes)
    if (!repositories.length) continue
    const entry = syncedProjectSchema.safeParse({
      id: ids.has(mine.id) ? crypto.randomUUID() : mine.id,
      name: mine.name,
      icon: mine.icon,
      repositories,
      scripts: toSynced(mine.scripts),
    })
    if (!entry.success) continue
    file.push(entry.data)
    nextLinked[entry.data.id] = linkOf(mine, remotes)
  }

  return { changes, known: nextKnown, file, linked: nextLinked }
}

interface ProjectInput {
  mine: Project
  theirs: SyncedProject
  last: SyncedProject | undefined
  /** The folders it had last time, with the key of their remote. */
  before: Readonly<Record<string, string>>
  remotes: Remotes
}

/** Joins one project. It has no entry when none of its folders has a remote. */
function mergeProject({ mine, theirs, last, before, remotes }: ProjectInput): {
  project: Project
  entry: SyncedProject | undefined
} {
  const own = remotesOf(mine.folders, remotes)
  const ownKeys = new Set(own.map(remoteKey))
  const theirKeys = new Set(theirs.repositories.map(remoteKey))
  const lastKeys = new Set(last?.repositories.map(remoteKey))
  const takenOut = new Set(
    Object.entries(before)
      .filter(
        ([folder, key]) => !mine.folders.includes(folder) && !ownKeys.has(key)
      )
      .map(([, key]) => key)
  )
  const repositories = [
    ...theirs.repositories.filter((remote) => !takenOut.has(remoteKey(remote))),
    ...own.filter((remote) => {
      const key = remoteKey(remote)
      return !theirKeys.has(key) && !lastKeys.has(key)
    }),
  ]
  const kept = mine.folders.filter((folder) => {
    const remote = remotes[folder]
    const key = remote && remoteKey(remote)
    return !key || theirKeys.has(key) || !lastKeys.has(key)
  })

  const name = pick(mine.name, last?.name, theirs.name)
  const icon = pick(mine.icon, last?.icon, theirs.icon)
  const scripts = mergeScripts(
    mine.scripts ?? [],
    last?.scripts,
    theirs.scripts
  )
  const project: Project = {
    ...mine,
    name,
    icon,
    // A project always has one, even if every other computer dropped it.
    folders: kept.length ? kept : mine.folders,
    scripts: scripts.length || mine.scripts ? scripts : undefined,
  }
  const entry = {
    id: theirs.id,
    name,
    icon,
    repositories,
    scripts: scripts.length || theirs.scripts ? toSynced(scripts) : undefined,
  }
  return { project, entry: repositories.length ? entry : undefined }
}

/** Joins the scripts by id. What another computer wrote has to be allowed. */
function mergeScripts(
  mine: readonly Script[],
  last: readonly SyncedScript[] | undefined,
  theirs: readonly SyncedScript[] = []
): Script[] {
  const scripts: Script[] = []
  const used = new Set<string>()
  const known = last?.map(toSyncedScript)
  for (const script of theirs.map(toSyncedScript)) {
    const before = known?.find(({ id }) => id === script.id)
    const own =
      mine.find(({ id }) => id === script.id) ??
      // The same one, written on both computers before they were connected.
      (last ? undefined : mine.find((other) => isSameScript(other, script)))
    if (own) used.add(own.id)
    // It was here, so someone took it out.
    else if (before) continue
    const next = own
      ? pick(toSyncedScript({ ...own, id: script.id }), before, script)
      : script
    const isAllowed =
      own !== undefined &&
      !own.isPending &&
      own.command === next.command &&
      (own.runsInWorktrees || !next.runsInWorktrees)
    if (own && isSameSetting(toSyncedScript(own), next)) scripts.push(own)
    else scripts.push(isAllowed ? next : { ...next, isPending: true })
  }
  for (const script of mine) {
    if (used.has(script.id)) continue
    const before = known?.find(({ id }) => id === script.id)
    // Taken out on another computer, and not changed here since.
    if (before && isSameSetting(toSyncedScript(script), before)) continue
    scripts.push(script)
  }
  return scripts
}

function pick<T>(mine: T, last: T | undefined, theirs: T): T {
  return last !== undefined && !isSameSetting(mine, last) ? mine : theirs
}

function isSameScript(a: SyncedScript, b: SyncedScript): boolean {
  return a.name === b.name && a.command === b.command
}

function toSynced(scripts: readonly Script[] = []): SyncedScript[] | undefined {
  return scripts.length ? scripts.map(toSyncedScript) : undefined
}

/** A script without whether it's allowed, which each computer decides. */
function toSyncedScript({
  id,
  name,
  command,
  runsInWorktrees,
}: Script): SyncedScript {
  return { id, name, command, ...(runsInWorktrees && { runsInWorktrees }) }
}

function linkOf(
  { id, folders }: Project,
  remotes: Remotes
): LinkedProjects[string] {
  const keys = folders.flatMap((folder) => {
    const remote = remotes[folder]
    return remote ? [[folder, remoteKey(remote)]] : []
  })
  return { projectId: id, folders: Object.fromEntries(keys) }
}

function remotesOf(
  folders: readonly string[],
  remotes: Remotes
): ProjectRemote[] {
  const found = new Map<string, ProjectRemote>()
  for (const folder of folders) {
    const remote = remotes[folder]
    if (remote && !found.has(remoteKey(remote))) {
      const { url, path } = remote
      found.set(remoteKey(remote), path ? { url, path } : { url })
    }
  }
  return [...found.values()]
}
