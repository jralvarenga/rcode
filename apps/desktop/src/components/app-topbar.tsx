import { useSidebar } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { Search } from "lucide-react"
import type { ReactNode } from "react"

import { ChatTabs } from "@/components/chat-tabs"
import { GithubAvatar } from "@/components/github-avatar"
import { TopbarAction } from "@/components/topbar-action"

interface Props {
  /** Shows and hides the page's terminal. */
  terminal?: ReactNode
  /** Opens the chat's workspace details. */
  workspace?: ReactNode
  devices?: ReactNode
  browser?: ReactNode
}

/**
 * Header of the main workspace, level with the traffic lights: the open
 * tabs with New chat (+) after them, then the actions. Its empty space drags the window and
 * double-click zooms it. The left cluster lives in `TopbarNav` so it stays put
 * when the sidebar collapses under it, and the tabs make room for it then.
 */
export function AppTopbar({ terminal, workspace, devices, browser }: Props) {
  const { state, isMobile } = useSidebar()

  return (
    <header
      data-tauri-drag-region
      // Where a page or the devices are dropped to open in a tab.
      data-topbar
      className={cn(
        "flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-2 transition-[padding] duration-300 ease-panel select-none motion-reduce:transition-none",
        (state === "collapsed" || isMobile) &&
          "pl-[calc(var(--topbar-nav-width,0px)+0.5rem)]"
      )}
    >
      <ChatTabs />
      <TopbarAction label="Search (coming soon)" disabled>
        <Search />
      </TopbarAction>
      {terminal}
      {workspace}
      {browser}
      {devices}
      <GithubAvatar />
    </header>
  )
}
