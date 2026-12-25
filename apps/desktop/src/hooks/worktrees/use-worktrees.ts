import { queryOptions, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { fetchWorktreeStatus, fetchWorktrees } from "@/lib/worktrees/commands"

const REFRESH_MS = 30_000

/** Asks for a folder's worktrees. Agents and terminals change them too. */
export function worktreesOptions(folder: string | undefined, isShown = true) {
  return queryOptions({
    queryKey: ["worktrees", folder],
    queryFn: () => fetchWorktrees(folder ?? ""),
    enabled: isShown && Boolean(folder) && isTauri(),
    refetchOnWindowFocus: "always",
    refetchInterval: REFRESH_MS,
  })
}

/** Lists a folder's worktrees while they are shown, or `null` without git. */
export function useWorktrees(folder: string | undefined, isShown = true) {
  return useQuery(worktreesOptions(folder, isShown))
}

/** Counts what a worktree has that isn't committed or merged. */
export function useWorktreeStatus(folder: string | undefined) {
  return useQuery({
    queryKey: ["worktree-status", folder],
    queryFn: () => fetchWorktreeStatus(folder ?? ""),
    enabled: Boolean(folder) && isTauri(),
    refetchOnWindowFocus: "always",
    refetchInterval: REFRESH_MS,
  })
}
