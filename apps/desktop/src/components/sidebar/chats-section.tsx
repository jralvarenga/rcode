import { SidebarMenu } from "@repo/ui/components/sidebar"
import { AnimatePresence } from "motion/react"
import { useState } from "react"

import { ChatFilter } from "@/components/sidebar/chat-filter"
import { ChatRow } from "@/components/sidebar/chat-row"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import type { ChatView, ListedChat } from "@/models/chat"

interface Props {
  active: ListedChat[]
  archived: ListedChat[]
}

/**
 * Standalone chats that don't belong to a project, or the archived ones.
 */
export function ChatsSection({ active, archived }: Props) {
  const [view, setView] = useState<ChatView>("active")
  const isArchive = view === "archived"
  const chats = isArchive ? archived : active
  return (
    <SidebarSection
      action={<ChatFilter label="Chats" onChange={setView} view={view} />}
      id="section:chats"
      label={isArchive ? "Archived chats" : "Chats"}
    >
      <SidebarMenu className="gap-0 pt-0.5">
        <AnimatePresence initial={false}>
          {chats.length === 0 && (
            <SidebarRow key={view}>
              <p className="px-2 py-1 text-sm text-sidebar-foreground/70">
                {isArchive ? "No archived chats" : "No chats yet"}
              </p>
            </SidebarRow>
          )}
          {chats.map((chat, index) => (
            <ChatRow key={chat.id} below={chats.slice(index + 1)} chat={chat} />
          ))}
        </AnimatePresence>
      </SidebarMenu>
    </SidebarSection>
  )
}
