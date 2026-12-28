import { refreshPullRequests } from "@/lib/chat/pull-requests"
import { queryClient } from "@/lib/query-client"
import { refreshWorktrees } from "@/lib/worktrees/commands"

/**
 * Reads a checkout again after git changed it: its status, its changes, its
 * branches and worktrees, and the pull requests of its project.
 */
export function refreshGit(checkout: string, folder: string): void {
  void queryClient.invalidateQueries({ queryKey: ["git-status", checkout] })
  void queryClient.invalidateQueries({
    queryKey: ["workspace-changes", checkout],
  })
  refreshWorktrees()
  refreshPullRequests(folder)
}
