import { RemoveWorktreeButton } from "@/components/worktrees/remove-worktree-button"
import { formatRelativeTime } from "@/lib/utils"
import { checkedOut, worktreeName } from "@/lib/worktrees/describe"
import type { ListedChat } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktree: Worktree
  /** The chats that work in it, settled ones too. */
  chats: readonly ListedChat[]
}

/** A worktree in Settings: what it's on, when it last changed, and Remove. */
export function SavedWorktree({ folder, worktree, chats }: Props) {
  const { path, isMissing, committedAt } = worktree
  const name = worktreeName(worktree)
  const on = checkedOut(worktree)
  return (
    <li className="flex min-h-14 items-center gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={path}>
          {name}
        </p>
        {isMissing ? (
          <p className="text-xs text-warning">Folder missing</p>
        ) : (
          <p
            className="truncate font-mono text-xs text-muted-foreground"
            title={on}
          >
            {on}
          </p>
        )}
      </div>
      {chats.length > 0 && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {chats.length} {chats.length === 1 ? "chat" : "chats"}
        </span>
      )}
      {committedAt !== null && (
        <time
          className="w-10 shrink-0 text-right font-mono text-xs text-muted-foreground"
          dateTime={new Date(committedAt).toISOString()}
          title="Last commit"
        >
          {formatRelativeTime(new Date(committedAt))}
        </time>
      )}
      <RemoveWorktreeButton chats={chats} folder={folder} worktree={worktree} />
    </li>
  )
}
