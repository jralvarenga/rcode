import {
  keepPreviousData,
  type UseMutationResult,
  useMutation,
  useQuery,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useMemo } from "react"

import { useTheme } from "@/components/theme-provider"
import { usePreferences } from "@/lib/chat/preferences"
import { parseRepository } from "@/lib/projects/repository"
import { useProjectStore } from "@/lib/projects/store"
import { readLocalSettings } from "@/lib/settings/local"
import { writeSettingsFile } from "@/lib/settings/merge"
import { mergeProjects } from "@/lib/settings/projects"
import { readRemotes } from "@/lib/settings/remotes"
import {
  connectSettings,
  createSettings,
  syncSettings,
  useSettingsSync,
} from "@/lib/settings/sync"
import { skillsOptions, toSyncedSkills } from "@/lib/skills/skills"

/** Connects the repository someone typed, in any form git or GitHub use. */
export function useConnectSettings(): UseMutationResult<void, Error, string> {
  return useMutation({
    mutationFn: (text: string) => {
      const repository = parseRepository(text)
      if (!repository) {
        throw new Error(
          "That isn’t a repository. Use owner/name for GitHub, or an https or SSH link."
        )
      }
      return connectSettings(repository.url)
    },
    meta: { errorTitle: "Couldn’t connect the repository" },
  })
}

/** Creates a private repository and connects it. */
export function useCreateSettings(): UseMutationResult<void, Error, string> {
  return useMutation({
    mutationFn: (name: string) => createSettings(name),
    meta: { errorTitle: "Couldn’t create the repository" },
  })
}

/** Tries again after a sync that failed. */
export function useRetrySync(): UseMutationResult<void, Error, void> {
  return useMutation({
    mutationFn: () => syncSettings(),
    meta: { errorTitle: "Couldn’t sync your settings" },
  })
}

/**
 * This computer's settings as `settings.json` has them, while they change.
 * The images of projects are cut short, since each is one endless line.
 */
export function useSettingsText(): string {
  const preferences = usePreferences()
  const { theme } = useTheme()
  const projects = useProjectStore((state) => state.projects)
  const known = useSettingsSync((state) => state.knownProjects)
  const linked = useSettingsSync((state) => state.linkedProjects)
  const folders = useMemo(
    () => projects.flatMap((project) => project.folders),
    [projects]
  )
  const { data: remotes } = useQuery({
    queryKey: ["folder-remotes", folders],
    queryFn: () => readRemotes(folders, known, linked),
    placeholderData: keepPreviousData,
  })
  const synced = useMemo(
    () =>
      remotes &&
      mergeProjects({
        projects,
        remotes,
        known,
        linked,
        removed: [],
        file: known,
      }).file,
    [projects, remotes, known, linked]
  )
  const { data: here } = useQuery({ ...skillsOptions, enabled: isTauri() })
  const skills = here && toSyncedSkills(here.skills)
  // biome-ignore lint/correctness/useExhaustiveDependencies: it reads both
  return useMemo(
    () =>
      writeSettingsFile({
        ...readLocalSettings(),
        ...(synced?.length && { projects: synced }),
        ...(skills && Object.keys(skills).length && { skills }),
      }).replace(/("url": "data:[^"]{40})[^"]+/g, "$1…"),
    [preferences, theme, synced, here]
  )
}
