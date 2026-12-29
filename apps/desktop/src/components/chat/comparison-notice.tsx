import { GitBranch, TriangleAlert } from "lucide-react"

import { useWorktrees } from "@/hooks/worktrees/use-worktrees"

interface Props {
  folder: string | undefined
}

/**
 * Says where each model will work before a prompt goes to several: in a
 * worktree of its own, or in the same files when the folder has no git.
 */
export function ComparisonNotice({ folder }: Props) {
  const worktrees = useWorktrees(folder)
  // `null` is a folder without git. While it's read, a worktree is tried.
  const isShared = Boolean(folder) && worktrees.data === null
  const Icon = isShared ? TriangleAlert : GitBranch

  return (
    // The cat sits at the right of the composer, over the end of this line.
    <p className="flex items-center gap-1.5 pr-24 pb-1.5 pl-1 text-xs text-muted-foreground">
      <Icon
        aria-hidden="true"
        className={
          isShared ? "size-3 shrink-0 text-warning" : "size-3 shrink-0"
        }
      />
      {!folder
        ? "Each model works in a folder of its own."
        : isShared
          ? "This folder has no git, so the models will change the same files."
          : "Each model works in a new worktree and branch of its own."}
    </p>
  )
}
