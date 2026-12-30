import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { cn } from "@repo/ui/lib/utils"
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Layers,
  ListChecks,
  Pencil,
  Ungroup,
} from "lucide-react"
import { AnimatePresence } from "motion/react"
import { type DragEvent, useState } from "react"

import { projectColorClass } from "@/components/projects/project-glyph"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatRename } from "@/components/sidebar/chat-rename"
import { ChatRow } from "@/components/sidebar/chat-row"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { useCollapsed } from "@/hooks/use-collapsed"
import { openGroupDialog } from "@/lib/chat/group-dialog"
import { endDrag, readDrag, startDrag } from "@/lib/chat/group-drag"
import {
  addToGroup,
  deleteGroup,
  editGroup,
  moveGroup,
  useGroupStore,
} from "@/lib/chat/groups"
import { findBusy } from "@/lib/chat/list"
import { showError } from "@/lib/errors"
import type { ListedChat } from "@/models/chat"
import type { ChatGroup } from "@/models/chat-group"

interface Props {
  group: ChatGroup
  /** Its chats in the list, in their order. */
  chats: readonly ListedChat[]
  /** The chats shown under each of its chats, its own after it included. */
  below: (chat: ListedChat) => readonly ListedChat[]
}

/**
 * A group of chats in the sidebar, after T3 Code's thread groups: a heading
 * that opens and closes it, over its chats. Chats dropped on it join it, and a
 * heading dropped on it takes its place among the groups.
 */
export function ChatGroupBlock({ group, chats, below }: Props) {
  const { id, name, color } = group
  const collapsed = useCollapsed(`group:${id}`)
  const groups = useGroupStore((state) => state.groups)
  const [isRenaming, setRenaming] = useState(false)
  const [isTarget, setTarget] = useState(false)
  const index = groups.findIndex((other) => other.id === id)
  const busy = findBusy(chats)
  const ids = chats.map((chat) => chat.id)

  function takes(event: DragEvent): boolean {
    const item = readDrag(event.dataTransfer)
    if (item?.kind === "chat") return item.groupId !== id
    return item?.kind === "group" && item.id !== id
  }

  function handleDrop(event: DragEvent): void {
    const item = readDrag(event.dataTransfer)
    setTarget(false)
    if (!item || !takes(event)) return
    event.preventDefault()
    if (item.kind === "chat") {
      try {
        addToGroup([item.id], id)
      } catch (error) {
        showError(error, "Couldn’t add the chat to the group")
      }
      return
    }
    run(moveGroup(item.id, index), "Couldn’t move the group")
  }

  return (
    <div className="pb-0.5">
      <Collapsible {...collapsed}>
        <ContextMenu>
          <ContextMenuTrigger
            className={cn(
              "group/group-row relative block rounded-lg",
              isTarget && "bg-sidebar-accent/60 ring-1 ring-sidebar-ring/50"
            )}
            draggable={!isRenaming}
            onDragEnd={endDrag}
            onDragLeave={() => setTarget(false)}
            onDragOver={(event) => {
              if (!takes(event)) return
              event.preventDefault()
              event.dataTransfer.dropEffect = "move"
              setTarget(true)
            }}
            onDragStart={(event) =>
              startDrag({ kind: "group", id }, event.dataTransfer)
            }
            onDrop={handleDrop}
          >
            {isRenaming ? (
              <div className="flex h-8 items-center">
                <ChatRename
                  className="h-7"
                  label="Group name"
                  onDone={(next) => {
                    setRenaming(false)
                    if (next !== undefined && next.trim() !== name) {
                      run(editGroup(id, { name: next }), "Couldn’t rename")
                    }
                  }}
                  title={name}
                />
              </div>
            ) : (
              <CollapsibleTrigger className="group/group-trigger flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-sidebar-foreground/80 transition-colors duration-100 outline-none hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none">
                <Layers
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0",
                    color
                      ? projectColorClass[color]
                      : "text-sidebar-foreground/60"
                  )}
                />
                <span className="min-w-0 flex-1 truncate font-medium">
                  {name}
                </span>
                {/* What a closed group would hide. */}
                {!collapsed.open && busy && <ChatActivity chat={busy} />}
                {!collapsed.open && chats.some(({ isUnread }) => isUnread) && (
                  <UnreadDot />
                )}
                <span className="font-mono text-xs text-sidebar-foreground/60 tabular-nums">
                  {chats.length}
                </span>
                <ChevronRight
                  aria-hidden="true"
                  className="size-3.5 shrink-0 opacity-70 transition-[rotate,opacity] duration-250 ease-panel group-hover/group-trigger:opacity-100 group-data-open/group-trigger:rotate-90 motion-reduce:transition-none"
                />
              </CollapsibleTrigger>
            )}
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-52" finalFocus="none">
            <ContextMenuItem onSelect={() => setRenaming(true)}>
              <Pencil />
              Rename
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => openGroupDialog({ groupId: id, chatIds: ids })}
            >
              <ListChecks />
              Edit group…
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={index <= 0}
              onSelect={() =>
                run(moveGroup(id, index - 1), "Couldn’t move the group")
              }
            >
              <ArrowUp />
              Move up
            </ContextMenuItem>
            <ContextMenuItem
              disabled={index < 0 || index >= groups.length - 1}
              onSelect={() =>
                run(moveGroup(id, index + 1), "Couldn’t move the group")
              }
            >
              <ArrowDown />
              Move down
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() => run(deleteGroup(id), "Couldn’t ungroup")}
            >
              <Ungroup />
              Ungroup
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
          <ul
            aria-label={name}
            className="ml-4 flex flex-col border-l border-sidebar-border pt-0.5 pl-1"
          >
            <AnimatePresence initial={false}>
              {chats.map((chat) => (
                <ChatRow below={below(chat)} chat={chat} key={chat.id} />
              ))}
            </AnimatePresence>
          </ul>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}

function run(work: Promise<void>, title: string): void {
  work.catch((error: unknown) => showError(error, title))
}

/** The heading's row in a list, which animates like a chat's. */
export function ChatGroupRow(props: Props) {
  return (
    <SidebarRow>
      <ChatGroupBlock {...props} />
    </SidebarRow>
  )
}
