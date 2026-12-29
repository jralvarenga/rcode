import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { Globe } from "lucide-react"
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react"

import { BrowserScreen } from "@/components/browser/browser-screen"
import { BrowserStart } from "@/components/browser/browser-start"
import { BrowserStatus } from "@/components/browser/browser-status"
import { BrowserTabs } from "@/components/browser/browser-tabs"
import { BrowserToolbar } from "@/components/browser/browser-toolbar"
import { openInNewTab, openPage } from "@/lib/browser/engine"
import { usePlayerStore } from "@/lib/browser/player-store"
import {
  type BrowserTab,
  currentTabOf,
  tabsOf,
  useBrowserStore,
} from "@/lib/browser/store"

/** One page with its controls. */
export function BrowserView({
  tab,
  onFloat,
}: {
  tab: BrowserTab
  onFloat: () => void
}) {
  const { id, chatId, url, session, failure } = tab
  const status = useBrowserStore((state) => state.status)
  const floating = usePlayerStore(({ open }) => open[chatId])
  const address = useRef<HTMLInputElement>(null)
  const screen = useRef<HTMLTextAreaElement>(null)
  const [isPicking, setPicking] = useState(false)
  const isBlank = url === "about:blank"

  // A tab from before a restart, or whose browser ended, opens again here.
  useEffect(() => {
    if (session || failure || isBlank) return
    // The tab says so when it can't.
    openPage(id).catch(() => undefined)
  }, [id, session, failure, isBlank])

  useEffect(() => {
    if (isBlank) address.current?.focus()
  }, [isBlank])

  const focusAddress = useCallback(() => address.current?.focus(), [])
  const stopPicking = useCallback(() => {
    setPicking(false)
    screen.current?.focus()
  }, [])

  return (
    <section
      aria-label="Browser"
      className="@container/browser flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <BrowserToolbar
        address={address}
        isFloating={floating?.kind === "browser" && floating.tabId === id}
        isPicking={isPicking}
        onFloat={onFloat}
        onPick={setPicking}
        tab={tab}
      />
      {isBlank && !failure ? (
        <BrowserStart tabId={id} />
      ) : (
        <div className="relative flex min-h-0 flex-1">
          <BrowserScreen
            isPicking={isPicking}
            onFocusAddress={focusAddress}
            onPicked={stopPicking}
            screen={screen}
            tab={tab}
          />
          <BrowserStatus status={status} tab={tab} />
        </div>
      )}
    </section>
  )
}

/** A chat's browser, in its panel: its pages, and the one that is open. */
export function BrowserPanel({
  chatId,
  actions,
  onFloat,
}: {
  chatId: string
  actions: (tab: BrowserTab | undefined) => ReactNode
  onFloat: (tabId: string) => void
}) {
  const tabs = useBrowserStore((state) => state.tabs)
  const current = useBrowserStore((state) => state.current)
  const tab = currentTabOf({ tabs, current }, chatId)

  return (
    <div className="flex size-full min-h-0 min-w-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b px-2">
        <BrowserTabs
          chatId={chatId}
          current={tab?.id}
          tabs={tabsOf({ tabs }, chatId)}
        />
        <div className="flex shrink-0 items-center gap-0.5">{actions(tab)}</div>
      </div>
      {tab ? (
        <BrowserView key={tab.id} onFloat={() => onFloat(tab.id)} tab={tab} />
      ) : (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Globe />
            </EmptyMedia>
            <EmptyTitle>No pages open</EmptyTitle>
            <EmptyDescription>
              Pages you or the agent open for this chat show here.
            </EmptyDescription>
          </EmptyHeader>
          <Button
            onClick={() => openInNewTab(chatId)}
            size="sm"
            variant="outline"
          >
            Open a page
          </Button>
        </Empty>
      )}
    </div>
  )
}
