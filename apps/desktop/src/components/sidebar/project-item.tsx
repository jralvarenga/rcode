import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { SidebarMenu } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { revealItemInDir } from "@tauri-apps/plugin-opener"
import {
  Box,
  ChevronRight,
  Ellipsis,
  FolderOpen,
  FolderX,
  Pencil,
  SquarePen,
} from "lucide-react"
import type { MouseEvent } from "react"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ChatActivity } from "@/components/sidebar/chat-activity"
import { ChatRows } from "@/components/sidebar/chat-rows"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { NavButton } from "@/components/sidebar/nav-item"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useStartChat } from "@/hooks/projects/use-start-chat"
import { useCollapsed } from "@/hooks/use-collapsed"
import { findBusy } from "@/lib/chat/list"
import { projectTab } from "@/lib/chat/tabs"
import { isElsewhere } from "@/lib/host/host"
import { openProjectDialog } from "@/lib/projects/dialog"
import type { ListedProject } from "@/models/project"

const actionClass =
  "size-6 rounded-md text-sidebar-foreground/65 hover:bg-transparent hover:text-sidebar-accent-foreground dark:hover:bg-transparent"

/** How many chats show before "Show more". */
const LIMIT = 3

interface Props {
  project: ListedProject
}

/**
 * A project row with its recent chats nested under it, which its chevron hides
 * (FR-PR-1). A right-click
 * or its button opens every action, and hovering offers a new chat.
 */
export function ProjectItem({ project }: Props) {
  const startChat = useStartChat()
  const { linkClick, keep } = useTabActions()
  const [folder] = project.folders
  const { recentChats } = project
  const collapsed = useCollapsed(project.id)
  const hasChats = recentChats.length > 0
  // What a closed project would hide.
  const busy = findBusy(recentChats)
  const isUnread = recentChats.some((chat) => chat.isUnread)

  return (
    <SidebarRow>
      <Collapsible {...collapsed}>
        <ContextMenu>
          <ContextMenuTrigger className="group/project-row relative pb-0.5">
            <NavButton
              className="pr-16 font-medium group-focus-within/project-row:pr-21 group-hover/project-row:pr-21"
              glyph={<ProjectGlyph icon={project.icon} />}
              icon={Box}
              label={project.name}
              link={{
                to: "/projects/$projectId",
                params: { projectId: project.id },
              }}
              onClick={linkClick(projectTab(project.id))}
              onDoubleClick={() => keep(projectTab(project.id))}
            />
            <div className="absolute top-0 right-1.5 flex h-8 items-center">
              {!collapsed.open && (
                <span className="flex items-center gap-2 pr-1 group-focus-within/project-row:hidden group-hover/project-row:hidden">
                  {busy && <ChatActivity chat={busy} />}
                  {isUnread && <UnreadDot />}
                </span>
              )}
              <div className="hidden group-focus-within/project-row:flex group-hover/project-row:flex">
                <Button
                  aria-label={`Actions for ${project.name}`}
                  className={actionClass}
                  onClick={openMenu}
                  size="icon-xs"
                  title="More"
                  variant="ghost"
                >
                  <Ellipsis />
                </Button>
                <Button
                  aria-label={`New chat in ${project.name}`}
                  className={actionClass}
                  onClick={() => void startChat(folder)}
                  size="icon-xs"
                  title="New chat"
                  variant="ghost"
                >
                  <SquarePen />
                </Button>
              </div>
              {hasChats && (
                <CollapsibleTrigger
                  render={
                    <Button
                      aria-label={`${collapsed.open ? "Hide" : "Show"} the chats of ${project.name}`}
                      className={cn(
                        actionClass,
                        "aria-expanded:bg-transparent"
                      )}
                      size="icon-xs"
                      variant="ghost"
                    />
                  }
                >
                  <ChevronRight
                    className={cn(
                      "transition-[rotate] duration-250 ease-panel motion-reduce:transition-none",
                      collapsed.open && "rotate-90"
                    )}
                  />
                </CollapsibleTrigger>
              )}
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent className="min-w-52" finalFocus="none">
            <ContextMenuItem onSelect={() => void startChat(folder)}>
              <SquarePen />
              New chat
            </ContextMenuItem>
            <ContextMenuItem
              onSelect={() => openProjectDialog({ kind: "edit", project })}
            >
              <Pencil />
              Edit project…
            </ContextMenuItem>
            {folder && !isElsewhere() && (
              <ContextMenuItem onSelect={() => void revealItemInDir(folder)}>
                <FolderOpen />
                Show in folder
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() => openProjectDialog({ kind: "remove", project })}
              variant="destructive"
            >
              <FolderX />
              Remove project…
            </ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
        <CollapsibleContent className="-mr-1 h-(--collapsible-panel-height) overflow-hidden pr-1 transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
          {/* The line comes down from the project's icon. */}
          <SidebarMenu
            aria-label={`${project.name} chats`}
            className="ml-4 w-auto gap-0 border-l border-sidebar-foreground/15 pl-1.5"
          >
            <ChatRows chats={recentChats} limit={LIMIT} />
          </SidebarMenu>
        </CollapsibleContent>
      </Collapsible>
    </SidebarRow>
  )
}

/** Opens the row's own menu from a button, the way a right-click does. */
function openMenu(event: MouseEvent<HTMLElement>): void {
  const { left, bottom } = event.currentTarget.getBoundingClientRect()
  event.currentTarget.dispatchEvent(
    new window.MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: left,
      clientY: bottom,
    })
  )
}
