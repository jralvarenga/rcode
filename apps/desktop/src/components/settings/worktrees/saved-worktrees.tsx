import { Skeleton } from "@repo/ui/components/skeleton"
import { useQueries } from "@tanstack/react-query"

import { LoadFailed } from "@/components/load-failed"
import { SavedWorktree } from "@/components/settings/worktrees/saved-worktree"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { worktreesOptions } from "@/hooks/worktrees/use-worktrees"
import { chatsIn, listRemovable } from "@/lib/worktrees/describe"

/** Every project's worktrees, to remove the ones that are done. */
export function SavedWorktrees() {
  const { active } = useChatList()
  const places = active.projects.flatMap((project) =>
    project.folders.map((folder) => ({ project, folder }))
  )
  const answers = useQueries({
    queries: places.map(({ folder }) => worktreesOptions(folder)),
  })
  const chats = active.projects
    .flatMap(({ recentChats, settledChats, snoozedChats }) => [
      ...recentChats,
      ...snoozedChats,
      ...settledChats,
    ])
    .filter(({ isUnsent }) => !isUnsent)
    .concat(active.tasks)
  const groups = listRemovable(
    places.map((place, index) => ({
      ...place,
      worktrees: answers[index]?.data ?? [],
    }))
  )
  const isReading = answers.some(({ isLoading }) => isLoading)
  const failed = places.flatMap(({ project, folder }, index) => {
    const answer = answers[index]
    return answer?.isError && !answer.data
      ? [{ project, folder, refetch: answer.refetch }]
      : []
  })

  return (
    <section className="flex flex-col gap-4">
      <h3 className="text-base font-medium">Your worktrees</h3>
      {groups.map(({ project, folder, worktrees }) => (
        <div className="flex flex-col gap-1" key={folder}>
          <h4 className="flex items-baseline gap-2 text-sm text-muted-foreground">
            <span className="truncate">{project.name}</span>
            <span className="font-mono text-xs tabular-nums">
              {worktrees.length}
            </span>
          </h4>
          <ul className="divide-y">
            {worktrees.map((worktree) => (
              <SavedWorktree
                chats={chatsIn(worktree.folder, chats)}
                folder={folder}
                key={worktree.path}
                worktree={worktree}
              />
            ))}
          </ul>
        </div>
      ))}
      {failed.map(({ project, folder, refetch }) => (
        <LoadFailed
          key={folder}
          refetch={refetch}
          title="Couldn’t read the worktrees"
        >
          The worktrees of {project.name} aren’t available right now.
        </LoadFailed>
      ))}
      {isReading ? (
        <Skeleton className="h-16 rounded-xl" />
      ) : (
        !groups.length &&
        !failed.length && (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No worktrees yet. A new chat makes one.
          </p>
        )
      )}
    </section>
  )
}
