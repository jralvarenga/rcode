import { Button } from "@repo/ui/components/button"
import { SquarePen } from "lucide-react"
import { useState } from "react"

import { RemoveWorktreeDialog } from "@/components/worktrees/remove-worktree-dialog"
import { WorktreeBranches } from "@/components/worktrees/worktree-branches"
import { WorktreeChats } from "@/components/worktrees/worktree-chats"
import { WorktreeMenu } from "@/components/worktrees/worktree-menu"
import { toWorkspace } from "@/components/worktrees/worktree-picker"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useWorktreeStatus } from "@/hooks/worktrees/use-worktrees"
import { relativePath } from "@/lib/chat/workspaces"
import { describeStatus, worktreeName } from "@/lib/worktrees/describe"
import type { ListedChat } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktree: Worktree
  /** The chats that work in it, settled ones too. */
  chats: readonly ListedChat[]
  /** Shows another worktree, the one that has a branch. */
  onHolder: (worktree: Worktree) => void
}

/** One worktree: the branches it goes between, and the chats that work there. */
export function WorktreeDetail({ folder, worktree, chats, onHolder }: Props) {
  const { path, branch, isCurrent, isMissing } = worktree
  const startChat = useStartChat()
  const [isRemoving, setRemoving] = useState(false)
  const [error, setError] = useState("")
  const status = useWorktreeStatus(isMissing ? undefined : worktree.folder)
  const counts = status.data ? describeStatus(status.data) : []
  const name = isCurrent ? "Main checkout" : worktreeName(worktree)
  return (
    <div className="flex min-w-0 flex-col gap-4 p-3">
      <header className="flex min-w-0 items-start gap-2 pl-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="truncate text-base font-medium" title={name}>
            {name}
          </h3>
          <p className="truncate text-xs text-muted-foreground" title={path}>
            {[...counts, relativePath(path, undefined)].join(" · ")}
          </p>
        </div>
        {!isMissing && (
          <Button
            onClick={() => void startChat(folder, toWorkspace(worktree))}
            size="sm"
            variant="outline"
          >
            <SquarePen />
            New chat
          </Button>
        )}
        <WorktreeMenu
          onError={setError}
          onRemove={() => setRemoving(true)}
          worktree={worktree}
        />
      </header>
      {isMissing ? (
        <p className="px-2 text-sm text-muted-foreground">
          Its folder is gone. A message in one of its chats brings it back, or
          remove it from the menu.
        </p>
      ) : (
        <section className="flex min-w-0 flex-col gap-1">
          <h4 className="px-2 text-xs text-muted-foreground">Branches</h4>
          <WorktreeBranches
            folder={worktree.folder}
            isBusy={chats.some(({ activity }) => activity)}
            onHolder={onHolder}
          />
        </section>
      )}
      <section className="flex min-w-0 flex-col gap-1">
        <h4 className="px-2 text-xs text-muted-foreground">Chats</h4>
        <WorktreeChats branch={branch} chats={chats} />
      </section>
      {error && (
        <p className="px-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <RemoveWorktreeDialog
        chats={chats}
        folder={folder}
        onOpenChange={setRemoving}
        open={isRemoving}
        worktree={worktree}
      />
    </div>
  )
}
