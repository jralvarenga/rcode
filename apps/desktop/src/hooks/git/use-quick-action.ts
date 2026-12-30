import { toast } from "@repo/ui/components/toast"
import { useMutation } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"

import { gitKey } from "@/hooks/git/use-git-mutations"
import { showError } from "@/lib/errors"
import { type GitTarget, openGitDialog } from "@/lib/git/dialogs"
import { refreshGit } from "@/lib/git/refresh"
import {
  QuickActionError,
  type QuickRun,
  runQuickAction,
} from "@/lib/git/run-quick-action"
import { pullRequestLink } from "@/lib/pull-requests/links"

/**
 * Runs several git steps in one click. It goes on when the card closes, and
 * says at the end what was done, or how far it got.
 */
export function useQuickAction(target: GitTarget, noun: string) {
  const { checkout, folder } = target
  const navigate = useNavigate()
  return useMutation({
    mutationKey: gitKey(checkout),
    scope: { id: `git:${checkout}` },
    mutationFn: async (run: QuickRun) => {
      try {
        const { branch, pullRequest, needsDialog } = await runQuickAction(
          target,
          run,
          noun
        )
        if (needsDialog) {
          toast.success(`Pushed ${branch}`)
          openGitDialog({ ...target, kind: "pullRequest" })
        } else if (pullRequest) {
          toast.success(
            pullRequest.existed
              ? `Pushed ${branch} to its open ${noun}`
              : `Opened the ${noun}`,
            {
              action: {
                label: "View",
                onAction: () => void navigate(pullRequestLink(pullRequest.url)),
              },
            }
          )
        } else {
          toast.success(`Committed and pushed ${branch}`)
        }
      } catch (error) {
        const title =
          error instanceof QuickActionError ? error.title : undefined
        showError(error, title, { id: "git-quick" })
      }
    },
    onSettled: () => refreshGit(checkout, folder),
  })
}
