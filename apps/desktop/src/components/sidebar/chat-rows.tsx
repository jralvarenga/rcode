import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import { ChevronDown } from "lucide-react"
import { AnimatePresence } from "motion/react"
import { type ReactNode, useState } from "react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatGroupRow } from "@/components/sidebar/chat-group"
import { ChatRow } from "@/components/sidebar/chat-row"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { ProjectHeading } from "@/components/sidebar/project-heading"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { arrangeChats, type ChatEntry, entryChats } from "@/lib/chat/grouping"
import { findBusy } from "@/lib/chat/list"
import type { ListedChat } from "@/models/chat"
import type { ChatGroup } from "@/models/chat-group"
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
  /** The groups to show their chats in, when the list has them. */
  groups?: readonly ChatGroup[]
}

/**
 * The first chats of a list, and a button that shows more of them. Inside a
 * collapsible panel, closing it brings the list back to its first chats.
 */
export function ChatRows({
  chats,
  limit,
  isCompact,
  groupOf,
  empty,
  groups,
}: Props) {
  const [shown, setShown] = useState(limit)
  const entries: ChatEntry[] = groups?.length
    ? arrangeChats(chats, groups)
    : chats.map((chat) => ({ kind: "chat", chat }))
  const visible = firstEntries(entries, shown)
  const listed = entryChats(visible)
  const hidden = entryChats(entries.slice(visible.length))
  const busy = findBusy(hidden)
  const below = (chat: ListedChat) => listed.slice(listed.indexOf(chat) + 1)

  return (
    <AnimatePresence initial={false}>
      {chats.length === 0 && empty}
      {visible.flatMap((entry, index) => {
        if (entry.kind === "group") {
          return (
            <ChatGroupRow
              below={below}
              chats={entry.chats}
              group={entry.group}
              key={`group:${entry.group.id}`}
            />
          )
        }
        const { chat } = entry
        const project = groupOf?.get(chat.id)
        const previous = visible[index - 1]
        const isFirst =
          project &&
          (previous?.kind !== "chat" ||
            groupOf?.get(previous.chat.id) !== project)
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
            below={below(chat)}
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

/**
 * The entries that show `count` chats, a group always whole, so a long group
 * never splits around "Show more".
 */
function firstEntries(
  entries: readonly ChatEntry[],
  count: number
): ChatEntry[] {
  const first: ChatEntry[] = []
  let chats = 0
  for (const entry of entries) {
    if (chats >= count) break
    first.push(entry)
    chats += entry.kind === "chat" ? 1 : entry.chats.length
  }
  return first
}
