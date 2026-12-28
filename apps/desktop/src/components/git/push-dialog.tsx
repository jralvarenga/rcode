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
import { Spinner } from "@repo/ui/components/spinner"

import { usePush } from "@/hooks/git/use-git-mutations"
import { useGitStatus } from "@/hooks/git/use-git-status"
import { closeGitDialog, type GitTarget } from "@/lib/git/dialogs"

interface Props {
  target: GitTarget
  open: boolean
}

/**
 * Asks before pushing the default branch, since that changes it for everyone
 * who works on the repository. Other branches push without asking.
 */
export function PushDialog({ target, open }: Props) {
  const push = usePush(target)
  const { data } = useGitStatus(target.checkout, true)
  const branch = data?.branch
  const remote = data?.remote ?? "the remote"
  const commits = data?.ahead ?? 0

  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (!next && !push.isPending) closeGitDialog()
      }}
      open={open}
    >
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>
            Push to {branch ?? "the default branch"}?
          </AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            {branch} is the default branch. Pushing{" "}
            {commits === 1 ? "1 commit" : `${commits} commits`} changes it on{" "}
            {remote} for everyone, without a pull request to review them.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={push.isPending}>
            Cancel
          </AlertDialogCancel>
          <Button
            disabled={!branch || push.isPending}
            onClick={() => {
              if (branch) push.mutate(branch, { onSuccess: closeGitDialog })
            }}
          >
            {push.isPending && <Spinner />}
            {push.isPending ? "Pushing…" : `Push to ${branch ?? ""}`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
