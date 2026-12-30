import { useMemo } from "react"

import { usePreferences } from "@/lib/chat/preferences"
import { useProjectFiles } from "@/lib/projects/project-file"
import { findProject } from "@/lib/projects/projects"
import {
  computerSettings,
  type Resolved,
  resolveSettings,
  usableFile,
} from "@/lib/projects/settings"
import { useProjectStore } from "@/lib/projects/store"

/**
 * The settings for what works in a folder, and where each comes from, kept
 * up to date as the project, this computer or its `rcode.json` change.
 */
export function useProjectSettings(folder: string | undefined): Resolved & {
  /** What the project would have without its own settings. */
  inherited: Resolved
} {
  const preferences = usePreferences()
  const project = useProjectStore(({ projects }) =>
    findProject(projects, folder)
  )
  const root = project?.folders[0]
  const fileState = useProjectFiles(({ files }) =>
    root ? files[root] : undefined
  )
  return useMemo(() => {
    const computer = computerSettings(preferences)
    const file = usableFile(fileState)
    return {
      ...resolveSettings({ overrides: project?.settings, computer, file }),
      inherited: resolveSettings({ overrides: undefined, computer, file }),
    }
  }, [project?.settings, preferences, fileState])
}
