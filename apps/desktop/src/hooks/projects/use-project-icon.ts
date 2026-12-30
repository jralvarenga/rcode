import { queryOptions, useQuery } from "@tanstack/react-query"

import { findFavicon } from "@/lib/projects/folders"
import { readFileIcon, useProjectFiles } from "@/lib/projects/project-file"
import type { Project, ProjectIcon } from "@/models/project"

const FRESH_FOR_MS = 10 * 60_000

/** The icon in a project's folders: what `rcode.json` chose, then a favicon. */
export async function findProjectIcon(
  folders: readonly string[]
): Promise<ProjectIcon | null> {
  const [root] = folders
  if (!root) return null
  const chosen = await readFileIcon(root)
  if (chosen) return chosen
  const url = await findFavicon(folders)
  return url ? { kind: "image", url } : null
}

/** `fileVersion` looks again once the project's `rcode.json` changes. */
export function projectIconOptions(
  folders: readonly string[],
  fileVersion?: number | null
) {
  return queryOptions({
    queryKey: ["project-icon", folders, fileVersion ?? null],
    queryFn: () => findProjectIcon(folders),
    enabled: folders.length > 0,
    gcTime: Number.POSITIVE_INFINITY,
    staleTime: FRESH_FOR_MS,
  })
}

/**
 * The icon of a project, or `undefined` for the letters of its name. It only
 * decorates the project, so a failure isn't told.
 */
export function useProjectIcon({
  folders,
  icon,
}: Pick<Project, "folders"> & Partial<Pick<Project, "icon">>): {
  icon: ProjectIcon | undefined
  isLoading: boolean
} {
  const [root = ""] = folders
  const fileVersion = useProjectFiles(({ files }) => {
    const file = files[root]
    return file?.status === "read" ? file.modifiedAt : null
  })
  const found = useQuery({
    ...projectIconOptions(folders, fileVersion),
    placeholderData: (previous, query) =>
      // Only while the same folders are read again, never another project's.
      query?.queryKey[1] === folders ? previous : undefined,
  })
  if (folders.length) {
    return { icon: found.data ?? undefined, isLoading: found.isLoading }
  }
  return { icon: icon?.kind === "image" ? icon : undefined, isLoading: false }
}
