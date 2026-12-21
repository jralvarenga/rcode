import { SidebarMenu } from "@repo/ui/components/sidebar"

import { ChatRow } from "@/components/sidebar/chat-row"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import type { Chat } from "@/models/chat"

interface Props {
  chats: Chat[]
}

/**
 * Standalone chats that don't belong to a project.
 */
export function ChatsSection({ chats }: Props) {
  return (
    <SidebarSection label="Chats">
      {chats.length === 0 ? (
        <p className="px-2 py-1 text-sm text-sidebar-foreground/70">
          No chats yet
        </p>
      ) : (
        <SidebarMenu className="gap-0.5 py-0.5">
          {chats.map((chat) => (
            <ChatRow key={chat.id} chat={chat} />
          ))}
        </SidebarMenu>
      )}
    </SidebarSection>
  )
}
