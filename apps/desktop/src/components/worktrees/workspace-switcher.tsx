import { Button } from "@repo/ui/components/button"
import { Check } from "lucide-react"
import { useMemo } from "react"

import { RailItem } from "@/components/worktrees/rail-item"
import { RailNode } from "@/components/worktrees/rail-node"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { folderName } from "@/lib/chat/workspaces"
import { chatsIn, worktreeName } from "@/lib/worktrees/describe"
import type { Workspace } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  /** The checkout the chat works in, or will. */
  workspace: Workspace
  /** Changes where a new chat works. A chat that was sent keeps its own. */
  onChoose?: (workspace: Workspace) => void
}

/**
 * The project's checkouts as a small branch rail, with the chat's own marked.
 * In a new chat a click chooses one, and in one that was sent it starts
 * another chat there.
 */
export function WorkspaceSwitcher({ folder, workspace, onChoose }: Props) {
  const { data: worktrees } = useWorktrees(folder)
  const startChat = useStartChat()
  const { active } = useChatList()
  const chats = useMemo(
    () =>
      active.projects.flatMap(({ recentChats }) =>
        recentChats.filter(({ isUnsent }) => !isUnsent)
      ),
    [active]
  )
  if (!worktrees) return null

  const { kind } = workspace
  // One that is being made, or whose folder was removed, isn't listed by git.
  const isUnlisted =
    kind === "worktree" &&
    !worktrees.some((worktree) => worktree.folder === workspace.path)
  const hasExtra = isUnlisted || kind === "new" || Boolean(onChoose)

  function choose(worktree: Worktree): void {
    const next: Workspace = worktree.isCurrent
      ? { kind: "checkout" }
      : {
          kind: "worktree",
          path: worktree.folder,
          branch: worktree.branch ?? undefined,
        }
    if (onChoose) onChoose(next)
    else void startChat(folder, next)
  }

  return (
    <ul aria-label="Checkouts" className="flex flex-col px-2">
      {worktrees.map((worktree, index) => {
        const isSelected = worktree.isCurrent
          ? kind === "checkout"
          : kind === "worktree" && workspace.path === worktree.folder
        const name = worktreeName(worktree)
        const hint = worktree.isCurrent
          ? "Current checkout"
          : worktree.isMissing
            ? "Missing"
            : undefined
        return (
          <RailItem
            isLast={index === worktrees.length - 1 && !hasExtra}
            isTrunk={worktree.isMain}
            key={worktree.path}
            node={
              <RailNode
                chats={chatsIn(
                  worktree.isCurrent ? folder : worktree.folder,
                  chats
                )}
                isSelected={isSelected}
                kind={
                  worktree.isMain
                    ? "trunk"
                    : worktree.isMissing
                      ? "missing"
                      : "worktree"
                }
              />
            }
            size="compact"
          >
            <Button
              aria-pressed={isSelected}
              className="h-8 w-full min-w-0 justify-start gap-2 px-1.5 font-normal"
              disabled={worktree.isMissing}
              onClick={() => {
                if (!isSelected) choose(worktree)
              }}
              size="sm"
              title={
                onChoose || isSelected
                  ? worktree.path
                  : `New chat in ${worktree.path}`
              }
              variant="ghost"
            >
              <span className="min-w-0 truncate font-mono">{name}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                {hint}
              </span>
              {isSelected && (
                <Check aria-hidden="true" className="size-3.5 shrink-0" />
              )}
            </Button>
          </RailItem>
        )
      })}
      {isUnlisted && (
        <RailItem
          isLast
          node={<RailNode isSelected kind="missing" />}
          size="compact"
        >
          <p
            className="flex h-8 items-center gap-2 px-1.5 text-sm"
            title={workspace.path}
          >
            <span className="min-w-0 truncate font-mono">
              {workspace.branch ?? folderName(workspace.path)}
            </span>
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">
              Removed
            </span>
          </p>
        </RailItem>
      )}
      {!isUnlisted && hasExtra && (
        <RailItem
          isLast
          node={<RailNode isSelected={kind === "new"} kind="new" />}
          size="compact"
        >
          <Button
            aria-pressed={kind === "new"}
            className="h-8 w-full min-w-0 justify-start gap-2 px-1.5 font-normal"
            disabled={!onChoose}
            onClick={() => onChoose?.({ kind: "new" })}
            size="sm"
            title="Made when you send the first message"
            variant="ghost"
          >
            {onChoose ? "New worktree" : "Creating worktree…"}
            {onChoose && kind === "new" && (
              <Check aria-hidden="true" className="ml-auto size-3.5" />
            )}
          </Button>
        </RailItem>
      )}
    </ul>
  )
}
