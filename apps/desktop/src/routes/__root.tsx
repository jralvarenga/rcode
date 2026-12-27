import { SidebarInset, SidebarProvider } from "@repo/ui/components/sidebar"
import { createRootRoute, Outlet } from "@tanstack/react-router"
import { type CSSProperties, useRef } from "react"
import { z } from "zod"

import { AppSidebar } from "@/components/app-sidebar"
import { WorkspaceFrame } from "@/components/chat/workspace-frame"
import { ProjectDialogs } from "@/components/projects/project-dialog"
import { LinkPullRequestDialog } from "@/components/pull-requests/link-pull-request-dialog"
import { WindowError } from "@/components/route-error"
import { SettingsDialog } from "@/components/settings/settings-dialog"
import { ResizeHandle } from "@/components/sidebar/resize-handle"
import { TopbarNav } from "@/components/topbar-nav"
import { UsageDialog } from "@/components/usage/usage-dialog"
import { useAccountTaskEvents } from "@/hooks/accounts/use-account-tasks"
import { useAgentTaskEvents } from "@/hooks/agents/use-agent-tasks"
import { useAutoSettle } from "@/hooks/chat/use-auto-settle"
import { useChatErrorToasts } from "@/hooks/chat/use-chat-error-toasts"
import { useChatTabs } from "@/hooks/chat/use-chat-tabs"
import { useConflictMessages } from "@/hooks/chat/use-conflict-messages"
import { useLimitResets } from "@/hooks/chat/use-limit-resets"
import { usePreloadInbox } from "@/hooks/pull-requests/use-preload"
import { useBlockFileDrops } from "@/hooks/use-block-file-drops"
import { useBlockPageMenu } from "@/hooks/use-block-page-menu"
import { useSidebarResize } from "@/hooks/use-sidebar-resize"
import { useWorktreeCleanup } from "@/hooks/worktrees/use-worktree-cleanup"
import { settingsSectionIds } from "@/lib/settings/sections"

export const Route = createRootRoute({
  // Settings and Usage open over the current page.
  validateSearch: z.object({
    settings: z.enum(settingsSectionIds).optional().catch(undefined),
    usage: z
      .union([z.literal(true), z.literal("")])
      .transform(() => true as const)
      .optional()
      .catch(undefined),
  }),
  component: RootLayout,
  errorComponent: WindowError,
})

/** The window: sidebar, topbar, the current page and its dialogs. */
function RootLayout() {
  useAgentTaskEvents()
  useAccountTaskEvents()
  useChatTabs()
  useAutoSettle()
  useWorktreeCleanup()
  useConflictMessages()
  useLimitResets()
  useChatErrorToasts()
  usePreloadInbox()
  useBlockFileDrops()
  useBlockPageMenu()
  const layoutRef = useRef<HTMLDivElement>(null)
  const { width, handlers } = useSidebarResize(layoutRef)

  return (
    <SidebarProvider
      ref={layoutRef}
      // While resizing, the panes follow the pointer without easing.
      className="h-svh overflow-hidden data-resizing:cursor-col-resize data-resizing:select-none data-resizing:**:cursor-col-resize! data-resizing:**:data-[slot=sidebar-container]:transition-none data-resizing:**:data-[slot=sidebar-gap]:transition-none"
      style={{ "--sidebar-width": `${width}px` } as CSSProperties}
    >
      <TopbarNav />
      <AppSidebar />
      <SidebarInset className="z-20 min-w-0 overflow-hidden border-sidebar-border transition-[border-color] duration-300 ease-panel motion-reduce:transition-none md:border-l md:peer-data-[state=collapsed]:border-transparent">
        <WorkspaceFrame>
          <Outlet />
        </WorkspaceFrame>
      </SidebarInset>
      <ResizeHandle width={width} handlers={handlers} />
      <SettingsDialog />
      <UsageDialog />
      <ProjectDialogs />
      <LinkPullRequestDialog />
    </SidebarProvider>
  )
}
