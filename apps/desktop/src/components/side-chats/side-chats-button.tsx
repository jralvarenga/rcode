import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { MessageCircleQuestion, MessageSquarePlus } from "lucide-react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { TopbarAction } from "@/components/topbar-action"
import { useSameRows } from "@/hooks/chat/use-chat-list"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { listOpenChat } from "@/lib/chat/list"
import { useChatStore } from "@/lib/chat/store"
import { sideChatsOf } from "@/lib/side-chats/context"
import { startSideChat } from "@/lib/side-chats/store"
import type { ListedChat } from "@/models/chat"

/**
 * The side chats of a chat, each of which opens in a tab of its own. Without
 * any, it starts one.
 */
export function SideChatsButton({ chatId }: { chatId: string }) {
  const sides = useChatStore(
    useSameRows((state) =>
      sideChatsOf(state, chatId)
        .map((chat) => ("turns" in chat ? listOpenChat(chat) : chat))
        // One nothing was sent in yet is what a new one opens.
        .filter(({ status, activity }: ListedChat) => status || activity)
    )
  )
  const { openInTab } = useTabActions()

  function startNew(): void {
    const id = startSideChat(chatId)
    if (id) openInTab(id)
  }

  if (!sides.length) {
    return (
      <TopbarAction label="New side chat" onClick={startNew}>
        <MessageCircleQuestion />
      </TopbarAction>
    )
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <TopbarAction label="Side chats">
            <MessageCircleQuestion />
          </TopbarAction>
        }
      />
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Side chats</DropdownMenuLabel>
          {sides.map((chat) => (
            <DropdownMenuItem
              key={chat.id}
              onClick={(event) => openInTab(chat.id, event)}
            >
              <ChatActivity chat={chat} />
              <span className="truncate">{chat.title}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={startNew}>
          <MessageSquarePlus />
          New side chat
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
