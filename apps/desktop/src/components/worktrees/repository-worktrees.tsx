import { WorktreeDetail } from "@/components/worktrees/worktree-detail"
import { WorktreeItem } from "@/components/worktrees/worktree-item"
import { chatsIn, sortWorktrees } from "@/lib/worktrees/describe"
import type { ListedChat } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktrees: readonly Worktree[]
  /** The project's chats, settled ones too. */
  chats: readonly ListedChat[]
  /** The path of the one that is open. The first one without it. */
  selected: string | undefined
  onSelect: (path: string) => void
}

/** A repository's worktrees beside the one that is open. */
export function RepositoryWorktrees({
  folder,
  worktrees,
  chats,
  selected,
  onSelect,
}: Props) {
  const sorted = sortWorktrees(worktrees)
  const shown = sorted.find(({ path }) => path === selected) ?? sorted[0]
  const chatsOf = (worktree: Worktree) =>
    chatsIn(worktree.isCurrent ? folder : worktree.folder, chats)
  if (!shown) return null
  return (
    <div className="@container">
      <div className="grid @2xl:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="min-w-0 border-b @2xl:relative @2xl:border-r @2xl:border-b-0">
          <ul
            aria-label="Worktrees"
            className="flex max-h-52 scroll-fade flex-col gap-0.5 overflow-y-auto p-1.5 @2xl:absolute @2xl:inset-0 @2xl:max-h-none"
          >
            {sorted.map((worktree) => (
              <WorktreeItem
                chats={chatsOf(worktree)}
                folder={folder}
                isSelected={worktree === shown}
                key={worktree.path}
                onSelect={() => onSelect(worktree.path)}
                worktree={worktree}
              />
            ))}
          </ul>
        </div>
        <div className="min-w-0 @2xl:min-h-80">
          <WorktreeDetail
            chats={chatsOf(shown)}
            folder={folder}
            key={shown.path}
            onHolder={({ path }) => onSelect(path)}
            worktree={shown}
          />
        </div>
      </div>
    </div>
  )
}
