import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import { ChevronDown } from "lucide-react"
import { AnimatePresence } from "motion/react"
import { type ReactNode, useState } from "react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatRow } from "@/components/sidebar/chat-row"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { findBusy } from "@/lib/chat/list"
import type { ListedChat } from "@/models/chat"

/** How many more chats each click shows. */
const STEP = 10

interface Props {
  chats: readonly ListedChat[]
  /** How many show before anyone asks for more. */
  limit: number
  /** Gives each a single line, for the ones that are done. */
  isCompact?: boolean
  /** A `SidebarRow` with a key, shown when there are no chats. */
  empty?: ReactNode
}

/**
 * The first chats of a list, and a button that shows more of them. It must be
 * inside the collapsible panel: closing that unmounts it, which is what brings
 * the list back to its first chats.
 */
export function ChatRows({ chats, limit, isCompact, empty }: Props) {
  const [shown, setShown] = useState(limit)
  const hidden = chats.slice(shown)
  const busy = findBusy(hidden)

  return (
    <AnimatePresence initial={false}>
      {chats.length === 0 && empty}
      {chats.slice(0, shown).map((chat, index) => (
        <ChatRow
          key={chat.id}
          below={chats.slice(index + 1)}
          chat={chat}
          isCompact={isCompact}
        />
      ))}
      {hidden.length > 0 && (
        <SidebarRow key="show-more">
          <div className="pb-0.5">
            <SidebarMenuButton
              className="rounded-lg text-sidebar-foreground/70 transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none"
              onClick={() => setShown(shown + STEP)}
            >
              <ChevronDown className="text-sidebar-foreground/55" />
              <span className="min-w-0 flex-1 truncate">Show more</span>
              {/* What the hidden chats need. */}
              {busy && <ChatActivity chat={busy} />}
              {hidden.some(({ isUnread }) => isUnread) && <UnreadDot />}
            </SidebarMenuButton>
          </div>
        </SidebarRow>
      )}
    </AnimatePresence>
  )
}
