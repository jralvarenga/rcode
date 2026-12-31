import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
} from "@repo/ui/components/sidebar"
import { AnimatePresence } from "motion/react"
import { useState } from "react"
import { ChatRows } from "@/components/sidebar/chat-rows"
import { ChatSection } from "@/components/sidebar/chat-section"
import { AppUpdateButton } from "@/components/sidebar/footer/app-update-button"
import { DiskWarning } from "@/components/sidebar/footer/disk-warning"
import { OpenComputer } from "@/components/sidebar/footer/open-computer"
import { PageButton } from "@/components/sidebar/footer/page-button"
import { SettingsButton } from "@/components/sidebar/footer/settings-button"
import { UpdatesButton } from "@/components/sidebar/footer/updates-button"
import { UsageButton } from "@/components/sidebar/footer/usage-button"
import { SidebarNav } from "@/components/sidebar/sidebar-nav"
import { SidebarRow } from "@/components/sidebar/sidebar-row"
import { SidebarTools } from "@/components/sidebar/sidebar-tools"
import { SidebarViewMenu } from "@/components/sidebar/sidebar-view-menu"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { useOpenNewChat } from "@/hooks/chat/use-new-chat"
import { useNavFold } from "@/hooks/use-nav-fold"
import { isInGroup } from "@/lib/chat/grouping"
import { useGroupStore } from "@/lib/chat/groups"
import {
  flattenChats,
  groupAtWork,
  orderChats,
  searchChats,
  splitAway,
} from "@/lib/chat/list"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import { useProjectStore } from "@/lib/projects/store"
import { footerEntries } from "@/lib/sidebar-nav"
import type { ChatView } from "@/models/chat"

/** How many chats show before "Show more". */
const LIMIT = 20

/**
 * The window's sidebar (FR-PR-1): the app's pages, a search with the main
 * actions, and the chats, under their projects or in one list where only those
 * at work are, as Settings → Appearance says. The snoozed and settled ones stay
 * in view under it, and Settings, pull requests, issues, usage and updates at
 * the bottom.
 * It has no surface of its own; the window's vibrancy (or the body's
 * `bg-sidebar` in a browser) shows through, and the opaque workspace beside
 * it draws the divider.
 */
export function AppSidebar() {
  const lists = useChatList()
  // Showing the lists once they are read keeps old rows from animating in.
  const isListed = useChatStore((state) => state.isListed)
  const saved = useProjectStore((state) => state.projects)
  const groups = useGroupStore((state) => state.groups)
  const sidebarChats = usePreferences((state) => state.sidebarChats)
  const openNewChat = useOpenNewChat()
  const [view, setView] = useState<ChatView>("active")
  const [query, setQuery] = useState("")

  const open = orderChats(flattenChats(lists[view]))
  const away = [...lists[view].snoozed, ...lists[view].settled]
  // A search looks in the settled ones too.
  const isSearching = query.trim() !== ""
  const shown = isSearching
    ? searchChats([...open, ...away], query, saved)
    : open
  // A search and the archive list chats one by one.
  const isPlain = isSearching || view !== "active"
  const isByProject = !isPlain && sidebarChats === "projects"
  const { chats: listed, groupOf } = groupAtWork(
    shown,
    isPlain || isByProject ? [] : lists.active.projects,
    (chat) => isInGroup(chat, groups)
  )
  const { snoozed, settled } = splitAway(lists[view])

  // Counted in the active ones, or leaving the archive looks like a start.
  const running = flattenChats(lists.active).filter(
    ({ activity }) => activity === "running"
  )
  const { isFolded, scrollHandlers } = useNavFold(
    isListed ? running.length : undefined
  )

  return (
    <Sidebar className="group-data-[side=left]:border-r-0 [&>[data-slot=sidebar-inner]]:bg-transparent">
      <SidebarViewMenu>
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
            <SidebarGroup className="py-0">
              <SidebarMenu aria-label="Chats" className="gap-0">
                <ChatRows
                  chats={listed}
                  empty={
                    <SidebarRow key="empty">
                      <p className="px-2 py-1.5 text-sm text-sidebar-foreground/70">
                        {describeEmpty(isSearching, view)}
                      </p>
                    </SidebarRow>
                  }
                  groups={isPlain ? undefined : groups}
                  groupOf={groupOf}
                  // Changing the setting shows the other list at once.
                  key={`${view}:${sidebarChats}`}
                  limit={LIMIT}
                  projects={isByProject ? lists.active.projects : undefined}
                />
              </SidebarMenu>
            </SidebarGroup>
          )}
        </SidebarContent>
        {/* Under the list instead of in it, so a long one never hides them. */}
        {isListed && !isSearching && (
          <SidebarMenu className="no-scrollbar max-h-2/5 shrink-0 scroll-fade gap-0 overflow-y-auto [--scroll-fade-reveal:--spacing(4)]">
            <AnimatePresence initial={false}>
              {snoozed.length > 0 && (
                <ChatSection
                  chats={snoozed}
                  id="section:snoozed"
                  key="snoozed"
                  label="Snoozed"
                />
              )}
              {settled.length > 0 && (
                <ChatSection
                  chats={settled}
                  id="section:settled"
                  key="settled"
                  label="Settled"
                />
              )}
            </AnimatePresence>
          </SidebarMenu>
        )}
        <SidebarFooter>
          <OpenComputer />
          <div className="flex items-center justify-between gap-1">
            <div className="flex min-w-0 items-center gap-1">
              <SettingsButton />
              {footerEntries.map((entry) => (
                <PageButton entry={entry} key={entry.route.path} />
              ))}
              <UsageButton />
            </div>
            <div className="flex min-w-0 items-center gap-1">
              <DiskWarning />
              <UpdatesButton />
              <AppUpdateButton />
            </div>
          </div>
        </SidebarFooter>
      </SidebarViewMenu>
    </Sidebar>
  )
}

function describeEmpty(isSearching: boolean, view: ChatView): string {
  if (isSearching) return "No chats match"
  return view === "archived" ? "No archived chats" : "No chats yet"
}
