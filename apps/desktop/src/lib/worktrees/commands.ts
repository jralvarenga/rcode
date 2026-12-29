import { z } from "zod"

import { usePreferences } from "@/lib/chat/preferences"
import { callDesktop } from "@/lib/desktop"
import { settingsFor } from "@/lib/projects/settings"
import { queryClient } from "@/lib/query-client"
import { DEFAULT_LOCATION } from "@/lib/worktrees/location"
import {
  type CleanedWorktree,
  cleanedWorktreeSchema,
  type OpenPullRequest,
  openPullRequestSchema,
  type Worktree,
  type WorktreeBranch,
  type WorktreeStatus,
  worktreeBranchSchema,
  worktreeSchema,
  worktreeStatusSchema,
} from "@/models/worktree"

/** Lists a folder's worktrees, or `null` when git doesn't track it. */
export function fetchWorktrees(folder: string): Promise<Worktree[] | null> {
  return callDesktop(
    "list_worktrees",
    { folder },
    z.array(worktreeSchema).nullable()
  )
}

export function fetchWorktreeStatus(folder: string): Promise<WorktreeStatus> {
  return callDesktop("worktree_status", { folder }, worktreeStatusSchema)
}

/** The branches a worktree has had checked out, the latest first. */
export function fetchWorktreeBranches(
  folder: string
): Promise<WorktreeBranch[]> {
  return callDesktop(
    "worktree_branches",
    { folder },
    z.array(worktreeBranchSchema)
  )
}

/** The open pull requests of a folder's repository on GitHub. */
export function fetchOpenPullRequests(
  folder: string
): Promise<OpenPullRequest[]> {
  return callDesktop(
    "repository_pull_requests",
    { folder },
    z.array(openPullRequestSchema)
  )
}

/** Checks a pull request's branch out in a folder, forks included. */
export async function checkoutPullRequest(
  folder: string,
  number: number
): Promise<void> {
  await callDesktop("checkout_pull_request", { folder, number }, z.null())
}

interface NewWorktree {
  folder: string
  /** What its folder is called. Without one, it's named after the branch. */
  name?: string
  /** Checks this pull request out, instead of `branch`. */
  pullRequest?: number
  branch?: string
  base?: string
  /** Picks another name when the branch exists, instead of opening it. */
  isUnique?: boolean
  /** Whether it starts from the remote's latest commit, unlike in Settings. */
  fromRemote?: boolean
}

/** Makes a worktree where Settings says they go. */
export async function createWorktree({
  folder,
  name,
  pullRequest,
  branch = "",
  base,
  isUnique = false,
  fromRemote,
}: NewWorktree): Promise<Worktree> {
  const { worktreesFolder } = usePreferences.getState()
  const { worktreesFromRemote } = settingsFor(folder)
  const worktree = await callDesktop(
    "create_worktree",
    {
      worktree: {
        folder,
        name: name || null,
        pullRequest: pullRequest ?? null,
        branch,
        base: base ?? null,
        fromRemote: fromRemote ?? worktreesFromRemote,
        location: worktreesFolder || DEFAULT_LOCATION,
        isUnique,
      },
    },
    worktreeSchema
  )
  refreshWorktrees()
  return worktree
}

/** Removes a worktree's folder. Without `force`, git keeps unsaved work. */
export async function removeWorktree(
  folder: string,
  path: string,
  { force, deleteBranch }: { force: boolean; deleteBranch: boolean }
): Promise<void> {
  const args = { folder, path, force, deleteBranch }
  // The folder can be gone even when its branch couldn't be deleted.
  await callDesktop("remove_worktree", args, z.null()).finally(refreshWorktrees)
}

/** The worktrees being deleted, so no agent starts in one that is going. */
const cleaning = new Map<string, Promise<unknown>>()

/**
 * Deletes the worktree of settled chats, only if rcode made it and nothing is
 * lost with it. `branches` are the ones its chats would come back on.
 */
export async function cleanWorktree(
  folder: string,
  worktree: string,
  { branches, force }: { branches: string[]; force: boolean }
): Promise<CleanedWorktree> {
  const { worktreesFolder } = usePreferences.getState()
  // Those made before another place was chosen are still in the default one.
  const locations = [DEFAULT_LOCATION, worktreesFolder ?? DEFAULT_LOCATION]
  const cleaned = callDesktop(
    "clean_worktree",
    { folder, worktree, branches, locations, force },
    cleanedWorktreeSchema
  )
  cleaning.set(worktree, cleaned)
  try {
    return await cleaned
  } finally {
    if (cleaning.get(worktree) === cleaned) cleaning.delete(worktree)
    refreshWorktrees()
  }
}

/**
 * Brings back a chat's worktree, if its folder was removed. Returns whether it
 * had to, since a new one isn't set up.
 */
export async function restoreWorktree(
  folder: string,
  worktree: string,
  branch: string | undefined
): Promise<boolean> {
  await cleaning.get(worktree)?.catch(() => undefined)
  const args = { folder, worktree, branch: branch ?? null }
  const isRestored = await callDesktop("restore_worktree", args, z.boolean())
  if (isRestored) refreshWorktrees()
  return isRestored
}

/** Reads the lists again. Every folder of a repository shares them. */
export function refreshWorktrees(): void {
  void queryClient.invalidateQueries({ queryKey: ["worktrees"] })
  void queryClient.invalidateQueries({ queryKey: ["worktree-status"] })
  void queryClient.invalidateQueries({ queryKey: ["worktree-branches"] })
  void queryClient.invalidateQueries({ queryKey: ["branches"] })
}
