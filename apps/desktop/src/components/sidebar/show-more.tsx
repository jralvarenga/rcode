import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import { ChevronDown } from "lucide-react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { findBusy } from "@/lib/chat/list"
import type { ListedChat } from "@/models/chat"

/** How many more rows each click shows. */
export const STEP = 10

interface Props {
  /** The chats it hides, whose needs it shows. */
  hidden: readonly ListedChat[]
  onClick: () => void
}

/** The row at the end of a list that is cut short. */
export function ShowMore({ hidden, onClick }: Props) {
  const busy = findBusy(hidden)
  return (
    <SidebarRow>
      <div className="pb-0.5">
        <SidebarMenuButton
          className="rounded-lg text-sidebar-foreground/70 transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none"
          onClick={onClick}
        >
          <ChevronDown className="text-sidebar-foreground/55" />
          <span className="min-w-0 flex-1 truncate">Show more</span>
          {busy && <ChatActivity chat={busy} />}
          {hidden.some(({ isUnread }) => isUnread) && <UnreadDot />}
        </SidebarMenuButton>
      </div>
    </SidebarRow>
  )
}
