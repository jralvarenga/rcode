import { queryOptions, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { useGithubAccountKey } from "@/hooks/pull-requests/use-pull-request-inbox"
import { whileFocused } from "@/lib/on-screen"
import {
  fetchOpenPullRequests,
  fetchWorktreeBranches,
  fetchWorktreeStatus,
  fetchWorktrees,
} from "@/lib/worktrees/commands"

const REFRESH_MS = 30_000

/** Asks for a folder's worktrees. Agents and terminals change them too. */
export function worktreesOptions(folder: string | undefined, isShown = true) {
  return queryOptions({
    queryKey: ["worktrees", folder],
    queryFn: () => fetchWorktrees(folder ?? ""),
    enabled: isShown && Boolean(folder) && isTauri(),
    refetchOnWindowFocus: "always",
    refetchInterval: whileFocused(REFRESH_MS),
    meta: { errorTitle: "Couldn’t read the worktrees" },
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
    refetchInterval: whileFocused(REFRESH_MS),
  })
}

/** Lists the branches used in a worktree, while they are shown. */
export function useWorktreeBranches(folder: string | undefined) {
  return useQuery({
    queryKey: ["worktree-branches", folder],
    queryFn: () => fetchWorktreeBranches(folder ?? ""),
    enabled: Boolean(folder) && isTauri(),
    refetchOnWindowFocus: "always",
    refetchInterval: whileFocused(REFRESH_MS),
    meta: { errorTitle: "Couldn’t read the branches" },
  })
}

/** Lists the open pull requests of a folder's repository, on GitHub only. */
export function useOpenPullRequests(folder: string | undefined) {
  const account = useGithubAccountKey()
  return useQuery({
    queryKey: ["open-pull-requests", folder, account],
    queryFn: () => fetchOpenPullRequests(folder ?? ""),
    enabled: Boolean(folder && account) && isTauri(),
    staleTime: 60_000,
    // A repository that isn't on GitHub fails every time.
    retry: false,
  })
}
