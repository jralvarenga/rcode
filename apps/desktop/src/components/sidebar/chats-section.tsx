import { Button } from "@repo/ui/components/button"
import { SidebarMenu } from "@repo/ui/components/sidebar"
import { FolderPlus } from "lucide-react"
import { AnimatePresence } from "motion/react"
import { useState } from "react"

import { ChatFilter } from "@/components/sidebar/chat-filter"
import { ChatRow } from "@/components/sidebar/chat-row"
import { ProjectItem } from "@/components/sidebar/project-item"
import { ShowMore, STEP } from "@/components/sidebar/show-more"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { SidebarSection } from "@/components/sidebar/sidebar-section"
import { type ChatEntry, mergeChats } from "@/lib/chat/list"
import { openProjectDialog } from "@/lib/projects/dialog"
import type { ChatView, ListedChat } from "@/models/chat"
import type { ListedProject } from "@/models/project"

/** How many projects and loose chats show before "Show more". */
const LIMIT = 10

type Lists = { projects: ListedProject[]; chats: ListedChat[] }

interface Props {
  active: Lists
  archived: Lists
}

/**
 * Every chat in progress in one list, or the archived ones: those of a project
 * grouped under it, and the rest as rows of their own between the groups.
 */
export function ChatsSection({ active, archived }: Props) {
  const [view, setView] = useState<ChatView>("active")
  const isArchive = view === "archived"
  const { projects, chats } = isArchive ? archived : active
  return (
    <SidebarSection
      action={
        <div className="flex">
          <ChatFilter label="Chats" onChange={setView} view={view} />
          <Button
            aria-label="New project"
            className="size-6 rounded-md text-sidebar-foreground/65 hover:text-sidebar-accent-foreground"
            onClick={() => openProjectDialog()}
            size="icon-xs"
            title="New project"
            variant="ghost"
          >
            <FolderPlus />
          </Button>
        </div>
      }
      id="section:chats"
      label={isArchive ? "Archived chats" : "Chats"}
    >
      <SidebarMenu className="gap-0 pt-0.5">
        <Entries
          empty={isArchive ? "No archived chats" : "No chats in progress"}
          entries={mergeChats(projects, chats)}
          key={view}
        />
      </SidebarMenu>
    </SidebarSection>
  )
}

interface EntriesProps {
  entries: readonly ChatEntry[]
  /** What it says without any. */
  empty: string
}

/** Closing the section unmounts it, which brings back its first rows. */
function Entries({ entries, empty }: EntriesProps) {
  const [shown, setShown] = useState(LIMIT)
  const hidden = entries.slice(shown)
  return (
    <AnimatePresence initial={false}>
      {entries.length === 0 && (
        <SidebarRow key="empty">
          <p className="px-2 py-1 text-sm text-sidebar-foreground/70">
            {empty}
          </p>
        </SidebarRow>
      )}
      {entries
        .slice(0, shown)
        .map((entry, index) =>
          entry.kind === "project" ? (
            <ProjectItem
              key={`project:${entry.project.id}`}
              project={entry.project}
            />
          ) : (
            <ChatRow
              below={looseChats(entries.slice(index + 1))}
              chat={entry.chat}
              key={entry.chat.id}
            />
          )
        )}
      {hidden.length > 0 && (
        <ShowMore
          hidden={hidden.flatMap((entry) =>
            entry.kind === "project" ? entry.project.recentChats : entry.chat
          )}
          key="show-more"
          onClick={() => setShown(shown + STEP)}
        />
      )}
    </AnimatePresence>
  )
}

/** "Archive all below" on a loose chat never reaches into a project. */
function looseChats(entries: readonly ChatEntry[]): ListedChat[] {
  return entries.flatMap((entry) => (entry.kind === "chat" ? entry.chat : []))
}
