import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown, Folder, FolderGit2 } from "lucide-react"

import { MenuPopover } from "@/components/worktrees/menu-popover"
import { WorktreeList } from "@/components/worktrees/worktree-list"
import { workspaceName } from "@/lib/worktrees/describe"
import type { Workspace } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktrees: readonly Worktree[]
  value: Workspace
  onChange: (workspace: Workspace) => void
  triggerClassName: string
  /** What choosing one does, when it isn't changing this chat's place. */
  hint?: string
}

/** Chooses the worktree a chat works in, by name. */
export function WorktreePicker({ triggerClassName, ...list }: Props) {
  const name = workspaceName(list.value)
  const Icon = list.value.kind === "checkout" ? Folder : FolderGit2
  return (
    <MenuPopover
      content={(close) => <WorktreeList {...list} onDone={close} />}
      trigger={
        <Button
          aria-label={`Worktree: ${name}`}
          className={cn("min-w-0", triggerClassName)}
          size="sm"
          variant="ghost"
        />
      }
    >
      <Icon aria-hidden="true" className="shrink-0" />
      <span className="truncate">{name}</span>
      <ChevronDown
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
      />
    </MenuPopover>
  )
}
