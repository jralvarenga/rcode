import { cn } from "@repo/ui/lib/utils"

import { WorkspacePicker } from "@/components/chat/workspace-picker"
import { ChatBranch } from "@/components/worktrees/chat-branch"
import { WorktreePicker } from "@/components/worktrees/worktree-picker"
import { useBranches } from "@/hooks/chat/use-branches"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { usePreferences } from "@/lib/chat/preferences"
import type { Workspace } from "@/models/chat"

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
  const { data: worktrees } = useWorktrees(folder, !hidden)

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
      {folder && worktrees && (
        <ChatBranch
          folder={folder}
          isSent={false}
          onChoose={onWorkspaceChange}
          onError={onError}
          triggerClassName={cn(triggerClassName, "[&_svg]:size-3!")}
          workspace={workspace}
          worktrees={worktrees}
        />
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
