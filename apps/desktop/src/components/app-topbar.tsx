import { useSidebar } from "@repo/ui/components/sidebar"
import { cn } from "@repo/ui/lib/utils"
import { Search, SquarePen } from "lucide-react"
import type { ReactNode } from "react"

import { ChatTabs } from "@/components/chat-tabs"
import { GithubAvatar } from "@/components/github-avatar"
import { TopbarAction } from "@/components/topbar-action"
import { useNewChat } from "@/hooks/chat/use-new-chat"
import { modifierKey } from "@/lib/platform"

/**
 * Header of the main workspace, level with the traffic lights: the open
 * chats as tabs, then the actions. Its empty space drags the window and
 * double-click zooms it. The left cluster lives in `TopbarNav` so it stays put
 * when the sidebar collapses under it, and the tabs make room for it then.
 */
export function AppTopbar({ workspace }: { workspace?: ReactNode }) {
  const newChat = useNewChat()
  const { state, isMobile } = useSidebar()

  return (
    <header
      data-tauri-drag-region
      className={cn(
        "flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-2 transition-[padding] duration-300 ease-panel select-none motion-reduce:transition-none",
        (state === "collapsed" || isMobile) &&
          "pl-[calc(var(--topbar-nav-width,0px)+0.5rem)]"
      )}
    >
      <ChatTabs />
      <TopbarAction
        className="mr-0.5"
        isLabeled
        label="New chat"
        onClick={newChat}
        shortcut={`${modifierKey}N`}
      >
        <SquarePen data-icon="inline-start" />
      </TopbarAction>
      <TopbarAction label="Search (coming soon)" disabled>
        <Search />
      </TopbarAction>
      {workspace}
      <GithubAvatar />
    </header>
  )
}
