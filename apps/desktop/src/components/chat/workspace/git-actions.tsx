import { Skeleton } from "@repo/ui/components/skeleton"
import { useNavigate } from "@tanstack/react-router"
import {
  ArrowUpFromLine,
  CloudUpload,
  GitCommitHorizontal,
  GitPullRequest,
} from "lucide-react"

import { GitStepButton } from "@/components/git/git-step-button"
import { QuickActionButton } from "@/components/git/quick-action-button"
import { useAgentWorking } from "@/hooks/git/use-agent-working"
import { useGitBusy, usePush } from "@/hooks/git/use-git-mutations"
import { useGitStatus } from "@/hooks/git/use-git-status"
import type { PullRequest } from "@/lib/chat/pull-requests"
import { planGitActions } from "@/lib/git/actions"
import { type GitDialog, openGitDialog } from "@/lib/git/dialogs"
import { planQuickAction } from "@/lib/git/quick-action"
import { pullRequestTerm } from "@/lib/pull-requests/hosts"
import { pullRequestLink } from "@/lib/pull-requests/links"

interface Props {
  chatId: string
  /** Where the agent works. */
  checkout: string
  /** The project's folder. */
  folder: string
  /** The pull request of the checked-out branch, when there is one. */
  branchPullRequest: PullRequest | undefined
  /** Whether the card is docked, or else a popover a dialog would cover. */
  docked: boolean
  onClose: () => void
}

/**
 * Commit, Push and Create PR for a chat's checkout, with the next step the one
 * that stands out. When several are left, a button over them does them all.
 * Without a remote, Publish takes the place of the last two. Nothing shows
 * outside a git repository.
 */
export function GitActions({
  chatId,
  checkout,
  folder,
  branchPullRequest,
  docked,
  onClose,
}: Props) {
  const navigate = useNavigate()
  const status = useGitStatus(checkout, true)
  const isAgentWorking = useAgentWorking(checkout)
  const isBusy = useGitBusy(checkout)
  const target = { chatId, checkout, folder }
  const push = usePush(target)
  const pending = push.isPending ? "push" : undefined
  /** A dialog opens over the page, so a popover gives way to it. */
  function openDialog(kind: GitDialog["kind"]): void {
    if (!docked) onClose()
    openGitDialog({ ...target, kind })
  }

  if (status.isPending && status.fetchStatus !== "idle") {
    // Holds the row's room, so the card doesn't jump when it arrives.
    return (
      <div aria-hidden="true" className="grid grid-cols-3 gap-1 px-2 py-1">
        <Skeleton className="h-8" />
        <Skeleton className="h-8" />
        <Skeleton className="h-8" />
      </div>
    )
  }
  if (!status.data) return null

  const branch = status.data.branch
  const isOpen =
    branchPullRequest &&
    branchPullRequest.headRef === branch &&
    (branchPullRequest.state === "open" || branchPullRequest.state === "draft")
  const plan = planGitActions({
    status: status.data,
    isAgentWorking,
    openPullRequestUrl: isOpen ? branchPullRequest.url : undefined,
  })
  const { noun } = plan
  const quick = planQuickAction(status.data, plan)
  // Only one button stands out, and it's the one that does the most.
  const next = quick ? undefined : plan.next

  return (
    <div className="flex flex-col gap-1 px-2 py-1">
      <QuickActionButton
        action={quick}
        branch={branch ?? ""}
        isBusy={isBusy}
        noun={pullRequestTerm(status.data.host ?? undefined)}
        onAsk={() => openDialog("defaultBranch")}
        target={target}
      />
      <div className="flex gap-1">
        <GitStepButton
          icon={GitCommitHorizontal}
          isBusy={isBusy}
          isNext={next === "commit"}
          label="Commit"
          onClick={() => openDialog("commit")}
          state={plan.commit}
        />
        {status.data.hasRemote ? (
          <>
            <GitStepButton
              icon={ArrowUpFromLine}
              isBusy={isBusy}
              isNext={next === "push"}
              isPending={pending === "push"}
              label="Push"
              onClick={() => {
                if (!branch) return
                if (plan.push.needsApproval) openDialog("push")
                else {
                  push.mutate(branch)
                }
              }}
              state={plan.push}
            />
            <GitStepButton
              icon={GitPullRequest}
              isBusy={isBusy && !plan.pullRequest.openUrl}
              isNext={next === "pullRequest"}
              label={
                plan.pullRequest.openUrl ? `View ${noun}` : `Create ${noun}`
              }
              onClick={() => {
                const url = plan.pullRequest.openUrl
                if (!url) return openDialog("pullRequest")
                onClose()
                void navigate(pullRequestLink(url))
              }}
              state={plan.pullRequest}
            />
          </>
        ) : (
          <GitStepButton
            icon={CloudUpload}
            isBusy={isBusy}
            isNext={next === "publish"}
            label="Publish repository"
            onClick={() => openDialog("publish")}
            state={plan.publish}
          />
        )}
      </div>
    </div>
  )
}
