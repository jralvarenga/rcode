import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import { ChevronDown } from "lucide-react"
import { AnimatePresence } from "motion/react"
import { type ReactNode, useState } from "react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatRow } from "@/components/sidebar/chat-row"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { ProjectHeading } from "@/components/sidebar/project-heading"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { findBusy } from "@/lib/chat/list"
import type { ListedChat } from "@/models/chat"
import type { ListedProject } from "@/models/project"

/** How many more chats each click shows. */
const STEP = 10

interface Props {
  chats: readonly ListedChat[]
  /** How many show before anyone asks for more. */
  limit: number
  /** Gives each a single line, for the ones that are done. */
  isCompact?: boolean
  /** The project some chats are grouped under, by chat. They're together. */
  groupOf?: ReadonlyMap<string, ListedProject>
  /** A `SidebarRow` with a key, shown when there are no chats. */
  empty?: ReactNode
}

/**
 * The first chats of a list, and a button that shows more of them. Inside a
 * collapsible panel, closing it brings the list back to its first chats.
 */
export function ChatRows({ chats, limit, isCompact, groupOf, empty }: Props) {
  const [shown, setShown] = useState(limit)
  const hidden = chats.slice(shown)
  const busy = findBusy(hidden)

  return (
    <AnimatePresence initial={false}>
      {chats.length === 0 && empty}
      {chats.slice(0, shown).flatMap((chat, index) => {
        const project = groupOf?.get(chat.id)
        const previous = chats[index - 1]
        const isFirst =
          project && (!previous || groupOf?.get(previous.id) !== project)
        // Side by side in one list, so a chat slides in and out of its group.
        return [
          isFirst && (
            <ProjectHeading
              count={
                chats.filter(({ id }) => groupOf?.get(id) === project).length
              }
              key={`project:${project.id}`}
              project={project}
            />
          ),
          <ChatRow
            key={chat.id}
            below={chats.slice(index + 1, shown)}
            chat={chat}
            isCompact={isCompact}
            isGrouped={Boolean(project)}
          />,
        ]
      })}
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
