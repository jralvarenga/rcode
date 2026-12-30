import { type UseQueryResult, useQuery } from "@tanstack/react-query"

import { findFavicon } from "@/lib/projects/folders"

const FOUND_FRESH_FOR_MS = 10 * 60_000
const MISSING_FRESH_FOR_MS = 60_000

/**
 * The favicon in a project's folders, as a data URL, or `null` without one. It
 * only decorates the project, so a failure isn't told.
 */
export function useProjectFavicon(
  folders: readonly string[]
): UseQueryResult<string | null> {
  return useQuery({
    queryKey: ["project-favicon", folders],
    queryFn: () => findFavicon(folders),
    enabled: folders.length > 0,
    gcTime: Number.POSITIVE_INFINITY,
    staleTime: ({ state }) =>
      state.data ? FOUND_FRESH_FOR_MS : MISSING_FRESH_FOR_MS,
  })
}
