import {
  ContextMenu,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { HoverCard, HoverCardTrigger } from "@repo/ui/components/hover-card"
import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { Link, useMatchRoute } from "@tanstack/react-router"
import { type DragEvent, memo, useId, useState } from "react"

import { DeleteChatDialog } from "@/components/chat/delete-chat-dialog"
import { ChatCard } from "@/components/sidebar/chat-card"
import { ChatMenu } from "@/components/sidebar/chat-menu"
import { ChatMoment } from "@/components/sidebar/chat-moment"
import { ChatGlyph, ChatPlace } from "@/components/sidebar/chat-place"
import { ChatPullRequest } from "@/components/sidebar/chat-pull-request"
import { ChatQuickActions } from "@/components/sidebar/chat-quick-actions"
import { ChatRename } from "@/components/sidebar/chat-rename"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { useChatActions } from "@/hooks/chat/use-chat-actions"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { endDrag, readDrag, startDrag } from "@/lib/chat/group-drag"
import { canJoinGroup } from "@/lib/chat/grouping"
import { addToGroup, removeFromGroup } from "@/lib/chat/groups"
import { renameChat } from "@/lib/chat/organize"
import { isSameListing, isSameListings } from "@/lib/chat/same-row"
import { showError } from "@/lib/errors"
import type { ListedChat } from "@/models/chat"

/** The line comes down from the icon of the project over it. */
export const groupedClass = "ml-4 border-l border-sidebar-foreground/15 pl-1.5"

interface Props {
  chat: ListedChat
  /** The chats shown under it in its list. */
  below: readonly ListedChat[]
  /** Leaves out where it works, for one that is done. */
  isCompact?: boolean
  /** Sets it in under its project, which it then doesn't repeat. */
  isGrouped?: boolean
}

/**
 * A chat: its title and how it stands, over where it works. Hovering trades
 * the time for its quick actions and shows a card with the details, and a
 * right-click has every action. It only renders again when what it shows
 * changes, since the whole list is grouped again whenever one chat changes.
 */
export const ChatRow = memo(ChatRowContent, isSameRow)

function isSameRow(a: Props, b: Props): boolean {
  return (
    a.isCompact === b.isCompact &&
    a.isGrouped === b.isGrouped &&
    isSameListing(a.chat, b.chat) &&
    isSameListings(a.below, b.below)
  )
}

function ChatRowContent({
  chat,
  below,
  isCompact = false,
  isGrouped = false,
}: Props) {
  const { id, title } = chat
  const link = { to: "/chats/$chatId", params: { chatId: id } } as const
  const isActive = Boolean(useMatchRoute()(link))
  const { archive, settle, remove } = useChatActions()
  const { linkClick, keep, openInBackground } = useTabActions()
  const detailsId = useId()
  const [isMenuOpen, setMenuOpen] = useState(false)
  const [isCardOpen, setCardOpen] = useState(false)
  const [isRenaming, setRenaming] = useState(false)
  const [isDeleting, setDeleting] = useState(false)
  const [isTarget, setTarget] = useState(false)
  // Only the chats a group can hold move between them.
  const canDrag = canJoinGroup(chat) && !chat.archivedAt

  /** A chat dropped on this one goes to its group, or out of its own. */
  function takes(event: DragEvent): boolean {
    const item = readDrag(event.dataTransfer)
    return (
      canDrag &&
      item?.kind === "chat" &&
      item.id !== id &&
      item.groupId !== chat.groupId
    )
  }

  function handleDrop(event: DragEvent): void {
    const item = readDrag(event.dataTransfer)
    setTarget(false)
    if (item?.kind !== "chat" || !takes(event)) return
    event.preventDefault()
    try {
      if (chat.groupId) addToGroup([item.id], chat.groupId)
      else removeFromGroup([item.id])
    } catch (error) {
      showError(error, "Couldn’t move the chat")
    }
  }

  if (isRenaming) {
    return (
      <SidebarRow>
        {/* As tall as the row it replaces, so the list stays still. */}
        <div
          className={cn(
            "flex items-center pb-0.5",
            isGrouped && groupedClass,
            isCompact ? "h-8.5" : "h-13.5"
          )}
        >
          <ChatRename
            className="h-8"
            onDone={(next) => {
              if (next) renameChat(id, next)
              setRenaming(false)
            }}
            title={title}
          />
        </div>
      </SidebarRow>
    )
  }

  return (
    <SidebarRow>
      <ContextMenu onOpenChange={setMenuOpen} open={isMenuOpen}>
        <ContextMenuTrigger
          className={cn("block pb-0.5", isGrouped && groupedClass)}
          draggable={canDrag}
          onDragEnd={endDrag}
          onDragLeave={() => setTarget(false)}
          onDragOver={(event) => {
            if (!takes(event)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = "move"
            setTarget(true)
          }}
          onDragStart={(event) =>
            startDrag(
              { kind: "chat", id, groupId: chat.groupId },
              event.dataTransfer
            )
          }
          onDrop={handleDrop}
        >
          <div
            className={cn(
              "group/chat-row relative rounded-lg",
              isTarget && "ring-1 ring-sidebar-ring/50"
            )}
          >
            <HoverCard
              closeDelay={0}
              delay={500}
              onOpenChange={setCardOpen}
              open={isCardOpen && !isMenuOpen && !isDeleting}
            >
              {/* Under the row's content, since a link can't hold buttons. */}
              <HoverCardTrigger
                className={cn(
                  "absolute inset-0 h-auto rounded-lg transition-[background-color] duration-150 group-hover/chat-row:bg-sidebar-accent/60 motion-reduce:transition-none data-active:bg-sidebar-accent data-active:group-hover/chat-row:bg-sidebar-accent",
                  isMenuOpen && "bg-sidebar-accent/60"
                )}
                render={
                  <SidebarMenuButton
                    aria-describedby={
                      isCompact
                        ? `${detailsId}-moment`
                        : `${detailsId}-moment ${detailsId}-place`
                    }
                    aria-label={title}
                    isActive={isActive}
                    render={
                      <Link
                        {...link}
                        draggable={false}
                        onClick={linkClick(id)}
                        onDoubleClick={() => keep(id)}
                      />
                    }
                  />
                }
              />
              <ChatCard chat={chat} />
            </HoverCard>
            <div
              className={cn(
                "pointer-events-none relative flex flex-col px-2 text-sm",
                isCompact ? "h-8 justify-center" : "py-1.5"
              )}
            >
              <div className="flex h-5 items-center gap-2">
                {isCompact && <ChatGlyph chat={chat} />}
                <span
                  aria-hidden="true"
                  className={cn(
                    "min-w-0 flex-1 truncate transition-colors duration-150 motion-reduce:transition-none",
                    isCompact
                      ? "text-sidebar-foreground/70 group-hover/chat-row:text-sidebar-foreground"
                      : "text-sidebar-foreground/90",
                    (isActive || chat.isUnread) &&
                      "font-medium text-sidebar-accent-foreground"
                  )}
                >
                  {title}
                </span>
                {isCompact && <ChatPullRequest chat={chat} />}
                {/* As wide as two actions, so the title never moves for them. */}
                <span className="relative flex h-6 min-w-12 shrink-0 items-center justify-end">
                  <span
                    className={cn(
                      "transition-[opacity,translate] duration-200 ease-panel group-hover/chat-row:-translate-x-1 group-hover/chat-row:opacity-0 group-has-focus-visible/chat-row:-translate-x-1 group-has-focus-visible/chat-row:opacity-0 motion-reduce:transition-none",
                      isMenuOpen && "-translate-x-1 opacity-0"
                    )}
                    id={`${detailsId}-moment`}
                  >
                    <ChatMoment chat={chat} isActive={isActive} />
                  </span>
                  <span
                    className={cn(
                      "absolute -right-1 flex translate-x-1.5 opacity-0 transition-[opacity,translate] duration-200 ease-panel group-hover/chat-row:pointer-events-auto group-hover/chat-row:translate-x-0 group-hover/chat-row:opacity-100 group-has-focus-visible/chat-row:pointer-events-auto group-has-focus-visible/chat-row:translate-x-0 group-has-focus-visible/chat-row:opacity-100 motion-reduce:transition-none",
                      isMenuOpen &&
                        "pointer-events-auto translate-x-0 opacity-100"
                    )}
                  >
                    <ChatQuickActions
                      chat={chat}
                      onArchive={() => void archive([id])}
                      onSettle={() => void settle([id])}
                      onDelete={() => setDeleting(true)}
                    />
                  </span>
                </span>
              </div>
              {!isCompact && (
                <ChatPlace
                  chat={chat}
                  id={`${detailsId}-place`}
                  isGrouped={isGrouped}
                />
              )}
            </div>
          </div>
        </ContextMenuTrigger>
        <ChatMenu
          below={below}
          chat={chat}
          onArchive={(ids) => void archive(ids)}
          onSettle={() => void settle([id])}
          onDelete={() => setDeleting(true)}
          onOpenInTab={() => openInBackground(id)}
          onRename={() => setRenaming(true)}
        />
      </ContextMenu>
      <DeleteChatDialog
        chat={chat}
        onConfirm={() => void remove(id)}
        onOpenChange={setDeleting}
        open={isDeleting}
      />
    </SidebarRow>
  )
}
