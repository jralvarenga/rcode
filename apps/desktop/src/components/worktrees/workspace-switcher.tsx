import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { Link } from "@tanstack/react-router"
import { Check, ChevronRight, FolderGit2 } from "lucide-react"
import { useMemo } from "react"

import { RailItem } from "@/components/worktrees/rail-item"
import { RailNode } from "@/components/worktrees/rail-node"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useCollapsed } from "@/hooks/use-collapsed"
import { useWorktrees } from "@/hooks/worktrees/use-worktrees"
import { folderName } from "@/lib/chat/workspaces"
import { chatsIn, shortList, worktreeName } from "@/lib/worktrees/describe"
import type { Workspace } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

/** How many worktrees show beside the main checkout. */
const LIMIT = 3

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
 * another chat there. The rest of a long list is on the project's page.
 */
export function WorkspaceSwitcher({ folder, workspace, onChoose }: Props) {
  const { data: worktrees } = useWorktrees(folder)
  const startChat = useStartChat()
  const { active, archived } = useChatList()
  const collapsed = useCollapsed("panel:worktrees")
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
  const isMaking = kind === "new" && !onChoose
  // Only a listed project has a page with all of them.
  const project = [...active.projects, ...archived.projects].find(
    ({ folders }) => folders.includes(folder)
  )
  const used = worktrees.find((worktree) =>
    kind === "worktree"
      ? worktree.folder === workspace.path
      : kind === "checkout" && worktree.isCurrent
  )
  const shown = shortList(
    worktrees,
    used?.folder,
    project ? LIMIT : worktrees.length
  )
  const hidden = worktrees.length - shown.length
  const count = worktrees.filter(({ isMain }) => !isMain).length
  const usedName = used
    ? worktreeName(used)
    : kind === "new"
      ? "New worktree"
      : kind === "worktree"
        ? (workspace.branch ?? folderName(workspace.path))
        : undefined

  function choose(next: Workspace): void {
    if (onChoose) onChoose(next)
    else void startChat(folder, next)
  }

  function open(worktree: Worktree): void {
    choose(
      worktree.isCurrent
        ? { kind: "checkout" }
        : {
            kind: "worktree",
            path: worktree.folder,
            branch: worktree.branch ?? undefined,
          }
    )
  }

  return (
    <Collapsible {...collapsed}>
      <CollapsibleTrigger
        render={
          <Button
            className="group/worktrees h-8 w-full min-w-0 justify-start gap-2 px-2 font-normal not-hover:aria-expanded:bg-transparent"
            size="sm"
            variant="ghost"
          />
        }
      >
        <FolderGit2 className="text-muted-foreground" />
        Worktrees
        {count > 0 && (
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            {count}
          </span>
        )}
        {/* Closed, it still says where the chat works. */}
        <span className="ml-auto min-w-0 truncate font-mono text-xs text-muted-foreground group-data-open/worktrees:invisible">
          {usedName}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="text-muted-foreground transition-[rotate] duration-250 ease-panel group-data-open/worktrees:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <ul aria-label="Checkouts" className="flex flex-col px-2">
          {shown.map((worktree) => {
            const isSelected = worktree === used
            const name = worktreeName(worktree)
            const hint = worktree.isCurrent
              ? "Current checkout"
              : worktree.isMissing
                ? "Missing"
                : undefined
            return (
              <RailItem
                isLast={false}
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
                    if (!isSelected) open(worktree)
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
              isLast={false}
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
          <RailItem
            isLast
            node={<RailNode isSelected={kind === "new"} kind="new" />}
            size="compact"
          >
            <Button
              aria-pressed={kind === "new"}
              className="h-8 w-full min-w-0 justify-start gap-2 px-1.5 font-normal"
              disabled={isMaking}
              onClick={() => choose({ kind: "new" })}
              size="sm"
              title={
                onChoose
                  ? "Made when you send the first message"
                  : "New chat in a new worktree"
              }
              variant="ghost"
            >
              {isMaking ? "Creating worktree…" : "New worktree"}
              {onChoose && kind === "new" && (
                <Check aria-hidden="true" className="ml-auto size-3.5" />
              )}
            </Button>
          </RailItem>
        </ul>
        {project && hidden > 0 && (
          <Button
            className="h-8 w-full justify-start pl-14.5 font-normal text-muted-foreground"
            render={
              <Link
                params={{ projectId: project.id }}
                to="/projects/$projectId"
              />
            }
            size="sm"
            variant="ghost"
          >
            Show {hidden} more
          </Button>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
