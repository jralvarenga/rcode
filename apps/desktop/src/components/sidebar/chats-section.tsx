import { SidebarMenu } from "@repo/ui/components/sidebar"
import { SquarePen } from "lucide-react"

import { ChatRow } from "@/components/sidebar/chat-row"
import { NavItem } from "@/components/sidebar/nav-item"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import { routes } from "@/lib/routes"
import type { Chat } from "@/models/chat"

interface Props {
  chats: Chat[]
}

/**
 * Standalone chats that don't belong to a project, under a "Start a chat" row.
 */
export function ChatsSection({ chats }: Props) {
  return (
    <SidebarSection label="Chats">
      <SidebarMenu className="gap-0.5 py-0.5">
        <NavItem
          path={routes.newChat.path}
          label="Start a chat"
          icon={SquarePen}
          quiet
        />
        {chats.map((chat) => (
          <ChatRow key={chat.id} chat={chat} />
        ))}
      </SidebarMenu>
    </SidebarSection>
  )
}
