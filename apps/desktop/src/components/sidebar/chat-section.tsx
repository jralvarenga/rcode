import { SidebarMenu } from "@repo/ui/components/sidebar"

import { ChatRows } from "@/components/sidebar/chat-rows"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import { useCollapsed } from "@/hooks/use-collapsed"
import type { ListedChat } from "@/models/chat"

/** How many chats show before "Show more". */
const LIMIT = 10

interface Props {
  /** What remembers whether it's open. */
  id: string
  label: string
  chats: readonly ListedChat[]
}

/**
 * Chats that were put away, a line each, under a header that starts closed. It
 * opens its own space in the sidebar, so give it a key in an `AnimatePresence`.
 */
export function ChatSection({ id, label, chats }: Props) {
  const { open } = useCollapsed(id, true)
  return (
    <SidebarRow>
      <SidebarSection
        action={
          // What a closed section would hide.
          !open &&
          chats.some(({ isUnread }) => isUnread) && (
            <span className="mr-1 flex h-6 items-center">
              <UnreadDot />
            </span>
          )
        }
        count={chats.length}
        id={id}
        label={label}
        startsClosed
      >
        <SidebarMenu aria-label={label} className="gap-0 pt-0.5">
          <ChatRows chats={chats} isCompact limit={LIMIT} />
        </SidebarMenu>
      </SidebarSection>
    </SidebarRow>
  )
}
