import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
} from "@repo/ui/components/sidebar"
import { BookOpen, Folders, GitPullRequest, Plus, Settings } from "lucide-react"

import { ChatsSection } from "@/components/sidebar/chats-section"
import { NavItem } from "@/components/sidebar/nav-item"
import { ProjectsSection } from "@/components/sidebar/projects-section"
import { routes } from "@/lib/routes"
import type { Chat } from "@/models/chat"
import type { Project } from "@/models/project"

const primaryNav = [
  { route: routes.newChat, icon: Plus, iconClassName: "text-nav-new-chat" },
  { route: routes.projects, icon: Folders, iconClassName: "text-nav-projects" },
  { route: routes.docs, icon: BookOpen, iconClassName: "text-nav-docs" },
  {
    route: routes.pullRequests,
    icon: GitPullRequest,
    iconClassName: "text-nav-prs",
  },
]

const projects: Project[] = []
const chats: Chat[] = []

/**
 * Full-height project sidebar (FR-PR-1): primary navigation, projects with
 * their recent chats, standalone chats, and settings pinned to the bottom.
 * It has no surface of its own; the window's vibrancy (or the body's
 * `bg-sidebar` in a browser) shows through, and the opaque workspace beside
 * it draws the divider.
 */
export function AppSidebar() {
  return (
    <Sidebar className="group-data-[side=left]:border-r-0 [&>[data-slot=sidebar-inner]]:bg-transparent">
      <div data-tauri-drag-region className="h-10 shrink-0" />
      <SidebarContent className="gap-0 mask-b-from-[calc(100%-1.5rem)] pt-1 pb-4">
        <SidebarGroup className="pb-1">
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {primaryNav.map(({ route, icon, iconClassName }) => (
                <NavItem
                  key={route.path}
                  path={route.path}
                  label={route.title}
                  icon={icon}
                  iconClassName={iconClassName}
                />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <ProjectsSection projects={projects} />
        <ChatsSection chats={chats} />
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <NavItem
            path={routes.settings.path}
            label={routes.settings.title}
            icon={Settings}
          />
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}
