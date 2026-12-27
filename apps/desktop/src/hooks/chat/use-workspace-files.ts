import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"
import { callDesktop } from "@/lib/desktop"

/** Caches workspace names while the picker filters them locally. */
export function useWorkspaceFiles(
  folder: string | undefined,
  enabled: boolean
) {
  return useQuery({
    queryKey: ["workspace-files", folder],
    queryFn: () =>
      callDesktop("workspace_files", { folder }, z.array(z.string())),
    enabled: enabled && Boolean(folder) && isTauri(),
    staleTime: 15_000,
  })
}

/** Prioritizes a matching filename over matches in its parent directories. */
export function searchWorkspaceFiles(
  paths: readonly string[],
  query: string
): string[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return paths
    .map((path) => {
      const lower = path.toLowerCase().replace(/\/$/, "")
      const name = lower.split("/").at(-1) ?? lower
      if (!terms.every((term) => lower.includes(term))) return undefined
      const score = terms.reduce(
        (score, term) =>
          score +
          (name === term
            ? 0
            : name.startsWith(term)
              ? 1
              : name.includes(term)
                ? 2
                : 3),
        0
      )
      return { path, score }
    })
    .filter((match) => match !== undefined)
    .sort((a, b) => a.score - b.score || a.path.length - b.path.length)
    .slice(0, 120)
    .map(({ path }) => path)
}
