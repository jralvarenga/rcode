import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import { isElsewhere } from "@/lib/host/host"
import { useProjectStore } from "@/lib/projects/store"
import { matchProjects, type Remotes, remoteKey } from "@/lib/settings/projects"
import { readRemotes } from "@/lib/settings/remotes"
import { useSettingsSync } from "@/lib/settings/sync"
import type { Project } from "@/models/project"
import type { ProjectRemote, SyncedProject } from "@/models/synced-project"

/** Whether this window's projects sync, which another computer's don't. */
export function useIsSyncing(): boolean {
  return useSettingsSync((state) => state.repository !== null) && !isElsewhere()
}

/** Where each folder can be cloned from, once it's known. */
export function useRemotes(folders: readonly string[]): Remotes | undefined {
  const isSyncing = useIsSyncing()
  const { data } = useQuery({
    queryKey: ["folder-remotes", folders],
    queryFn: () => {
      const { knownProjects, linkedProjects } = useSettingsSync.getState()
      return readRemotes(folders, knownProjects, linkedProjects)
    },
    enabled: isSyncing,
    placeholderData: keepPreviousData,
  })
  return isSyncing ? data : undefined
}

/** Whether the remotes are of these folders, not of the ones shown before. */
function isRead(
  folders: readonly string[],
  remotes: Remotes | undefined
): remotes is Remotes {
  return remotes !== undefined && folders.every((folder) => folder in remotes)
}

/** The synced projects that aren't on this computer. */
export function useMissingProjects(): SyncedProject[] {
  const { projects, isLoaded } = useProjectStore()
  const known = useSettingsSync((state) => state.knownProjects)
  const linked = useSettingsSync((state) => state.linkedProjects)
  const folders = useMemo(
    () => projects.flatMap((project) => project.folders),
    [projects]
  )
  const remotes = useRemotes(folders)
  return useMemo(() => {
    if (!isLoaded || !isRead(folders, remotes)) return []
    const here = matchProjects(known, projects, remotes, linked)
    return known.filter(({ id }) => !here.has(id))
  }, [isLoaded, folders, remotes, known, projects, linked])
}

type ProjectSyncState = {
  entry: SyncedProject | undefined
  /** What other computers have of it and this one doesn't. */
  missing: ProjectRemote[]
  /** The folders no other computer can get. */
  unavailable: ReadonlySet<string>
}

/** What of a project isn't on every computer. */
export function useProjectSync(project: Project): ProjectSyncState {
  const known = useSettingsSync((state) => state.knownProjects)
  const linked = useSettingsSync((state) => state.linkedProjects)
  const remotes = useRemotes(project.folders)
  if (!isRead(project.folders, remotes) || project.isSynced === false) {
    return { entry: undefined, missing: [], unavailable: new Set() }
  }
  const entry = known.find(({ id }) => linked[id]?.projectId === project.id)
  const here = new Set(
    project.folders.flatMap((folder) => {
      const remote = remotes[folder]
      return remote ? remoteKey(remote) : []
    })
  )
  return {
    entry,
    missing:
      entry?.repositories.filter((remote) => !here.has(remoteKey(remote))) ??
      [],
    unavailable: new Set(
      project.folders.filter((folder) => remotes[folder] === null)
    ),
  }
}
