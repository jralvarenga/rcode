import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { Trash2 } from "lucide-react"
import { useState } from "react"

import { RemoveWorktreeDialog } from "@/components/worktrees/remove-worktree-dialog"
import { isRemovable, worktreeName } from "@/lib/worktrees/describe"
import type { ListedChat } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktree: Worktree
  /** The chats that work in it, settled ones too. */
  chats: readonly ListedChat[]
  className?: string
}

/** Removes a worktree, after asking. The project's own checkout has none. */
export function RemoveWorktreeButton({
  folder,
  worktree,
  chats,
  className,
}: Props) {
  const [isRemoving, setRemoving] = useState(false)
  if (!isRemovable(worktree)) return null
  const { isLocked } = worktree
  return (
    <>
      <Button
        aria-label={`Remove ${worktreeName(worktree)}`}
        className={cn(
          "text-muted-foreground hover:text-destructive disabled:pointer-events-auto",
          className
        )}
        disabled={isLocked}
        onClick={() => setRemoving(true)}
        size="icon-sm"
        title={isLocked ? "Locked by git" : "Remove worktree"}
        variant="ghost"
      >
        <Trash2 />
      </Button>
      <RemoveWorktreeDialog
        chats={chats}
        folder={folder}
        onOpenChange={setRemoving}
        open={isRemoving}
        worktree={worktree}
      />
    </>
  )
}
