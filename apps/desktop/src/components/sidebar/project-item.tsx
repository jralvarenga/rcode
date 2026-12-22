import { SidebarMenu } from "@repo/ui/components/sidebar"
import { Box } from "lucide-react"

import { ChatRow } from "@/components/sidebar/chat-row"
import { NavItem } from "@/components/sidebar/nav-item"
import type { Project } from "@/models/project"

interface Props {
  project: Project
}

/**
 * A project row with its recent chats nested under it (FR-PR-1).
 */
export function ProjectItem({ project }: Props) {
  return (
    <>
      <NavItem
        link={{ to: "/projects/$projectId", params: { projectId: project.id } }}
        label={project.name}
        icon={Box}
      />
      {project.recentChats.length > 0 ? (
        <li>
          <SidebarMenu aria-label={`${project.name} chats`} className="gap-0.5">
            {project.recentChats.map((chat) => (
              <ChatRow key={chat.id} chat={chat} />
            ))}
          </SidebarMenu>
        </li>
      ) : null}
    </>
  )
}
