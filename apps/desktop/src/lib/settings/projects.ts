import { isSameSetting } from "@/lib/settings/merge"
import {
  mergeProjectSettings,
  toSyncedSettings,
} from "@/lib/settings/project-settings"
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
  /**
   * What the repository had last time of projects whose entry can't be read
   * now, like one a newer rcode wrote. They wait until it can.
   */
  waiting: SyncedProject[]
}

/** Which folder a remote is, whatever the way each computer reaches it. */
export function remoteKey({ url, path }: ProjectRemote): string {
  const { hostname, name } = describeRepository(url)
  return `${hostname}/${name}`.toLowerCase() + (path ? `:${path}` : "")
}

/**
 * Finds the project of this computer that each entry is. The surest signs go
 * first for all of them, so a guess never takes another entry's project: the
 * last sync, the same id, the same repositories, and then a project that only
 * lacks some of them, when it can't be any other.
 */
export function matchProjects(
  entries: readonly SyncedProject[],
  projects: readonly Project[],
  remotes: Remotes,
  linked: LinkedProjects
): Map<string, Project> {
  const matches = new Map<string, Project>()
  const free = new Set(projects)
  const left = new Set(entries)
  function match(entry: SyncedProject, project: Project | undefined): void {
    if (!project) return
    matches.set(entry.id, project)
    free.delete(project)
    left.delete(entry)
  }
  const find = (id: string | undefined) =>
    [...free].find((project) => project.id === id)

  for (const entry of entries) match(entry, find(linked[entry.id]?.projectId))
  for (const entry of [...left]) match(entry, find(entry.id))

  const keys = new Map<SyncedProject | Project, Set<string>>()
  for (const entry of left) {
    keys.set(entry, new Set(entry.repositories.map(remoteKey)))
  }
  for (const project of free) {
    const own = remotesOf(project.folders, remotes)
    if (own.length) keys.set(project, new Set(own.map(remoteKey)))
  }
  const isPart = (entry: SyncedProject, project: Project) => {
    const [a, b] = [keys.get(entry), keys.get(project)]
    return Boolean(a && b && (isInside(a, b) || isInside(b, a)))
  }
  for (const entry of [...left]) {
    const size = keys.get(entry)?.size
    match(
      entry,
      [...free].find(
        (project) => isPart(entry, project) && keys.get(project)?.size === size
      )
    )
  }
  const sure = [...left].flatMap((entry) => {
    const [project, ...others] = [...free].filter((project) =>
      isPart(entry, project)
    )
    if (!project || others.length) return []
    const isOnly = [...left].every(
      (other) => other === entry || !isPart(other, project)
    )
    return isOnly ? [{ entry, project }] : []
  })
  for (const { entry, project } of sure) match(entry, project)
  return matches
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
  const parsed = input.file.map((raw) => syncedProjectSchema.safeParse(raw))
  const unreadable = new Set(
    parsed.flatMap(({ success }, index) => {
      const id = success ? undefined : readId(input.file[index])
      return id === undefined ? [] : [id]
    })
  )
  const waiting = known.filter(
    ({ id }) => unreadable.has(id) && linked[id] !== undefined
  )
  const heldIds = new Set([
    ...unreadable,
    ...[...unreadable].map((id) => linked[id]?.projectId),
  ])
  const free = new Set(projects.filter(({ id }) => !heldIds.has(id)))
  // The first of each id, since a copied entry can keep the id of the other.
  const entries = new Map<string, SyncedProject>()
  for (const { data } of parsed) {
    if (data && !entries.has(data.id)) entries.set(data.id, data)
  }
  // Someone took their entry out, so they aren't any other's.
  const gone = new Set(
    Object.entries(linked).flatMap(([id, { projectId }]) =>
      last.has(id) && !entries.has(id) ? [projectId] : []
    )
  )
  const matches = matchProjects(
    [...entries.values()].filter(({ id }) => !removed.includes(id)),
    [...free].filter(({ id }) => !gone.has(id)),
    remotes,
    linked
  )
  const changes: Project[] = []
  const nextKnown: SyncedProject[] = [...waiting]
  const file: unknown[] = []
  const nextLinked: LinkedProjects = Object.fromEntries(
    Object.entries(linked).filter(([id]) => unreadable.has(id))
  )
  const ids = new Set<string>()

  for (const [index, raw] of input.file.entries()) {
    const theirs = parsed[index]?.data
    if (!theirs || ids.has(theirs.id)) {
      if (!removed.includes(readId(raw) ?? "")) file.push(raw)
      continue
    }
    ids.add(theirs.id)
    if (removed.includes(theirs.id)) continue

    const mine = matches.get(theirs.id)
    if (mine) free.delete(mine)
    // One of a project that was removed says nothing about the one here now.
    const link =
      linked[theirs.id]?.projectId === mine?.id ? linked[theirs.id] : undefined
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
      settings: toSyncedSettings(mine.settings),
    })
    if (!entry.success) continue
    file.push(entry.data)
    nextLinked[entry.data.id] = linkOf(mine, remotes)
  }

  return { changes, known: nextKnown, file, linked: nextLinked, waiting }
}

function isInside(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return [...a].every((key) => b.has(key))
}

function readId(raw: unknown): string | undefined {
  const isObject = typeof raw === "object" && raw !== null && "id" in raw
  return isObject && typeof raw.id === "string" ? raw.id : undefined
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
  // Another computer took these out, and they stay here as the only folder.
  const leftKeys = new Set(
    mine.folders.flatMap((folder) => (last && before[folder]) ?? [])
  )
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
      return !theirKeys.has(key) && !lastKeys.has(key) && !leftKeys.has(key)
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
  const settings = mergeProjectSettings({
    mine: mine.settings,
    last: last?.settings,
    hasLink: last !== undefined,
    theirs: theirs.settings,
  })
  const project: Project = {
    ...mine,
    name,
    icon,
    settings: settings.settings,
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
    settings: settings.entry,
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
    if (own && isSameSetting(toSyncedScript(own), next)) {
      scripts.push(own)
      continue
    }
    const formerIds = [
      ...(own?.formerIds ?? []),
      ...(own && own.id !== next.id ? [own.id] : []),
    ]
    scripts.push({
      ...next,
      ...(formerIds.length > 0 && { formerIds }),
      ...(!isAllowed && { isPending: true }),
    })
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
  fromFile,
}: Script): SyncedScript {
  return {
    id,
    name,
    command,
    ...(runsInWorktrees && { runsInWorktrees }),
    ...(fromFile !== undefined && { fromFile }),
  }
}

/**
 * The links to keep before the repository has the projects of this computer:
 * only with what it had already, so the rest still counts as added here.
 */
export function readLinks(
  known: readonly SyncedProject[],
  linked: LinkedProjects
): LinkedProjects {
  const links: LinkedProjects = {}
  for (const { id, repositories } of known) {
    const link = linked[id]
    if (!link) continue
    const keys = new Set(repositories.map(remoteKey))
    const folders = Object.entries(link.folders).filter(([, key]) =>
      keys.has(key)
    )
    links[id] = { ...link, folders: Object.fromEntries(folders) }
  }
  return links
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
