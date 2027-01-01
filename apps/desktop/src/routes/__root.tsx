import { SidebarInset, SidebarProvider } from "@repo/ui/components/sidebar"
import { createRootRoute, Outlet, useRouter } from "@tanstack/react-router"
import { type CSSProperties, useEffect, useRef } from "react"
import { z } from "zod"

import { AppSidebar } from "@/components/app-sidebar"
import { MoveProjectDialog } from "@/components/chat/move-project-dialog"
import { SnoozeDialog } from "@/components/chat/snooze-dialog"
import { WindowCapturePicker } from "@/components/chat/window-capture-picker"
import { WorkspaceFrame } from "@/components/chat/workspace-frame"
import { ChatWindowsHost } from "@/components/chat-windows/chat-windows-host"
import { MoveChatDialog } from "@/components/computers/move-chat-dialog"
import { ShareDialog } from "@/components/guests/share-dialog"
import { FolderDialog } from "@/components/host/folder-dialog"
import { HostNotice } from "@/components/host/host-notice"
import { LinkIssueDialog } from "@/components/issues/link-issue-dialog"
import { PictureViewer } from "@/components/pictures/picture-viewer"
import { ProjectDialogs } from "@/components/projects/project-dialog"
import { LinkPullRequestDialog } from "@/components/pull-requests/link-pull-request-dialog"
import { StackActionsDialog } from "@/components/pull-requests/stack-actions-dialog"
import { WindowError } from "@/components/route-error"
import { GroupDialog } from "@/components/sidebar/group-dialog"
import { ResizeHandle } from "@/components/sidebar/resize-handle"
import { TopbarNav } from "@/components/topbar-nav"
import { useAccountTaskEvents } from "@/hooks/accounts/use-account-tasks"
import { useAccountChanges } from "@/hooks/agents/use-account-changes"
import { useAgentTaskEvents } from "@/hooks/agents/use-agent-tasks"
import { useChatErrorToasts } from "@/hooks/chat/use-chat-error-toasts"
import { useChatTabs } from "@/hooks/chat/use-chat-tabs"
import { useHostNotice } from "@/hooks/host/use-host-notice"
import { useSignInToasts } from "@/hooks/outside/use-sign-in-toasts"
import { usePaletteShortcut } from "@/hooks/palette/use-palette-shortcut"
import { usePreloadInbox } from "@/hooks/pull-requests/use-preload"
import { useUsageDialog } from "@/hooks/usage/use-usage-dialog"
import { useBlockFileDrops } from "@/hooks/use-block-file-drops"
import { useBlockPageMenu } from "@/hooks/use-block-page-menu"
import { useLazyPart } from "@/hooks/use-lazy-part"
import { useSettings } from "@/hooks/use-settings"
import { useSidebarResize } from "@/hooks/use-sidebar-resize"
import { whenIdle } from "@/lib/lazy-part"
import { usePalette } from "@/lib/palette/store"
import { settingsSectionIds } from "@/lib/settings/sections"
import { matchesShortcut } from "@/lib/shortcuts/store"
import {
  mainCaptureChat,
  startWindowCapture,
} from "@/lib/window-capture/capture"
import { palettePart, settingsPart, usagePart } from "@/lib/window-parts"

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

/** The window, or why it can't show the chats. */
function RootLayout() {
  return useHostNotice() ? <HostNotice /> : <WindowLayout />
}

/** Sidebar, topbar, the current page and its dialogs. */
/** Whether a key press toggles the sidebar: its shortcut, ⌘B by default. */
function isSidebarKey(event: KeyboardEvent): boolean {
  return matchesShortcut(event, "sidebar.toggle")
}

function WindowLayout() {
  useAgentTaskEvents()
  useAccountChanges()
  useAccountTaskEvents()
  useChatTabs()
  useChatErrorToasts()
  useSignInToasts()
  usePreloadInbox()
  useBlockFileDrops()
  useBlockPageMenu()
  const router = useRouter()
  useEffect(() => startWindowCapture(() => mainCaptureChat(router)), [router])
  // Pages load apart from the start, and all of them once the window is idle,
  // so the first visit to one doesn't wait. One that fails loads again then.
  useEffect(
    () =>
      whenIdle(() => {
        for (const route of Object.values(router.routesById)) {
          void router.loadRouteChunk(route)?.catch(() => undefined)
        }
      }),
    [router]
  )
  const layoutRef = useRef<HTMLDivElement>(null)
  const { width, handlers } = useSidebarResize(layoutRef)
  usePaletteShortcut()
  // Loaded apart, and mounted closed once loaded, so they open without a flash.
  const CommandPalette = useLazyPart(palettePart, {
    isWanted: usePalette((state) => state.isOpen),
    errorTitle: "Couldn’t open the command palette",
  })
  const SettingsDialog = useLazyPart(settingsPart, {
    isWanted: useSettings().section !== undefined,
    errorTitle: "Couldn’t open Settings",
  })
  const UsageDialog = useLazyPart(usagePart, {
    isWanted: useUsageDialog().isOpen,
    errorTitle: "Couldn’t open Usage",
  })

  return (
    <SidebarProvider
      ref={layoutRef}
      // While resizing, the panes follow the pointer without easing.
      className="h-svh overflow-hidden data-resizing:cursor-col-resize data-resizing:select-none data-resizing:**:cursor-col-resize! data-resizing:**:data-[slot=sidebar-container]:transition-none data-resizing:**:data-[slot=sidebar-gap]:transition-none"
      style={{ "--sidebar-width": `${width}px` } as CSSProperties}
      isToggleKey={isSidebarKey}
    >
      <TopbarNav />
      <AppSidebar />
      <SidebarInset className="z-20 min-w-0 overflow-hidden border-sidebar-border transition-[border-color] duration-300 ease-panel motion-reduce:transition-none md:border-l md:peer-data-[state=collapsed]:border-transparent">
        <WorkspaceFrame>
          <Outlet />
        </WorkspaceFrame>
      </SidebarInset>
      <ResizeHandle width={width} handlers={handlers} />
      {CommandPalette && <CommandPalette />}
      <WindowCapturePicker />
      {SettingsDialog && <SettingsDialog />}
      {UsageDialog && <UsageDialog />}
      <ProjectDialogs />
      <FolderDialog />
      <PictureViewer />
      <LinkPullRequestDialog />
      <StackActionsDialog />
      <LinkIssueDialog />
      <SnoozeDialog />
      <MoveChatDialog />
      <MoveProjectDialog />
      <GroupDialog />
      <ChatWindowsHost />
      <ShareDialog />
    </SidebarProvider>
  )
}
