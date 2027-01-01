import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import {
  ContextMenu,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { ChevronRight, MessageCircle, SquarePen } from "lucide-react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ProjectMenu } from "@/components/projects/project-menu"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatRows } from "@/components/sidebar/chat-rows"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useCollapsed } from "@/hooks/use-collapsed"
import { findBusy } from "@/lib/chat/list"
import type { ListedChat } from "@/models/chat"
import type { ListedProject } from "@/models/project"

/** How many chats of each project show before "Show more". */
const LIMIT = 5

interface Props {
  /** Without one, they are the chats of no project. */
  project?: ListedProject
  /** Its chats in the list, in their order. */
  chats: readonly ListedChat[]
}

/**
 * A project in the sidebar: a heading that opens and closes it, over its
 * chats. Hovering the heading trades the count for New chat.
 */
export function ProjectChats({ project, chats }: Props) {
  const collapsed = useCollapsed(`project:${project?.id ?? ""}`)
  const startChat = useStartChat()
  const name = project?.name ?? "No project"
  const busy = findBusy(chats)
  const heading = (
    <div className="group/project relative">
      <CollapsibleTrigger className="group/project-trigger flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-sidebar-foreground/80 transition-colors duration-100 outline-none hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none">
        {project ? (
          <ProjectGlyph project={project} />
        ) : (
          <MessageCircle
            aria-hidden="true"
            className="size-4 shrink-0 text-sidebar-foreground/60"
          />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        {/* What a closed project would hide. */}
        {!collapsed.open && busy && <ChatActivity chat={busy} />}
        {!collapsed.open && chats.some(({ isUnread }) => isUnread) && (
          <UnreadDot />
        )}
        <span className="min-w-6 text-right font-mono text-xs text-sidebar-foreground/60 tabular-nums transition-opacity duration-150 group-focus-within/project:opacity-0 group-hover/project:opacity-0 motion-reduce:transition-none">
          <span className="sr-only">Chats: </span>
          {chats.length}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 opacity-70 transition-[rotate,opacity] duration-250 ease-panel group-hover/project-trigger:opacity-100 group-data-open/project-trigger:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      {/* Beside the heading, since a button can't hold another. */}
      <Button
        aria-label={project ? `New chat in ${name}` : "New chat in no project"}
        className="absolute top-1 right-7 size-6 rounded-md text-sidebar-foreground/65 opacity-0 transition-opacity duration-150 group-focus-within/project:opacity-100 group-hover/project:opacity-100 hover:bg-transparent hover:text-sidebar-accent-foreground motion-reduce:transition-none dark:hover:bg-transparent"
        onClick={() => void startChat(project?.folders[0])}
        size="icon-xs"
        title="New chat"
        variant="ghost"
      >
        <SquarePen />
      </Button>
    </div>
  )
  return (
    <SidebarRow>
      <div className="pb-0.5">
        <Collapsible {...collapsed}>
          {project ? (
            <ContextMenu>
              <ContextMenuTrigger className="block">
                {heading}
              </ContextMenuTrigger>
              <ProjectMenu project={project} />
            </ContextMenu>
          ) : (
            heading
          )}
          <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
            <ul aria-label={name} className="flex flex-col pt-0.5">
              <ChatRows chats={chats} isGrouped limit={LIMIT} />
            </ul>
          </CollapsibleContent>
        </Collapsible>
      </div>
    </SidebarRow>
  )
}
