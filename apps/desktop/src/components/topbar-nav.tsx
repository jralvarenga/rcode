import { useSidebar } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { isTauri } from "@tauri-apps/api/core"
import { ArrowLeft, ArrowRight, PanelLeft } from "lucide-react"

import { LogoMark } from "@/components/logo-mark"
import { TopbarAction } from "@/components/topbar-action"
import { useHistoryNavigation } from "@/hooks/use-history-navigation"

const hasMacTrafficLights = isTauri() && /Mac/i.test(navigator.userAgent)

/**
 * Logo, sidebar toggle, back and forward, pinned at the top-left of the
 * window. It floats above both panes so it holds still while the sidebar
 * collapses; `pl-20` clears the macOS overlay traffic lights on desktop,
 * while web aligns `LogoMark` (`pl-4`) with the sidebar icons below it.
 */
export function TopbarNav() {
  const { open, toggleSidebar } = useSidebar()
  const { canGoBack, canGoForward, back, forward } = useHistoryNavigation()

  return (
    <nav
      aria-label="Window"
      data-tauri-drag-region="deep"
      className={cn(
        "fixed top-0 left-0 z-30 flex h-10 items-center gap-0.5 select-none",
        hasMacTrafficLights ? "pl-20" : "pl-4"
      )}
    >
      <LogoMark className="mr-2 text-foreground" />
      <TopbarAction
        label={open ? "Hide sidebar" : "Show sidebar"}
        shortcut="⌘B"
        onClick={toggleSidebar}
      >
        <PanelLeft />
      </TopbarAction>
      <TopbarAction
        label="Back"
        shortcut="⌘["
        disabled={!canGoBack}
        onClick={back}
      >
        <ArrowLeft />
      </TopbarAction>
      <TopbarAction
        label="Forward"
        shortcut="⌘]"
        disabled={!canGoForward}
        onClick={forward}
      >
        <ArrowRight />
      </TopbarAction>
    </nav>
  )
}
