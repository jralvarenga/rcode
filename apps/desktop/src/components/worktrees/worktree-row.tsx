import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import { Copy, Ellipsis, Lock, SquarePen, Trash2 } from "lucide-react"
import { useState } from "react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { RailItem } from "@/components/worktrees/rail-item"
import { RailNode } from "@/components/worktrees/rail-node"
import { RemoveWorktreeDialog } from "@/components/worktrees/remove-worktree-dialog"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useWorktreeStatus } from "@/hooks/worktrees/use-worktrees"
import { isSettled } from "@/lib/chat/list"
import { relativePath } from "@/lib/chat/workspaces"
import { formatRelativeTime } from "@/lib/utils"
import { openWorkspace, workspaceApps } from "@/lib/workspace-apps"
import { describeStatus, worktreeName } from "@/lib/worktrees/describe"
import type { ListedChat } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

/** How many of its chats a row names. */
const MAX_CHATS = 3

interface Props {
  /** The project's folder. */
  folder: string
  worktree: Worktree
  /** The chats that work in it, settled ones too. */
  chats: readonly ListedChat[]
  isLast: boolean
  onError: (message: string) => void
}

/** A checkout of the project: its branch, what is in it, and who works there. */
export function WorktreeRow({
  folder,
  worktree,
  chats,
  isLast,
  onError,
}: Props) {
  const { path, branch, isMain, isCurrent, isLocked, isMissing } = worktree
  const startChat = useStartChat()
  const { linkClick } = useTabActions()
  const [isRemoving, setRemoving] = useState(false)
  // The menu hangs from a button that only shows on hover, so it has to stay
  // while the pointer is in the menu.
  const [isMenuOpen, setMenuOpen] = useState(false)
  const status = useWorktreeStatus(isMissing ? undefined : worktree.folder)
  const name = worktreeName(worktree)
  const counts = status.data ? describeStatus(status.data) : []
  const open = chats.filter((chat) => !isSettled(chat))
  const shown = open.slice(0, MAX_CHATS)
  const settled = chats.length - open.length
  const others = [
    ...(open.length > shown.length
      ? [`${open.length - shown.length} more`]
      : []),
    ...(settled ? [`${settled} settled`] : []),
  ].join(", ")

  return (
    <RailItem
      className="group/worktree"
      isLast={isLast}
      isTrunk={isMain}
      node={
        <RailNode
          chats={chats}
          kind={isMain ? "trunk" : isMissing ? "missing" : "worktree"}
        />
      }
      size="roomy"
    >
      <div className="flex min-w-0 items-start gap-3 rounded-lg py-2.5 pr-1 pl-1">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="flex min-w-0 items-center gap-2 text-sm">
            <span className="truncate font-mono" title={name}>
              {name}
            </span>
            {isMain && (
              <span className="shrink-0 text-xs text-muted-foreground">
                Main checkout
              </span>
            )}
            {isMissing && (
              <span className="shrink-0 text-xs text-warning">
                Folder missing
              </span>
            )}
            {isLocked && (
              <Lock
                aria-label="Locked"
                className="size-3 shrink-0 text-muted-foreground"
              />
            )}
          </p>
          <p className="truncate text-xs text-muted-foreground" title={path}>
            {isMain
              ? (worktree.subject ?? relativePath(path, undefined))
              : relativePath(path, undefined)}
          </p>
          {shown.length > 0 && (
            <ul className="-ml-1.5 flex min-w-0 flex-col pt-1">
              {shown.map((chat) => (
                <li key={chat.id}>
                  <Link
                    className="flex h-7 min-w-0 items-center gap-2 rounded-md px-1.5 text-sm text-muted-foreground outline-none hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                    onClick={linkClick(chat.id)}
                    params={{ chatId: chat.id }}
                    to="/chats/$chatId"
                  >
                    <ChatActivity chat={chat} />
                    <span className="truncate">{chat.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {others && (
            <p className="text-xs text-muted-foreground">
              {shown.length > 0 ? `and ${others}` : others}
            </p>
          )}
        </div>
        <div className="flex h-6 shrink-0 items-center gap-3">
          <p
            className={cn(
              "flex items-center gap-3 text-xs text-muted-foreground tabular-nums group-focus-within/worktree:hidden group-hover/worktree:hidden",
              isMenuOpen && "hidden"
            )}
          >
            {counts.map((count) => (
              <span key={count}>{count}</span>
            ))}
            {worktree.committedAt !== null && (
              <time
                className="font-mono"
                dateTime={new Date(worktree.committedAt).toISOString()}
                title="Last commit"
              >
                {formatRelativeTime(new Date(worktree.committedAt))}
              </time>
            )}
          </p>
          <div
            className={cn(
              "hidden items-center gap-0.5 group-focus-within/worktree:flex group-hover/worktree:flex",
              isMenuOpen && "flex"
            )}
          >
            {!isMissing && (
              <Button
                aria-label={`New chat in ${name}`}
                onClick={() =>
                  void startChat(
                    folder,
                    isCurrent
                      ? { kind: "checkout" }
                      : {
                          kind: "worktree",
                          path: worktree.folder,
                          branch: branch ?? undefined,
                        }
                  )
                }
                size="icon-xs"
                title="New chat here"
                variant="ghost"
              >
                <SquarePen />
              </Button>
            )}
            <DropdownMenu onOpenChange={setMenuOpen} open={isMenuOpen}>
              <DropdownMenuTrigger
                render={
                  <Button
                    aria-label={`Actions for ${name}`}
                    size="icon-xs"
                    title="More"
                    variant="ghost"
                  />
                }
              >
                <Ellipsis />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                {!isMissing &&
                  workspaceApps.map(({ id, name, icon: Icon }) => (
                    <DropdownMenuItem
                      key={id}
                      onSelect={() => {
                        onError("")
                        openWorkspace(worktree.folder, id).catch(
                          (error: Error) => onError(error.message)
                        )
                      }}
                    >
                      <Icon />
                      Open in {name}
                    </DropdownMenuItem>
                  ))}
                <DropdownMenuItem
                  onSelect={() =>
                    void navigator.clipboard
                      .writeText(worktree.folder)
                      .catch(() => undefined)
                  }
                >
                  <Copy />
                  Copy path
                </DropdownMenuItem>
                {!isMain && !isCurrent && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={isLocked}
                      onSelect={() => setRemoving(true)}
                      variant="destructive"
                    >
                      <Trash2 />
                      {isLocked ? "Locked by git" : "Remove worktree…"}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
      <RemoveWorktreeDialog
        chats={chats}
        folder={folder}
        onOpenChange={setRemoving}
        open={isRemoving}
        worktree={worktree}
      />
    </RailItem>
  )
}
