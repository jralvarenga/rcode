import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { Plus, X } from "lucide-react"
import { useRef } from "react"

import { PageIcon } from "@/components/browser/page-icon"
import { TopbarDrag } from "@/components/preview/topbar-drag"
import { TopbarAction } from "@/components/topbar-action"
import { usePreviewPlace } from "@/hooks/browser/use-preview-place"
import { closeBrowserTab, openInNewTab } from "@/lib/browser/engine"
import { type BrowserTab, moveTab, selectTab } from "@/lib/browser/store"
import { pageName } from "@/lib/browser/url"

interface Props {
  chatId: string
  tabs: BrowserTab[]
  current: string | undefined
}

/**
 * The pages a chat has open, over its panel. Dragging one moves it among the
 * others, and dropping it on the topbar opens it in a tab.
 */
export function BrowserTabs({ chatId, tabs, current }: Props) {
  const list = useRef<HTMLUListElement>(null)
  const { showInTab } = usePreviewPlace()

  function reorder(id: string, { x, y }: { x: number; y: number }): void {
    const strip = list.current?.getBoundingClientRect()
    if (!strip || y < strip.top || y > strip.bottom) return
    const at = tabs.findIndex((tab) => tab.id === id)
    tabs.forEach((tab, index) => {
      const bounds = list.current?.children[index]?.getBoundingClientRect()
      if (index === at || !bounds) return
      if (x < bounds.left || x > bounds.right) return
      // Past its middle, or two tabs of different widths would keep trading.
      const middle = bounds.left + bounds.width / 2
      if (index > at ? x > middle : x < middle) moveTab(id, tab.id)
    })
  }

  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5">
      <ul
        aria-label="Browser tabs"
        ref={list}
        className="flex min-w-0 scrollbar-none items-center gap-0.5 overflow-x-auto scroll-fade-x"
      >
        {tabs.map((tab) => {
          const { id, recording, isAgentActing } = tab
          const isCurrent = id === current
          const name = pageName(tab)
          return (
            <li
              className={cn(
                "group/page relative flex h-7 max-w-40 min-w-20 shrink-0 items-center rounded-lg text-xs",
                isCurrent
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
              )}
              key={id}
            >
              <TopbarDrag
                icon={<PageIcon tab={tab} />}
                label={name}
                onDrop={() => showInTab(chatId, { kind: "browser", tabId: id })}
                onMove={(point) => reorder(id, point)}
                onStart={() => selectTab(tab)}
              >
                <button
                  aria-current={isCurrent ? "page" : undefined}
                  className="flex h-full min-w-0 flex-1 cursor-default items-center gap-1.5 rounded-lg pr-7 pl-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  onAuxClick={(event) => {
                    if (event.button === 1) closeBrowserTab(id)
                  }}
                  onClick={() => selectTab(tab)}
                  title={name}
                  type="button"
                >
                  {recording ? (
                    <span
                      aria-label="Recording"
                      className="size-2 shrink-0 rounded-full bg-destructive motion-safe:animate-pulse"
                      role="img"
                    />
                  ) : (
                    <PageIcon tab={tab} />
                  )}
                  <span
                    className={cn("truncate", isAgentActing && "text-link")}
                  >
                    {name}
                  </span>
                </button>
              </TopbarDrag>
              <Button
                aria-label={`Close ${name}`}
                className={cn(
                  "absolute right-1 size-5 rounded-md text-muted-foreground hover:text-foreground focus-visible:opacity-100",
                  !isCurrent && "opacity-0 group-hover/page:opacity-100"
                )}
                onClick={() => closeBrowserTab(id)}
                size="icon-xs"
                variant="ghost"
              >
                <X className="size-3" />
              </Button>
            </li>
          )
        })}
      </ul>
      <TopbarAction label="New page" onClick={() => openInNewTab(chatId)}>
        <Plus />
      </TopbarAction>
    </div>
  )
}
