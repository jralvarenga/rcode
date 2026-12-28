import { type UseMutationResult, useMutation } from "@tanstack/react-query"
import { useMemo } from "react"

import { useTheme } from "@/components/theme-provider"
import { usePreferences } from "@/lib/chat/preferences"
import { parseRepository } from "@/lib/projects/repository"
import { readLocalSettings } from "@/lib/settings/local"
import { writeSettingsFile } from "@/lib/settings/merge"
import {
  connectSettings,
  createSettings,
  syncSettings,
} from "@/lib/settings/sync"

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

/** This computer's settings as `settings.json` has them, while they change. */
export function useSettingsText(): string {
  const preferences = usePreferences()
  const { theme } = useTheme()
  // biome-ignore lint/correctness/useExhaustiveDependencies: it reads both
  return useMemo(
    () => writeSettingsFile(readLocalSettings()),
    [preferences, theme]
  )
}
