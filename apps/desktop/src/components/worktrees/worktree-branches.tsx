import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown, Search } from "lucide-react"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { BranchList } from "@/components/worktrees/branch-list"
import { CheckoutMenu } from "@/components/worktrees/checkout-menu"
import { useCheckout } from "@/hooks/worktrees/use-checkout"
import {
  useWorktreeBranches,
  useWorktreeStatus,
} from "@/hooks/worktrees/use-worktrees"
import type { Worktree } from "@/models/worktree"

/** Enough to go back and forth. The checkout menu finds any. */
const MAX_BRANCHES = 6

interface Props {
  /** Where they are checked out. */
  folder: string
  /** Whether an agent works there, which a switch would confuse. */
  isBusy: boolean
  /** Goes to the worktree that has the branch that was chosen. */
  onHolder: (worktree: Worktree) => void
}

/** What a worktree has been on, and the way to check out anything else. */
export function WorktreeBranches({ folder, isBusy, onHolder }: Props) {
  const { data: branches, error, refetch } = useWorktreeBranches(folder)
  const { data: status } = useWorktreeStatus(folder)
  const checkout = useCheckout(folder)
  const [isOpen, setOpen] = useState(false)
  const target = checkout.isPending ? checkout.variables : undefined
  const pending =
    target &&
    (target.kind === "pullRequest" ? `#${target.number}` : target.name)
  const shown = isOpen ? branches : branches?.slice(0, MAX_BRANCHES)
  const hidden = (branches?.length ?? 0) - MAX_BRANCHES
  return (
    <section className="flex min-w-0 flex-col gap-1">
      <div className="flex h-7 items-center justify-between gap-3 pl-2">
        <h4 className="text-xs text-muted-foreground">Branches</h4>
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
              className="font-normal text-muted-foreground"
              disabled={isBusy || checkout.isPending}
              size="xs"
              title={
                isBusy ? "An agent is working here" : "Find a branch or PR"
              }
              variant="ghost"
            />
          }
        >
          <Search />
          {target?.kind === "pullRequest"
            ? `Checking out #${target.number}…`
            : "Check out…"}
        </CheckoutMenu>
      </div>
      {shown ? (
        <BranchList
          branches={shown}
          folder={folder}
          isDisabled={isBusy}
          onCheckout={(name) => checkout.mutate({ kind: "branch", name })}
          pending={pending}
        />
      ) : error ? (
        <LoadFailed
          className="px-2 py-1"
          refetch={refetch}
          title="Couldn’t read the branches"
        >
          The branches of this worktree aren’t available right now.
        </LoadFailed>
      ) : (
        <Skeleton className="m-2 h-5 rounded-md" />
      )}
      {hidden > 0 && (
        <Button
          aria-expanded={isOpen}
          className="w-full justify-start gap-2.5 px-2 font-normal text-muted-foreground"
          onClick={() => setOpen(!isOpen)}
          size="sm"
          variant="ghost"
        >
          <ChevronDown className={cn(isOpen && "rotate-180")} />
          {isOpen ? "Show less" : `Show ${hidden} more`}
        </Button>
      )}
    </section>
  )
}
