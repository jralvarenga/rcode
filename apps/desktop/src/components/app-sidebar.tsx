import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
} from "@repo/ui/components/sidebar"
import { useState } from "react"
import { ChatRows } from "@/components/sidebar/chat-rows"
import { AppUpdateButton } from "@/components/sidebar/footer/app-update-button"
import { DiskWarning } from "@/components/sidebar/footer/disk-warning"
import { SettingsButton } from "@/components/sidebar/footer/settings-button"
import { UpdatesButton } from "@/components/sidebar/footer/updates-button"
import { UsageButton } from "@/components/sidebar/footer/usage-button"
import { SettledSection } from "@/components/sidebar/settled-section"
import { SidebarNav } from "@/components/sidebar/sidebar-nav"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { SidebarTools } from "@/components/sidebar/sidebar-tools"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useOpenNewChat } from "@/hooks/chat/use-new-chat"
import { useNavFold } from "@/hooks/use-nav-fold"
import { flattenChats, searchChats } from "@/lib/chat/list"
import { useChatStore } from "@/lib/chat/store"
import { useProjectStore } from "@/lib/projects/store"
import type { ChatView } from "@/models/chat"

/** How many chats show before "Show more". */
const LIMIT = 20

/**
 * The window's sidebar: the app's pages, a search with the main actions, and
 * every chat in one list. The settled ones go last, and Settings, usage and
 * updates stay at the bottom.
 * It has no surface of its own; the window's vibrancy (or the body's
 * `bg-sidebar` in a browser) shows through, and the opaque workspace beside
 * it draws the divider.
 */
export function AppSidebar() {
  const lists = useChatList()
  // Showing the lists once they are read keeps old rows from animating in.
  const isListed = useChatStore((state) => state.isListed)
  const saved = useProjectStore((state) => state.projects)
  const openNewChat = useOpenNewChat()
  const [view, setView] = useState<ChatView>("active")
  const [query, setQuery] = useState("")

  const { projects, chats, settled } = lists[view]
  const open = flattenChats({ projects, chats })
  // A search looks in the settled ones too.
  const isSearching = query.trim() !== ""
  const shown = isSearching
    ? searchChats([...open, ...settled], query, saved)
    : open

  // Counted in the active ones, or leaving the archive looks like a start.
  const working = flattenChats(lists.active).filter(
    ({ activity }) => activity === "running"
  )
  const { isFolded, scrollHandlers } = useNavFold(
    isListed ? working.length : undefined
  )

  return (
    <Sidebar className="group-data-[side=left]:border-r-0 [&>[data-slot=sidebar-inner]]:bg-transparent">
      <div data-tauri-drag-region className="h-10 shrink-0" />
      <SidebarNav isFolded={isFolded} />
      <SidebarTools
        onNewChat={() => openNewChat()}
        onQueryChange={setQuery}
        onViewChange={setView}
        query={query}
        view={view}
      />
      {/* The fade is whole after 16px, before a row's text reaches the edge. */}
      <SidebarContent
        className="gap-0 pb-4 [--scroll-fade-reveal:--spacing(4)]"
        {...scrollHandlers}
      >
        {isListed && (
          <>
            <SidebarGroup className="py-0">
              <SidebarMenu aria-label="Chats" className="gap-0">
                <ChatRows
                  chats={shown}
                  empty={
                    <SidebarRow key="empty">
                      <p className="px-2 py-1.5 text-sm text-sidebar-foreground/70">
                        {describeEmpty(isSearching, view)}
                      </p>
                    </SidebarRow>
                  }
                  key={view}
                  limit={LIMIT}
                />
              </SidebarMenu>
            </SidebarGroup>
            {!isSearching && <SettledSection chats={settled} />}
          </>
        )}
      </SidebarContent>
      <SidebarFooter>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <SettingsButton />
            <UsageButton />
          </div>
          <div className="flex items-center gap-1">
            <DiskWarning />
            <UpdatesButton />
            <AppUpdateButton />
          </div>
        </div>
      </SidebarFooter>
    </Sidebar>
  )
}

function describeEmpty(isSearching: boolean, view: ChatView): string {
  if (isSearching) return "No chats match"
  return view === "archived" ? "No archived chats" : "No chats yet"
}
