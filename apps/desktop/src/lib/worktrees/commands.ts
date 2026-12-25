import { z } from "zod"

import { usePreferences } from "@/lib/chat/preferences"
import { callDesktop } from "@/lib/desktop"
import { queryClient } from "@/lib/query-client"
import { DEFAULT_LOCATION } from "@/lib/worktrees/location"
import {
  type Worktree,
  type WorktreeStatus,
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

interface NewWorktree {
  folder: string
  branch: string
  base?: string
  /** Picks another name when the branch exists, instead of opening it. */
  isUnique?: boolean
}

/** Makes a worktree where Settings says they go. */
export async function createWorktree({
  folder,
  branch,
  base,
  isUnique = false,
}: NewWorktree): Promise<Worktree> {
  const { worktreesFolder, worktreesFromRemote } = usePreferences.getState()
  const worktree = await callDesktop(
    "create_worktree",
    {
      worktree: {
        folder,
        branch,
        base: base ?? null,
        fromRemote: worktreesFromRemote,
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

/** Brings back a chat's worktree, if its folder was removed. */
export async function restoreWorktree(
  folder: string,
  worktree: string,
  branch: string | undefined
): Promise<void> {
  const args = { folder, worktree, branch: branch ?? null }
  await callDesktop("restore_worktree", args, z.unknown())
}

/** Reads the lists again. Every folder of a repository shares them. */
export function refreshWorktrees(): void {
  void queryClient.invalidateQueries({ queryKey: ["worktrees"] })
  void queryClient.invalidateQueries({ queryKey: ["worktree-status"] })
  void queryClient.invalidateQueries({ queryKey: ["branches"] })
}
