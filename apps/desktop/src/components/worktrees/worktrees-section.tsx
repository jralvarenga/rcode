import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useQueries } from "@tanstack/react-query"
import { Plus } from "lucide-react"
import { useState } from "react"

import { NewWorktreeDialog } from "@/components/worktrees/new-worktree-dialog"
import { WorktreeRow } from "@/components/worktrees/worktree-row"
import { worktreesOptions } from "@/hooks/worktrees/use-worktrees"
import { folderName } from "@/lib/chat/workspaces"
import { chatsIn } from "@/lib/worktrees/describe"
import type { ListedProject } from "@/models/project"

interface Props {
  project: ListedProject
}

/**
 * Every checkout of the project's repositories, drawn as the branches they
 * are. Folders git doesn't track are left out, and without any it's hidden.
 */
export function WorktreesSection({ project }: Props) {
  const { folders, recentChats, settledChats } = project
  const [creatingIn, setCreatingIn] = useState<string>()
  const [error, setError] = useState("")
  const answers = useQueries({
    queries: folders.map((folder) => worktreesOptions(folder)),
  })
  const chats = [...recentChats, ...settledChats].filter(
    ({ isUnsent }) => !isUnsent
  )
  const tracked = folders.flatMap((folder, index) => {
    const answer = answers[index]
    // Outside of the desktop app nothing is ever read.
    const isUnread = answer?.isPending && answer.fetchStatus === "idle"
    return !answer || answer.data === null || isUnread
      ? []
      : [{ folder, answer }]
  })
  if (!tracked.length) return null

  return (
    <section className="flex flex-col gap-2">
      <div className="flex h-7 items-center justify-between gap-3">
        <h2 className="text-sm text-muted-foreground">Worktrees</h2>
        {tracked.length === 1 && (
          <Button
            onClick={() => setCreatingIn(tracked[0]?.folder)}
            size="sm"
            variant="ghost"
          >
            <Plus />
            New worktree
          </Button>
        )}
      </div>
      <div className="flex flex-col divide-y overflow-hidden rounded-xl border">
        {tracked.map(({ folder, answer }) => (
          <div className="flex flex-col px-4 py-2" key={folder}>
            {tracked.length > 1 && (
              <div className="flex h-8 items-center justify-between gap-3">
                <h3 className="truncate text-sm font-medium">
                  {folderName(folder)}
                </h3>
                <Button
                  aria-label={`New worktree of ${folderName(folder)}`}
                  onClick={() => setCreatingIn(folder)}
                  size="icon-xs"
                  title="New worktree"
                  variant="ghost"
                >
                  <Plus />
                </Button>
              </div>
            )}
            {answer.data ? (
              <ul className="flex flex-col">
                {answer.data.map((worktree, index, all) => (
                  <WorktreeRow
                    chats={chatsIn(
                      worktree.isCurrent ? folder : worktree.folder,
                      chats
                    )}
                    folder={folder}
                    isLast={index === all.length - 1}
                    key={worktree.path}
                    onError={setError}
                    worktree={worktree}
                  />
                ))}
              </ul>
            ) : answer.error ? (
              <p className="py-2 text-sm text-destructive" role="alert">
                {answer.error.message}
              </p>
            ) : (
              <Skeleton className="my-2 h-10 rounded-lg" />
            )}
            {answer.data?.length === 1 && (
              <p className="pb-2 pl-7 text-sm text-muted-foreground">
                No worktrees yet. Make one to work on something else without
                touching this checkout.
              </p>
            )}
          </div>
        ))}
      </div>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {creatingIn && (
        <NewWorktreeDialog
          folder={creatingIn}
          onOpenChange={(open) => {
            if (!open) setCreatingIn(undefined)
          }}
          open
        />
      )}
    </section>
  )
}
