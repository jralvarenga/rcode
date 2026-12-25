import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown, GitBranch, GitBranchPlus } from "lucide-react"
import { useMemo } from "react"

import { BaseList } from "@/components/worktrees/base-list"
import { CheckoutList } from "@/components/worktrees/checkout-list"
import { MenuPopover } from "@/components/worktrees/menu-popover"
import { useBranches } from "@/hooks/chat/use-branches"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useCheckout } from "@/hooks/worktrees/use-checkout"
import { useWorktreeStatus } from "@/hooks/worktrees/use-worktrees"
import { chatsIn, checkedOut, findUsed } from "@/lib/worktrees/describe"
import { toWorkspace } from "@/lib/worktrees/workspace"
import type { Workspace } from "@/models/chat"
import type { Checkout, Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktrees: readonly Worktree[]
  workspace: Workspace
  /** Whether the chat was sent, and so has its branch already. */
  isSent: boolean
  /** Changes where the chat works. A sent one starts another chat there. */
  onChoose: (workspace: Workspace) => void
  /** Gets git's reason when it refuses, or nothing when it's tried again. */
  onError: (message: string) => void
  triggerClassName: string
}

/**
 * The branch a chat works on. A new chat gets one of its own, unless the
 * person chooses one that exists.
 */
export function ChatBranch({
  folder,
  worktrees,
  workspace,
  isSent,
  onChoose,
  onError,
  triggerClassName,
}: Props) {
  const { data: branches } = useBranches(folder, true).branches
  const used = findUsed(worktrees, workspace)
  const isNew = workspace.kind === "new"
  const isGone = !isNew && (!used || used.isMissing)
  const place = isNew || isGone ? undefined : (used?.folder ?? folder)
  const { data: status } = useWorktreeStatus(place)
  const change = useCheckout(place)
  const { active } = useChatList()
  const isBusy = useMemo(
    () =>
      place !== undefined &&
      chatsIn(
        used?.isCurrent ? folder : place,
        active.projects.flatMap(({ recentChats }) => recentChats)
      ).some(({ activity }) => activity),
    [active, folder, place, used]
  )
  const notice = isGone
    ? "This worktree was removed. Your next message brings it back."
    : isBusy
      ? "An agent is working here. You can switch when it’s done."
      : isNew && isSent
        ? "The worktree is being made."
        : undefined

  const target = change.isPending ? change.variables : undefined
  const current = target
    ? target.kind === "pullRequest"
      ? `#${target.number}`
      : target.name
    : used
      ? checkedOut(used)
      : workspace.kind === "worktree"
        ? workspace.branch
        : undefined
  // Beside an agent at work, a chat shares its branch.
  const startsBranch =
    isNew || (!isSent && !isBusy && !target && !workspace.keepsBranch)
  const base = isNew
    ? (workspace.base ?? branches?.main ?? branches?.current ?? undefined)
    : current
  const name = isNew ? workspace.branch : undefined
  const label = startsBranch ? (name ?? "New branch") : (current ?? "No branch")
  const Icon = startsBranch ? GitBranchPlus : GitBranch

  /** Checks something out for real, and has a new chat work on it. */
  function check(next: Checkout): void {
    onError("")
    if (!isSent && workspace.kind !== "new")
      onChoose({ ...workspace, keepsBranch: true })
    if (next.kind === "branch" && next.name === used?.branch) return
    change.mutate(next, {
      onError: (error) =>
        onError(error instanceof Error ? error.message : String(error)),
    })
  }

  return (
    <MenuPopover
      content={(close) =>
        isNew ? (
          <BaseList
            base={base}
            folder={folder}
            name={name}
            onChange={(choice) => onChoose({ kind: "new", ...choice })}
            onDone={close}
          />
        ) : (
          <CheckoutList
            changed={status?.changed}
            current={used?.branch ?? ""}
            folder={place ?? folder}
            onBranch={(name) => check({ kind: "branch", name })}
            onCreate={(name) => check({ kind: "create", name })}
            onDone={close}
            onHolder={(worktree) => onChoose(toWorkspace(worktree, true))}
            onPullRequest={({ number }) =>
              check({ kind: "pullRequest", number })
            }
            ownBranch={
              isSent
                ? undefined
                : {
                    isSelected: startsBranch,
                    onSelect: () =>
                      onChoose({ ...workspace, keepsBranch: false }),
                  }
            }
          />
        )
      }
      trigger={
        <Button
          aria-label={`Branch: ${label}`}
          className={cn("min-w-0", triggerClassName)}
          disabled={change.isPending || notice !== undefined}
          size="sm"
          title={notice ?? (startsBranch && base ? `From ${base}` : label)}
          variant="ghost"
        />
      }
    >
      {target ? (
        <Spinner className="shrink-0" />
      ) : (
        <Icon aria-hidden="true" className="shrink-0" />
      )}
      <span
        className={label === "New branch" ? "shrink-0" : "truncate font-mono"}
      >
        {label}
      </span>
      {startsBranch && base && (
        <span className="min-w-0 truncate text-muted-foreground">
          from <span className="font-mono">{base}</span>
        </span>
      )}
      <ChevronDown
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
      />
    </MenuPopover>
  )
}
