import { SidebarMenu } from "@repo/ui/components/sidebar"

import { ChatRows } from "@/components/sidebar/chat-rows"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import type { ListedChat } from "@/models/chat"

/** How many chats show before "Show more". */
const LIMIT = 10

interface Props {
  chats: ListedChat[]
}

/**
 * The chats put away until a time, from every project and from none, the
 * first to come back first. There is none until a chat is snoozed.
 */
export function SnoozedSection({ chats }: Props) {
  if (!chats.length) return null
  return (
    <SidebarSection
      action={
        // Its agent can finish while it's snoozed.
        chats.some(({ isUnread }) => isUnread) && (
          <span className="mr-1 flex h-6 items-center">
            <UnreadDot />
          </span>
        )
      }
      count={chats.length}
      id="section:snoozed"
      label="Snoozed"
    >
      <SidebarMenu className="gap-0 pt-0.5">
        <ChatRows chats={chats} limit={LIMIT} />
      </SidebarMenu>
    </SidebarSection>
  )
}
