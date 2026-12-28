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
 * The chats put away as done, from every project and from none, at the bottom
 * of the sidebar. It starts closed, and there is none until a chat settles.
 */
export function SettledSection({ chats }: Props) {
  if (!chats.length) return null
  return (
    <div className="mt-auto">
      <SidebarSection
        action={
          // One can settle on its own before anyone saw its last reply.
          chats.some(({ isUnread }) => isUnread) && (
            <span className="mr-1 flex h-6 items-center">
              <UnreadDot />
            </span>
          )
        }
        count={chats.length}
        id="section:settled"
        label="Settled"
        startsClosed
      >
        <SidebarMenu className="gap-0 pt-0.5">
          <ChatRows chats={chats} isCompact limit={LIMIT} />
        </SidebarMenu>
      </SidebarSection>
    </div>
  )
}
