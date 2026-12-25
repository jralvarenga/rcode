import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown, GitBranch } from "lucide-react"

import { BranchPicker } from "@/components/chat/branch-picker"
import { WorkspacePicker } from "@/components/chat/workspace-picker"
import { CheckoutMenu } from "@/components/worktrees/checkout-menu"
import { WorktreePicker } from "@/components/worktrees/worktree-picker"
import { useBranches } from "@/hooks/chat/use-branches"
import { useCheckout } from "@/hooks/worktrees/use-checkout"
import {
  useWorktreeStatus,
  useWorktrees,
} from "@/hooks/worktrees/use-worktrees"
import { usePreferences } from "@/lib/chat/preferences"
import { toWorkspace } from "@/lib/worktrees/workspace"
import type { Workspace } from "@/models/chat"
import type { Checkout } from "@/models/worktree"

/** Tauri rejects with plain text. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

interface Props {
  folder: string | undefined
  onFolderChange: (folder: string | undefined) => void
  /** The checkout of that folder. */
  workspace: Workspace
  onWorkspaceChange: (workspace: Workspace) => void
  triggerClassName: string
  /** Fades out in place, below a composer that has left for the bottom. */
  hidden: boolean
  onError: (message: string) => void
}

/**
 * Chooses where a new chat works: its folder, the worktree of it, and the
 * branch it's on or starts from.
 */
export function ChatContext({
  folder,
  onFolderChange,
  workspace,
  onWorkspaceChange,
  triggerClassName,
  hidden,
  onError,
}: Props) {
  const folders = usePreferences(({ folders }) => folders)
  const { branches } = useBranches(folder, !hidden)
  // Where the chat will work. A new worktree has no place yet.
  const place =
    workspace.kind === "new"
      ? undefined
      : workspace.kind === "worktree"
        ? workspace.path
        : folder
  const { branches: here } = useBranches(place, !hidden)
  const { data: status } = useWorktreeStatus(hidden ? undefined : place)
  const checkout = useCheckout(place)
  const { data: worktrees } = useWorktrees(folder, !hidden)

  const shown = checkout.isPending
    ? checkout.variables.kind === "pullRequest"
      ? `#${checkout.variables.number}`
      : checkout.variables.name
    : here.data?.current

  /** Checks something out for real. Git's reason shows when it refuses. */
  function check(target: Checkout): void {
    onError("")
    checkout.mutate(target, { onError: (error) => onError(describe(error)) })
  }

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-0.5 transition-[opacity,visibility] duration-150 motion-reduce:transition-none",
        hidden && "invisible opacity-0"
      )}
      inert={hidden}
    >
      <WorkspacePicker
        folders={folders}
        onChange={(next) => {
          onError("")
          onFolderChange(next)
        }}
        triggerClassName={triggerClassName}
        value={folder}
      />
      {folder && worktrees && (
        <WorktreePicker
          folder={folder}
          onChange={(next) => {
            onError("")
            onWorkspaceChange(next)
          }}
          triggerClassName={cn(triggerClassName, "[&_svg]:size-3!")}
          value={workspace}
          worktrees={worktrees}
        />
      )}
      {folder && branches.data && workspace.kind === "new" && (
        <BranchPicker
          branches={branches.data.names}
          onChange={(base) => onWorkspaceChange({ ...workspace, base })}
          prefix="From"
          triggerClassName={triggerClassName}
          value={
            workspace.base ??
            branches.data.main ??
            branches.data.current ??
            "No branch"
          }
        />
      )}
      {folder && place && here.data && (
        <CheckoutMenu
          changed={status?.changed}
          current={here.data.current ?? ""}
          folder={place}
          onBranch={(name) => check({ kind: "branch", name })}
          onCreate={(name) => check({ kind: "create", name })}
          onHolder={(worktree) => onWorkspaceChange(toWorkspace(worktree))}
          onPullRequest={({ number }) => check({ kind: "pullRequest", number })}
          trigger={
            <Button
              aria-label={`Branch: ${shown ?? "none"}`}
              className={cn(
                "min-w-0 font-mono [&_svg]:size-3!",
                triggerClassName
              )}
              disabled={checkout.isPending}
              size="sm"
              variant="ghost"
            />
          }
        >
          <GitBranch aria-hidden="true" className="shrink-0" />
          <span className="truncate">{shown ?? "No branch"}</span>
          <ChevronDown
            aria-hidden="true"
            className="shrink-0 text-muted-foreground"
          />
        </CheckoutMenu>
      )}
      {folder && branches.error && !branches.data && (
        <p
          className="min-w-0 truncate px-2 text-sm text-muted-foreground"
          role="alert"
          title={describe(branches.error)}
        >
          {describe(branches.error)}
        </p>
      )}
    </div>
  )
}
