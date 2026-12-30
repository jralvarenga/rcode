import { useSidebar } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { ArrowLeft, ArrowRight, PanelLeft } from "lucide-react"
import { useLayoutEffect, useRef } from "react"

import { LogoMark } from "@/components/logo-mark"
import { TopbarAction } from "@/components/topbar-action"
import { useShortcutLabels } from "@/hooks/shortcuts/use-shortcut"
import { useHistoryNavigation } from "@/hooks/use-history-navigation"
import { isMacTauri } from "@/lib/platform"

/**
 * Logo, sidebar toggle, back and forward, pinned at the top-left of the
 * window. It floats above both panes so it holds still while the sidebar
 * collapses; `pl-20` clears the macOS overlay traffic lights on desktop,
 * while web aligns `LogoMark` (`pl-4`) with the sidebar icons below it.
 */
export function TopbarNav() {
  const { open, toggleSidebar } = useSidebar()
  const { canGoBack, canGoForward, back, forward } = useHistoryNavigation()
  const navRef = useRef<HTMLElement>(null)
  const [sidebarKeys, backKeys, forwardKeys] = useShortcutLabels([
    "sidebar.toggle",
    "history.back",
    "history.forward",
  ])

  // The topbar's tabs make room for it while the sidebar is collapsed.
  useLayoutEffect(() => {
    const nav = navRef.current
    if (!nav) return
    const measure = () =>
      document.documentElement.style.setProperty(
        "--topbar-nav-width",
        `${nav.offsetWidth}px`
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(nav)
    return () => observer.disconnect()
  }, [])

  return (
    <nav
      aria-label="App navigation"
      data-tauri-drag-region
      ref={navRef}
      className={cn(
        "fixed top-0 left-0 z-30 flex h-10 items-center gap-0.5 select-none",
        isMacTauri ? "pl-20" : "pl-4"
      )}
    >
      <LogoMark className="mr-2 text-foreground" />
      <TopbarAction
        label={open ? "Hide sidebar" : "Show sidebar"}
        shortcut={sidebarKeys}
        className="hover:bg-sidebar-accent/60"
        onClick={toggleSidebar}
      >
        <PanelLeft />
      </TopbarAction>
      <TopbarAction
        label="Back"
        shortcut={backKeys}
        className="hover:bg-sidebar-accent/60 max-sm:hidden"
        disabled={!canGoBack}
        onClick={back}
      >
        <ArrowLeft />
      </TopbarAction>
      <TopbarAction
        label="Forward"
        shortcut={forwardKeys}
        className="hover:bg-sidebar-accent/60 max-sm:hidden"
        disabled={!canGoForward}
        onClick={forward}
      >
        <ArrowRight />
      </TopbarAction>
    </nav>
  )
}
