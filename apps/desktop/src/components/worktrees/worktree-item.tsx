import { cn } from "@repo/ui/lib/utils"
import { Folder, FolderGit2, FolderX } from "lucide-react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { checkedOut, worktreeName } from "@/lib/worktrees/describe"
import type { ListedChat } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  worktree: Worktree
  /** The chats that work in it. */
  chats: readonly ListedChat[]
  isSelected: boolean
  onSelect: () => void
}

/** A worktree in the project's list, by name, with what it's on now. */
export function WorktreeItem({ worktree, chats, isSelected, onSelect }: Props) {
  const { isCurrent, isMissing } = worktree
  const working = chats.find(({ activity }) => activity)
  const Icon = isMissing ? FolderX : isCurrent ? Folder : FolderGit2
  const on = checkedOut(worktree)
  return (
    <li>
      <button
        aria-current={isSelected}
        className={cn(
          "flex w-full min-w-0 items-start gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50",
          isSelected && "bg-muted hover:bg-muted"
        )}
        onClick={onSelect}
        type="button"
      >
        <span className="flex h-5 w-4 shrink-0 items-center justify-center">
          {working ? (
            <ChatActivity chat={working} />
          ) : (
            <Icon
              aria-hidden="true"
              className={cn(
                "size-4 text-muted-foreground",
                isMissing && "text-warning"
              )}
            />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm">
            {isCurrent ? "Main checkout" : worktreeName(worktree)}
          </span>
          <span
            className={cn(
              "truncate text-xs text-muted-foreground",
              isMissing ? "text-warning" : "font-mono"
            )}
            title={on}
          >
            {isMissing ? "Folder missing" : on}
          </span>
        </span>
      </button>
    </li>
  )
}
