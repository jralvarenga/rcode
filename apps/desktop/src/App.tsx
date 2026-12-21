import { SidebarInset, SidebarProvider } from "@repo/ui/components/sidebar"
import { type CSSProperties, useEffect } from "react"

import { AppSidebar } from "@/components/app-sidebar"
import { AppTopbar } from "@/components/app-topbar"
import { RouteView } from "@/components/route-view"
import { NavigationHistoryProvider } from "@/contexts/navigation-history"

export function App() {
  useEffect(() => {
    function preventFileNavigation(event: DragEvent) {
      if (event.dataTransfer?.types.includes("Files")) {
        event.preventDefault()
      }
    }

    window.addEventListener("dragover", preventFileNavigation)
    window.addEventListener("drop", preventFileNavigation)
    return () => {
      window.removeEventListener("dragover", preventFileNavigation)
      window.removeEventListener("drop", preventFileNavigation)
    }
  }, [])

  return (
    <NavigationHistoryProvider>
      <SidebarProvider
        className="h-svh flex-col overflow-hidden"
        style={{ "--sidebar-width": "15rem" } as CSSProperties}
      >
        <AppTopbar />
        <div className="flex min-h-0 flex-1">
          <AppSidebar />
          <SidebarInset className="min-w-0 overflow-hidden">
            <RouteView />
          </SidebarInset>
        </div>
      </SidebarProvider>
    </NavigationHistoryProvider>
  )
}
