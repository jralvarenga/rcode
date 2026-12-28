import { useMutation, useQuery } from "@tanstack/react-query"
import { useRef, useState } from "react"

import { usePreferences } from "@/lib/chat/preferences"
import { pickFolder } from "@/lib/chat/workspaces"
import { cancelClone, defaultParent, pickFolders } from "@/lib/projects/folders"
import {
  addFetched,
  checkFolders,
  cloneRemotes,
} from "@/lib/settings/fetch-project"
import type { Project } from "@/models/project"
import type { ProjectRemote, SyncedProject } from "@/models/synced-project"

interface Options {
  entry: SyncedProject
  /** Missing when none of it is on this computer. */
  project: Project | undefined
  /** What of it isn't here. */
  missing: readonly ProjectRemote[]
  onFetched: (project: Project) => void
}

/** Brings the repositories of a synced project to this computer. */
export function useFetchProject({
  entry,
  project,
  missing,
  onFetched,
}: Options) {
  const { projectsFolder, chooseProjectsFolder } = usePreferences()
  const home = useQuery({
    queryKey: ["projects-folder"],
    queryFn: defaultParent,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const parent = projectsFolder ?? home.data ?? ""
  const [progress, setProgress] = useState("")
  const cloneId = useRef<string>(undefined)

  const fetch = useMutation({
    mutationFn: async () => {
      const id = crypto.randomUUID()
      cloneId.current = id
      const options = { id, parent, onProgress: setProgress }
      const folders = await cloneRemotes(
        missing,
        project?.folders ?? [],
        options
      )
      return addFetched(entry, project, folders)
    },
    onSuccess: onFetched,
    onSettled: () => {
      cloneId.current = undefined
      setProgress("")
    },
    meta: { errorTitle: `Couldn’t fetch ${entry.name}` },
  })
  const use = useMutation({
    mutationFn: async () => {
      const folders = await pickFolders()
      if (!folders.length) return undefined
      await checkFolders(folders, missing)
      return addFetched(entry, project, folders)
    },
    onSuccess: (saved) => saved && onFetched(saved),
    meta: { errorTitle: "Couldn’t use that folder" },
  })

  return {
    parent,
    progress,
    isFetching: fetch.isPending,
    isBusy: fetch.isPending || use.isPending,
    fetch: () => fetch.mutate(),
    /** Uses a clone the person has already. */
    useFolder: () => use.mutate(),
    changeParent: async () => {
      const next = await pickFolder()
      if (next) chooseProjectsFolder(next)
    },
    /** Stops a clone, which then says so in a toast. */
    cancel: () => {
      if (cloneId.current) void cancelClone(cloneId.current)
    },
  }
}
