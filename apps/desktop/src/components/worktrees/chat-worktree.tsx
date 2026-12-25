import { useMemo } from "react"

import { WorktreeBranches } from "@/components/worktrees/worktree-branches"
import {
  toWorkspace,
  WorktreePicker,
} from "@/components/worktrees/worktree-picker"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { chatsIn } from "@/lib/worktrees/describe"
import type { Workspace } from "@/models/chat"

/** How many of the worktree's branches the panel has room for. */
const LIMIT = 4

interface Props {
  /** The project's folder. */
  folder: string
  /** Where the agent works. Missing until its worktree is made. */
  checkout: string | undefined
  workspace: Workspace
  /** Changes where a new chat works. A chat that was sent keeps its own. */
  onChoose?: (workspace: Workspace) => void
}

/**
 * The worktree a chat works in, and the branches it goes between there. In a
 * chat that was sent, choosing another worktree starts a new chat in it.
 */
export function ChatWorktree({ folder, checkout, workspace, onChoose }: Props) {
  const { data: worktrees } = useWorktrees(folder)
  const startChat = useStartChat()
  const { active } = useChatList()
  const isBusy = useMemo(
    () =>
      checkout !== undefined &&
      chatsIn(
        checkout,
        active.projects.flatMap(({ recentChats }) => recentChats)
      ).some(({ activity }) => activity),
    [active, checkout]
  )
  if (!worktrees) return null
  const choose = (next: Workspace) =>
    onChoose ? onChoose(next) : void startChat(folder, next)
  const isGone =
    workspace.kind === "worktree" &&
    !worktrees.some((tree) => tree.folder === checkout && !tree.isMissing)

  return (
    <div className="flex min-w-0 flex-col">
      <WorktreePicker
        folder={folder}
        hint={onChoose ? undefined : "Start a new chat in…"}
        onChange={choose}
        triggerClassName="h-8 w-full justify-start gap-2 px-2 font-normal [&>svg:last-child]:ml-auto"
        value={workspace}
        worktrees={worktrees}
      />
      {isGone ? (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          Removed. Your next message brings it back.
        </p>
      ) : checkout ? (
        <WorktreeBranches
          folder={checkout}
          isBusy={isBusy}
          key={checkout}
          limit={LIMIT}
          onHolder={(worktree) => choose(toWorkspace(worktree))}
        />
      ) : (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {onChoose
            ? "Made when you send the first message."
            : "Creating worktree…"}
        </p>
      )}
    </div>
  )
}
