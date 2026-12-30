import {
  ContextMenu,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { SidebarMenuButton } from "@repo/ui/components/sidebar"
import { Link } from "@tanstack/react-router"

import { ProjectGlyph } from "@/components/projects/project-glyph"
import { ProjectMenu } from "@/components/projects/project-menu"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { projectTab } from "@/lib/chat/tabs"
import type { ListedProject } from "@/models/project"

interface Props {
  project: ListedProject
  /** How many of its chats are at work. */
  count: number
}

/** The project over its chats at work, which opens its page. */
export function ProjectHeading({ project, count }: Props) {
  const { linkClick, keep } = useTabActions()
  const { id, name, icon } = project
  return (
    <SidebarRow>
      <ContextMenu>
        <ContextMenuTrigger className="block pb-0.5">
          <SidebarMenuButton
            className="rounded-lg font-medium transition-colors duration-100 hover:bg-sidebar-accent/60 motion-reduce:transition-none"
            render={
              <Link
                draggable={false}
                onClick={linkClick(projectTab(id))}
                onDoubleClick={() => keep(projectTab(id))}
                params={{ projectId: id }}
                to="/projects/$projectId"
              />
            }
          >
            <ProjectGlyph icon={icon} />
            <span className="min-w-0 truncate">{name}</span>
            <span className="font-mono text-xs font-normal text-sidebar-foreground/65 tabular-nums">
              <span className="sr-only">Chats at work: </span>
              {count}
            </span>
          </SidebarMenuButton>
        </ContextMenuTrigger>
        <ProjectMenu project={project} />
      </ContextMenu>
    </SidebarRow>
  )
}
