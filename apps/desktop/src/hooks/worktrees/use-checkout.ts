import { useMutation, useQueryClient } from "@tanstack/react-query"

import { refreshPullRequests } from "@/lib/chat/pull-requests"
import { switchBranch } from "@/lib/chat/workspaces"
import { checkoutPullRequest, refreshWorktrees } from "@/lib/worktrees/commands"
import type { Checkout } from "@/models/worktree"

/** Changes what is checked out in a folder: a branch or a pull request. */
export function useCheckout(folder: string | undefined) {
  const client = useQueryClient()
  return useMutation({
    // Git can't run two switches at once, so the last pick waits its turn.
    scope: { id: "branches" },
    mutationFn: async (target: Checkout) => {
      if (!folder) return
      if (target.kind === "pullRequest") {
        await checkoutPullRequest(folder, target.number)
      } else {
        await switchBranch(folder, target.name, target.kind === "create")
      }
    },
    onSettled: () => {
      refreshWorktrees()
      refreshPullRequests(folder)
      return client.invalidateQueries({
        queryKey: ["workspace-changes", folder],
      })
    },
    meta: { errorTitle: "Couldn’t switch the branch" },
  })
}
