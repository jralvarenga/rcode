import {
  ContextMenu,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { HoverCard, HoverCardTrigger } from "@repo/ui/components/hover-card"
import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { Link, useMatchRoute } from "@tanstack/react-router"
import { Pin } from "lucide-react"
import { useState } from "react"

import { DeleteChatDialog } from "@/components/chat/delete-chat-dialog"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatCard } from "@/components/sidebar/chat-card"
import { ChatMenu } from "@/components/sidebar/chat-menu"
import { ChatQuickActions } from "@/components/sidebar/chat-quick-actions"
import { ChatRename } from "@/components/sidebar/chat-rename"
import { ChatStatus } from "@/components/sidebar/chat-status"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { useChatActions } from "@/hooks/chat/use-chat-actions"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { renameChat } from "@/lib/chat/organize"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
  /** The chats under it in its list. */
  below: readonly ListedChat[]
}

/**
 * Chat row: truncated title and what its chat is up to. Hovering shows its
 * quick actions and a card with the details, and a right-click every action.
 * Its status sits where the rows above have their icon.
 */
export function ChatRow({ chat, below }: Props) {
  const { id, title, isPinned } = chat
  const link = { to: "/chats/$chatId", params: { chatId: id } } as const
  const isActive = Boolean(useMatchRoute()(link))
  const { archive, settle, remove } = useChatActions()
  const { linkClick, keep, openInBackground } = useTabActions()
  const [isMenuOpen, setMenuOpen] = useState(false)
  const [isCardOpen, setCardOpen] = useState(false)
  const [isRenaming, setRenaming] = useState(false)
  const [isDeleting, setDeleting] = useState(false)

  if (isRenaming) {
    return (
      <SidebarRow>
        <div className="pb-0.5">
          <ChatRename
            className="h-8 pl-[calc(2rem-1px)]"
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
          className="group/chat-row relative pb-0.5"
          data-menu-open={isMenuOpen || undefined}
        >
          <HoverCard
            closeDelay={0}
            delay={500}
            onOpenChange={setCardOpen}
            open={isCardOpen && !isMenuOpen && !isDeleting}
          >
            <HoverCardTrigger
              render={
                <SidebarMenuButton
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
              className={cn(
                "relative gap-3 rounded-lg pr-12 pl-8 text-sidebar-foreground/85 transition-colors duration-100 group-focus-within/chat-row:pr-24 group-hover/chat-row:bg-sidebar-accent/60 group-hover/chat-row:pr-24 motion-reduce:transition-none data-active:bg-sidebar-accent data-active:group-hover/chat-row:bg-sidebar-accent",
                isPinned && "pr-16",
                "group-has-[[data-slot=chat-pr-stack]]/chat-row:pr-24 group-has-[[data-slot=chat-pr-stack]]/chat-row:group-focus-within/chat-row:pr-26 group-has-[[data-slot=chat-pr-stack]]/chat-row:group-hover/chat-row:pr-26",
                isMenuOpen &&
                  "bg-sidebar-accent/60 pr-24 group-has-[[data-slot=chat-pr-stack]]/chat-row:pr-26"
              )}
            >
              <span className="absolute left-2 flex size-4 items-center justify-center">
                <ChatActivity chat={chat} />
              </span>
              <span className="min-w-0 flex-1 truncate">{title}</span>
            </HoverCardTrigger>
            <ChatCard chat={chat} />
          </HoverCard>
          {/* Beside the link, since a link can't hold buttons. */}
          <div className="pointer-events-none absolute top-0 right-2 flex h-8 items-center gap-1.5">
            {isPinned && (
              <Pin
                aria-label="Pinned"
                className="size-3 text-sidebar-foreground/65 group-focus-within/chat-row:hidden group-hover/chat-row:hidden"
              />
            )}
            <div
              className={cn(
                "pointer-events-auto hidden group-focus-within/chat-row:flex group-hover/chat-row:flex",
                isMenuOpen && "flex"
              )}
            >
              <ChatQuickActions
                chat={chat}
                onArchive={() => void archive([id])}
                onSettle={() => void settle([id])}
                onDelete={() => setDeleting(true)}
              />
            </div>
            <ChatStatus chat={chat} isActive={isActive} showsStack />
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
