import { SidebarInset, SidebarProvider } from "@repo/ui/components/sidebar"
import type { CSSProperties } from "react"

import { AppSidebar } from "@/components/app-sidebar"
import { AppTopbar } from "@/components/app-topbar"
import { RoutePlaceholder } from "@/components/route-placeholder"
import { NavigationHistoryProvider } from "@/contexts/navigation-history"

export function App() {
  return (
    <NavigationHistoryProvider>
      <SidebarProvider
        className="h-svh flex-col overflow-hidden"
        style={{ "--sidebar-width": "15rem" } as CSSProperties}
      >
        <AppTopbar />
        <div className="flex min-h-0 flex-1">
          <AppSidebar />
          <SidebarInset className="overflow-auto p-6">
            <RoutePlaceholder />
          </SidebarInset>
        </div>
      </SidebarProvider>
    </NavigationHistoryProvider>
  )
}
