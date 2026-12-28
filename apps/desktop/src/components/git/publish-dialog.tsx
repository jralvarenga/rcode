import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { Skeleton } from "@repo/ui/components/skeleton"

import { PublishForm } from "@/components/git/publish-form"
import { useHostStatuses } from "@/hooks/accounts/use-host-status"
import { useGitStatus } from "@/hooks/git/use-git-status"
import { usePublish } from "@/hooks/git/use-publish"
import { closeGitDialog, type GitTarget } from "@/lib/git/dialogs"

interface Props {
  target: GitTarget
  open: boolean
}

/** Makes a repository on a code host for a checkout that has no remote. */
export function PublishDialog({ target, open }: Props) {
  const publish = usePublish(target)
  const { data: status } = useGitStatus(target.checkout, true)
  const hosts = useHostStatuses()
  const isReading = hosts.some(({ isPending }) => isPending)

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next && !publish.isPending) closeGitDialog()
      }}
      open={open}
    >
      <DialogContent className="gap-4 motion-reduce:animate-none sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Publish repository</DialogTitle>
          <DialogDescription>
            Creates it on a code host, and pushes your commits there.
          </DialogDescription>
        </DialogHeader>
        {!status || isReading ? (
          <div aria-hidden="true" className="flex flex-col gap-4">
            <Skeleton className="h-24" />
            <Skeleton className="h-9" />
            <Skeleton className="h-14" />
          </div>
        ) : (
          <PublishForm
            isPending={publish.isPending}
            onPublish={(variables) =>
              publish.mutate(variables, { onSuccess: closeGitDialog })
            }
            status={status}
            statuses={hosts.flatMap(({ data }) => data ?? [])}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
