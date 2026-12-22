import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
} from "@repo/ui/components/sidebar"
import { BookOpen, Folders, GitPullRequest, Plus } from "lucide-react"

import { ChatsSection } from "@/components/sidebar/chats-section"
import { NavItem } from "@/components/sidebar/nav-item"
import { ProjectsSection } from "@/components/sidebar/projects-section"
import { SettingsItem } from "@/components/sidebar/settings-item"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { startNewChat } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { routes } from "@/lib/routes"

const primaryNav = [
  {
    route: routes.newChat,
    icon: Plus,
    iconClassName: "text-nav-new-chat",
    onClick: startNewChat,
  },
  { route: routes.projects, icon: Folders, iconClassName: "text-nav-projects" },
  { route: routes.docs, icon: BookOpen, iconClassName: "text-nav-docs" },
  {
    route: routes.pullRequests,
    icon: GitPullRequest,
    iconClassName: "text-nav-prs",
  },
]

/**
 * Full-height project sidebar (FR-PR-1): primary navigation, projects with
 * their recent chats, standalone chats, and settings pinned to the bottom.
 * It has no surface of its own; the window's vibrancy (or the body's
 * `bg-sidebar` in a browser) shows through, and the opaque workspace beside
 * it draws the divider.
 */
export function AppSidebar() {
  const { active, archived } = useChatList()
  // Showing the lists once they are read keeps old rows from animating in.
  const isListed = useChatStore((state) => state.isListed)
  const historyError = useChatStore((state) => state.historyError)

  return (
    <Sidebar className="group-data-[side=left]:border-r-0 [&>[data-slot=sidebar-inner]]:bg-transparent">
      <div data-tauri-drag-region className="h-10 shrink-0" />
      <SidebarContent className="gap-0 pt-1 pb-4">
        <SidebarGroup className="pb-1">
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {primaryNav.map(({ route, icon, iconClassName, onClick }) => (
                <NavItem
                  key={route.path}
                  link={{ to: route.path }}
                  label={route.title}
                  icon={icon}
                  iconClassName={iconClassName}
                  onClick={onClick}
                />
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {isListed && (
          <>
            <ProjectsSection
              active={active.projects}
              archived={archived.projects}
            />
            <ChatsSection active={active.chats} archived={archived.chats} />
          </>
        )}
      </SidebarContent>
      <SidebarFooter>
        {historyError && (
          <p
            className="px-2 py-1 text-sm wrap-anywhere text-sidebar-foreground/85"
            role="alert"
          >
            Your chats aren’t being saved. {historyError}
          </p>
        )}
        <SidebarMenu>
          <SettingsItem />
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}
