import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"

import { useGitStatus } from "@/hooks/git/use-git-status"
import { useQuickAction } from "@/hooks/git/use-quick-action"
import { closeGitDialog, type GitTarget } from "@/lib/git/dialogs"
import { pullRequestTerm } from "@/lib/pull-requests/hosts"

interface Props {
  target: GitTarget
  open: boolean
}

/**
 * Asks before committing and pushing the default branch in one click, and
 * offers a new branch for the same work instead.
 */
export function DefaultBranchDialog({ target, open }: Props) {
  const { data } = useGitStatus(target.checkout, true)
  const run = useQuickAction(target, pullRequestTerm(data?.host ?? undefined))
  const branch = data?.branch
  const count = data?.files.length ?? 0

  function start(startsBranch: boolean): void {
    if (!branch) return
    run.mutate({ steps: ["commit", "push"], branch, startsBranch })
    closeGitDialog()
  }

  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (!next) closeGitDialog()
      }}
      open={open}
    >
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>
            Commit and push to {branch ?? "the default branch"}?
          </AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            {branch} is the default branch, so{" "}
            {count === 1 ? "this file goes" : `these ${count} files go`} to
            everyone without a review. A new branch keeps {branch} as it is on{" "}
            {data?.remote ?? "the remote"}.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <Button
            disabled={!branch}
            onClick={() => start(false)}
            variant="outline"
          >
            Push to {branch}
          </Button>
          <Button disabled={!branch} onClick={() => start(true)}>
            Use a new branch
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
