import { useState } from "react"

import { ChatBranch } from "@/components/worktrees/chat-branch"
import { WorktreePicker } from "@/components/worktrees/worktree-picker"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { findUsed } from "@/lib/worktrees/describe"
import type { Workspace } from "@/models/chat"

/** The panel's own rows, with the arrow at the end. */
const row =
  "h-8 w-full min-w-0 justify-start gap-2 px-2 font-normal [&>svg:last-child]:ml-auto"

interface Props {
  /** The project's folder. */
  folder: string
  workspace: Workspace
  /** Changes where a new chat works. A chat that was sent keeps its own. */
  onChoose?: (workspace: Workspace) => void
}

/**
 * The worktree a chat works in and the branch it's on, a row each, which open a
 * list to change it. In a chat that was sent, another worktree starts a new
 * chat there.
 */
export function ChatWorktree({ folder, workspace, onChoose }: Props) {
  const { data: worktrees } = useWorktrees(folder)
  const startChat = useStartChat()
  const [error, setError] = useState("")
  if (!worktrees) return null

  const used = findUsed(worktrees, workspace)
  const isGone = workspace.kind === "worktree" && (!used || used.isMissing)
  function choose(next: Workspace): void {
    setError("")
    if (onChoose) onChoose(next)
    else void startChat(folder, next)
  }

  return (
    <div className="flex min-w-0 flex-col">
      <WorktreePicker
        folder={folder}
        hint={onChoose ? undefined : "Start a new chat in…"}
        onChange={choose}
        triggerClassName={row}
        value={workspace}
        worktrees={worktrees}
      />
      <ChatBranch
        folder={folder}
        isSent={!onChoose}
        onChoose={choose}
        onError={setError}
        triggerClassName={row}
        workspace={workspace}
        worktrees={worktrees}
      />
      {isGone && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          Removed. Your next message brings it back.
        </p>
      )}
      {error && (
        <p
          className="px-2 py-1 text-xs wrap-anywhere text-destructive"
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  )
}
