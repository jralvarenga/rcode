import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Search } from "lucide-react"

import { BranchList } from "@/components/worktrees/branch-list"
import { CheckoutMenu } from "@/components/worktrees/checkout-menu"
import { useCheckout } from "@/hooks/worktrees/use-checkout"
import {
  useWorktreeBranches,
  useWorktreeStatus,
} from "@/hooks/worktrees/use-worktrees"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** Where they are checked out. */
  folder: string
  /** Whether an agent works there, which a switch would confuse. */
  isBusy: boolean
  /** How many to show in a narrow place. All of them without it. */
  limit?: number
  /** Goes to the worktree that has the branch that was chosen. */
  onHolder: (worktree: Worktree) => void
}

/** What a worktree has been on, and the way to check out anything else. */
export function WorktreeBranches({ folder, isBusy, limit, onHolder }: Props) {
  const { data: branches, error } = useWorktreeBranches(folder)
  const { data: status } = useWorktreeStatus(folder)
  const checkout = useCheckout(folder)
  const target = checkout.isPending ? checkout.variables : undefined
  const pending =
    target &&
    (target.kind === "pullRequest" ? `#${target.number}` : target.name)
  const problem = checkout.error ?? error
  const isCompact = limit !== undefined
  return (
    <div className="flex min-w-0 flex-col">
      {branches ? (
        <BranchList
          branches={branches.slice(0, limit)}
          folder={folder}
          isCompact={isCompact}
          isDisabled={isBusy}
          onCheckout={(name) => checkout.mutate({ kind: "branch", name })}
          pending={pending}
        />
      ) : (
        !error && <Skeleton className="m-2 h-5 rounded-md" />
      )}
      <CheckoutMenu
        changed={status?.changed}
        current={branches?.find(({ isCurrent }) => isCurrent)?.name ?? ""}
        folder={folder}
        onBranch={(name) => checkout.mutate({ kind: "branch", name })}
        onCreate={(name) => checkout.mutate({ kind: "create", name })}
        onHolder={onHolder}
        onPullRequest={({ number }) =>
          checkout.mutate({ kind: "pullRequest", number })
        }
        trigger={
          <Button
            className="h-8 w-full justify-start gap-2.5 px-2 font-normal text-muted-foreground"
            disabled={isBusy || checkout.isPending}
            size="sm"
            title={isBusy ? "An agent is working here" : undefined}
            variant="ghost"
          />
        }
      >
        <Search />
        {target?.kind === "pullRequest"
          ? `Checking out #${target.number}…`
          : "Check out a branch or PR…"}
      </CheckoutMenu>
      {problem && (
        <p
          className="px-2 py-1 text-xs wrap-anywhere text-destructive"
          role="alert"
        >
          {problem instanceof Error ? problem.message : String(problem)}
        </p>
      )}
    </div>
  )
}
