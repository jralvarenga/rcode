import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useQueries } from "@tanstack/react-query"
import { Plus } from "lucide-react"
import { useState } from "react"

import { LoadFailed } from "@/components/load-failed"
import { NewWorktreeDialog } from "@/components/worktrees/new-worktree-dialog"
import { RepositoryWorktrees } from "@/components/worktrees/repository-worktrees"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { worktreesOptions } from "@/hooks/worktrees/use-worktrees"
import { folderName } from "@/lib/chat/workspaces"
import type { ListedProject } from "@/models/project"

interface Props {
  project: ListedProject
}

/**
 * The worktrees of the project's repositories, each with the branches it goes
 * between. Folders git doesn't track are left out, and without any it's hidden.
 */
export function WorktreesSection({ project }: Props) {
  const { folders, recentChats, settledChats, snoozedChats } = project
  const [selected, setSelected] = useState<string>()
  const [creatingIn, setCreatingIn] = useState<string>()
  const answers = useQueries({
    queries: folders.map((folder) => worktreesOptions(folder)),
  })
  const { active } = useChatList()
  const chats = [...recentChats, ...snoozedChats, ...settledChats]
    .filter(({ isUnsent }) => !isUnsent)
    .concat(active.tasks)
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
          <div className="flex flex-col" key={folder}>
            {tracked.length > 1 && (
              <div className="flex h-10 items-center justify-between gap-3 border-b px-4">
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
              <RepositoryWorktrees
                chats={chats}
                folder={folder}
                onSelect={setSelected}
                selected={selected}
                worktrees={answer.data}
              />
            ) : answer.error ? (
              <LoadFailed
                className="p-4"
                refetch={answer.refetch}
                title="Couldn’t read the worktrees"
              >
                The worktrees aren’t available right now.
              </LoadFailed>
            ) : (
              <Skeleton className="m-4 h-20 rounded-lg" />
            )}
          </div>
        ))}
      </div>
      {creatingIn && (
        <NewWorktreeDialog
          folder={creatingIn}
          onCreated={setSelected}
          onOpenChange={(open) => {
            if (!open) setCreatingIn(undefined)
          }}
          open
        />
      )}
    </section>
  )
}
