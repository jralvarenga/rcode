import { useSidebar } from "@repo/ui/components/sidebar"
import { ArrowLeft, ArrowRight, PanelLeft, Search } from "lucide-react"

import { GithubAvatar } from "@/components/github-avatar"
import { LogoMark } from "@/components/logo-mark"
import { TopbarAction } from "@/components/topbar-action"
import { useNavigationHistory } from "@/contexts/navigation-history"

/**
 * Window topbar under the macOS overlay titlebar. Its empty space drags the
 * window and double-click zooms it; `pl-20` clears the traffic lights.
 */
export function AppTopbar() {
  const { open, toggleSidebar } = useSidebar()
  const { canGoBack, canGoForward, back, forward } = useNavigationHistory()

  return (
    <header
      data-tauri-drag-region
      className="flex h-10 shrink-0 items-center gap-2 bg-background pr-2 pl-20 select-none"
    >
      <div className="flex items-center gap-0.5">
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
      </div>
      <div data-tauri-drag-region className="h-full flex-1" />
      <div className="flex items-center gap-0.5">
        <TopbarAction label="Search (coming soon)" disabled>
          <Search />
        </TopbarAction>
        <GithubAvatar />
      </div>
    </header>
  )
}
