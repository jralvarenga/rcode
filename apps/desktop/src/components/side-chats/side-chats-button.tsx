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

import { TopbarAction } from "@/components/topbar-action"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import { sideChatTab } from "@/lib/chat/tabs"

/**
 * The side chats of a chat, each of which opens in a tab of its own. Without
 * any, it starts one.
 */
export function SideChatsButton({ chatId }: { chatId: string }) {
  const sides = useChatStore(({ chats }) => chats[chatId]?.sideChats)
  const { openInTab } = useTabActions()
  const startNew = () => openInTab(sideChatTab(chatId, crypto.randomUUID()))

  if (!sides?.length) {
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
          {sides.toReversed().map(({ id, title }) => (
            <DropdownMenuItem
              key={id}
              onClick={(event) => openInTab(sideChatTab(chatId, id), event)}
            >
              <MessageCircleQuestion />
              <span className="truncate">{title}</span>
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
