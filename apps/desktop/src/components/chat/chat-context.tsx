import { cn } from "@repo/ui/lib/utils"

import { WorkspacePicker } from "@/components/chat/workspace-picker"
import { ChatBranch } from "@/components/worktrees/chat-branch"
import { WorktreePicker } from "@/components/worktrees/worktree-picker"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { usePreferences } from "@/lib/chat/preferences"
import type { Workspace } from "@/models/chat"

interface Props {
  folder: string | undefined
  onFolderChange: (folder: string | undefined) => void
  /** The checkout of that folder. */
  workspace: Workspace
  onWorkspaceChange: (workspace: Workspace) => void
  triggerClassName: string
  /** Fades out in place, below a composer that has left for the bottom. */
  hidden: boolean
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
}: Props) {
  const folders = usePreferences(({ folders }) => folders)
  const { data: worktrees } = useWorktrees(folder, !hidden)

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-0.5 transition-[opacity,visibility] duration-150 motion-reduce:transition-none max-sm:mr-auto",
        hidden && "invisible opacity-0 max-sm:hidden"
      )}
      inert={hidden}
    >
      <WorkspacePicker
        folders={folders}
        onChange={onFolderChange}
        triggerClassName={triggerClassName}
        value={folder}
      />
      {folder && worktrees && (
        <WorktreePicker
          folder={folder}
          onChange={onWorkspaceChange}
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
          triggerClassName={cn(triggerClassName, "[&_svg]:size-3!")}
          workspace={workspace}
          worktrees={worktrees}
        />
      )}
    </div>
  )
}
