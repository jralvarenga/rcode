import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
} from "@repo/ui/components/sidebar"
import {
  BookOpen,
  Folders,
  GitPullRequest,
  House,
  SquareTerminal,
  Workflow,
} from "lucide-react"

import { ChatsSection } from "@/components/sidebar/chats-section"
import { AppUpdateButton } from "@/components/sidebar/footer/app-update-button"
import { DiskWarning } from "@/components/sidebar/footer/disk-warning"
import { OpenComputer } from "@/components/sidebar/footer/open-computer"
import { SettingsButton } from "@/components/sidebar/footer/settings-button"
import { UpdatesButton } from "@/components/sidebar/footer/updates-button"
import { UsageButton } from "@/components/sidebar/footer/usage-button"
import { NavItem } from "@/components/sidebar/nav-item"
import { ProjectsSection } from "@/components/sidebar/projects-section"
import { RunningTerminals } from "@/components/sidebar/running-terminals"
import { SettledSection } from "@/components/sidebar/settled-section"
import { SnoozedSection } from "@/components/sidebar/snoozed-section"
import { WaitingRuns } from "@/components/sidebar/waiting-runs"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import { DOCS_TAB } from "@/lib/chat/tabs"
import { routes } from "@/lib/routes"

const primaryNav = [
  { route: routes.home, icon: House, iconClassName: "text-nav-new-chat" },
  { route: routes.projects, icon: Folders, iconClassName: "text-nav-projects" },
  {
    route: routes.docs,
    icon: BookOpen,
    iconClassName: "text-nav-docs",
    tab: DOCS_TAB,
  },
  {
    route: routes.pullRequests,
    icon: GitPullRequest,
    iconClassName: "text-nav-prs",
    // A pull request has no row of its own.
    hasPages: true,
  },
  {
    route: routes.workflows,
    icon: Workflow,
    iconClassName: "text-nav-workflows",
    hasPages: true,
    trailing: <WaitingRuns />,
  },
  {
    route: routes.terminals,
    icon: SquareTerminal,
    iconClassName: "text-nav-terminals",
    hasPages: true,
    trailing: <RunningTerminals />,
  },
]

/**
 * Full-height project sidebar (FR-PR-1): primary navigation, projects with
 * their recent chats, standalone chats, the settled ones last, and Settings,
 * usage and updates pinned to the bottom.
 * It has no surface of its own; the window's vibrancy (or the body's
 * `bg-sidebar` in a browser) shows through, and the opaque workspace beside
 * it draws the divider.
 */
export function AppSidebar() {
  const { active, archived } = useChatList()
  // Showing the lists once they are read keeps old rows from animating in.
  const isListed = useChatStore((state) => state.isListed)
  const { linkClick, keep } = useTabActions()

  return (
    <Sidebar className="group-data-[side=left]:border-r-0 [&>[data-slot=sidebar-inner]]:bg-transparent">
      <div data-tauri-drag-region className="h-10 shrink-0" />
      {/* The fade is whole after 16px, before a row's text reaches the edge. */}
      <SidebarContent className="gap-0 pt-1 pb-4 [--scroll-fade-reveal:--spacing(4)]">
        <SidebarGroup className="pb-1">
          <SidebarGroupContent>
            <SidebarMenu className="gap-0.5">
              {primaryNav.map(
                ({ route, icon, iconClassName, hasPages, tab, trailing }) => (
                  <NavItem
                    key={route.path}
                    link={{ to: route.path }}
                    onClick={tab ? linkClick(tab) : undefined}
                    onDoubleClick={tab ? () => keep(tab) : undefined}
                    label={route.title}
                    icon={icon}
                    iconClassName={iconClassName}
                    hasPages={hasPages}
                    trailing={trailing}
                  />
                )
              )}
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
            {/* Both sit at the bottom, what comes back first above. */}
            <div className="mt-auto">
              <SnoozedSection chats={active.snoozed} />
              <SettledSection chats={active.settled} />
            </div>
          </>
        )}
      </SidebarContent>
      <SidebarFooter>
        <OpenComputer />
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <SettingsButton />
            <UsageButton />
          </div>
          <div className="flex items-center gap-1">
            <DiskWarning />
            <UpdatesButton />
            <AppUpdateButton />
          </div>
        </div>
      </SidebarFooter>
    </Sidebar>
  )
}
