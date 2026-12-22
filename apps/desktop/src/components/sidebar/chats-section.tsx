import { SidebarMenu } from "@repo/ui/components/sidebar"
import { useState } from "react"

import { ChatFilter } from "@/components/sidebar/chat-filter"
import { ChatRows } from "@/components/sidebar/chat-rows"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import type { ChatView, ListedChat } from "@/models/chat"

/** How many chats show before "Show more". */
const LIMIT = 10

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
        <ChatRows
          chats={chats}
          empty={
            <SidebarRow key={view}>
              <p className="px-2 py-1 text-sm text-sidebar-foreground/70">
                {isArchive ? "No archived chats" : "No chats yet"}
              </p>
            </SidebarRow>
          }
          key={view}
          limit={LIMIT}
        />
      </SidebarMenu>
    </SidebarSection>
  )
}
