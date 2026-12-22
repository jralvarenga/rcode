import { SidebarInset, SidebarProvider } from "@repo/ui/components/sidebar"
import { createRootRoute, Outlet } from "@tanstack/react-router"
import type { CSSProperties } from "react"
import { z } from "zod"

import { AppSidebar } from "@/components/app-sidebar"
import { AppTopbar } from "@/components/app-topbar"
import { ProjectDialogs } from "@/components/projects/project-dialog"
import { SettingsDialog } from "@/components/settings/settings-dialog"
import { TopbarNav } from "@/components/topbar-nav"
import { useAccountTaskEvents } from "@/hooks/accounts/use-account-tasks"
import { useAgentTaskEvents } from "@/hooks/agents/use-agent-tasks"
import { useBlockFileDrops } from "@/hooks/use-block-file-drops"
import { useBlockPageMenu } from "@/hooks/use-block-page-menu"
import { settingsSectionIds } from "@/lib/settings/sections"

export const Route = createRootRoute({
  // `?settings=<section>` shows Settings over any page.
  validateSearch: z.object({
    settings: z.enum(settingsSectionIds).optional().catch(undefined),
  }),
  component: RootLayout,
})

/** The window: sidebar, topbar, the current page and Settings over them. */
function RootLayout() {
  useAgentTaskEvents()
  useAccountTaskEvents()
  useBlockFileDrops()
  useBlockPageMenu()

  return (
    <SidebarProvider
      className="h-svh overflow-hidden"
      style={{ "--sidebar-width": "15rem" } as CSSProperties}
    >
      <TopbarNav />
      <AppSidebar />
      <SidebarInset className="z-20 min-w-0 overflow-hidden border-sidebar-border transition-[border-color] duration-300 ease-panel motion-reduce:transition-none md:border-l md:peer-data-[state=collapsed]:border-transparent">
        <AppTopbar />
        <Outlet />
      </SidebarInset>
      <SettingsDialog />
      <ProjectDialogs />
    </SidebarProvider>
  )
}
