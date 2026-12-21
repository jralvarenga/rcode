import { SidebarInset, SidebarProvider } from "@repo/ui/components/sidebar"
import { type CSSProperties, useEffect } from "react"

import { AppSidebar } from "@/components/app-sidebar"
import { AppTopbar } from "@/components/app-topbar"
import { RouteView } from "@/components/route-view"
import { TopbarNav } from "@/components/topbar-nav"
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
        className="h-svh overflow-hidden"
        style={{ "--sidebar-width": "15rem" } as CSSProperties}
      >
        <AppSidebar />
        <SidebarInset className="z-20 min-w-0 overflow-hidden border-l border-sidebar-border transition-[border-color] duration-300 ease-panel peer-data-[state=collapsed]:border-transparent motion-reduce:transition-none">
          <AppTopbar />
          <RouteView />
        </SidebarInset>
        <TopbarNav />
      </SidebarProvider>
    </NavigationHistoryProvider>
  )
}
