import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarSeparator,
} from "@repo/ui/components/sidebar"
import {
  BookOpen,
  Folders,
  GitPullRequest,
  House,
  Settings,
} from "lucide-react"

import { ChatsSection } from "@/components/sidebar/chats-section"
import { NavItem } from "@/components/sidebar/nav-item"
import { ProjectsSection } from "@/components/sidebar/projects-section"
import { routes } from "@/lib/routes"
import type { Chat } from "@/models/chat"
import type { Project } from "@/models/project"

const primaryNav = [
  { route: routes.home, icon: House, iconClassName: "text-nav-home" },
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
 * Floating project sidebar (FR-PR-1): primary navigation, projects with their
 * recent chats, standalone chats, and settings pinned to the bottom. It floats
 * below the topbar so the topbar spans the whole window.
 */
export function AppSidebar() {
  return (
    <Sidebar
      variant="floating"
      className="top-10 h-auto [&>[data-slot=sidebar-inner][data-sidebar=sidebar]]:rounded-xl"
    >
      <SidebarContent className="gap-1 pt-1">
        <SidebarGroup>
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
      <SidebarSeparator className="mx-3 data-horizontal:w-auto" />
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
