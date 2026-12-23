import { cn } from "@repo/ui/lib/utils"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { type CSSProperties, useEffect, useRef, useState } from "react"

import { PullRequestList } from "@/components/pull-requests/pull-request-list"
import {
  NoPullRequest,
  PullRequestView,
} from "@/components/pull-requests/pull-request-view"
import { usePullRequestInbox } from "@/hooks/pull-requests/use-pull-request-inbox"
import { usePanelResize } from "@/hooks/use-panel-resize"
import { inboxSections } from "@/lib/pull-requests/inbox"
import type { PullRequestTab } from "@/routes/pull-requests"

const listSize = {
  storageKey: "pull-request-list-width",
  min: 224,
  default: 256,
  max: 480,
}

/**
 * Pull requests: a list of the ones that matter to the person beside the one
 * they read. A narrow window shows one at a time.
 */
export function PullRequestsPage() {
  const { pr, tab } = useSearch({ from: "/pull-requests" })
  const navigate = useNavigate({ from: "/pull-requests" })
  const inbox = usePullRequestInbox()
  // One choice for both tabs: only the toolbar's button shows or hides the list.
  const [isListShown, setListShown] = useState(true)
  const pageRef = useRef<HTMLDivElement>(null)
  const { width, handleProps } = usePanelResize(pageRef, listSize)
  const isFocused = Boolean(pr) && !isListShown

  const select = (url: string | undefined) =>
    void navigate({
      search: (search) => ({ ...search, pr: url, tab: undefined }),
    })
  const changeTab = (next: PullRequestTab) =>
    void navigate({
      search: (search) => ({
        ...search,
        tab: next === "overview" ? undefined : next,
      }),
      replace: true,
    })

  // j and k move through the list, like a mail app.
  const urls = inbox.data
    ? inboxSections(inbox.data).flatMap(({ rows }) =>
        rows.map(({ url }) => url)
      )
    : []
  const order = urls.join("\n")
  useEffect(() => {
    const list = order ? order.split("\n") : []
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, [contenteditable=true]")) return
      if (event.key !== "j" && event.key !== "k") return
      const index = pr ? list.indexOf(pr) : -1
      const next = list[event.key === "j" ? index + 1 : Math.max(0, index - 1)]
      if (!next) return
      event.preventDefault()
      void navigate({
        search: (search) => ({ ...search, pr: next, tab: search.tab }),
      })
      document
        .querySelector(`[data-pull-request="${CSS.escape(next)}"]`)
        ?.scrollIntoView({ block: "nearest" })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [order, pr, navigate])

  return (
    <div
      className="group/page @container flex min-h-0 flex-1 data-resizing:cursor-col-resize data-resizing:select-none"
      ref={pageRef}
      style={{ "--panel-width": `${width}px` } as CSSProperties}
    >
      <aside
        className={cn(
          "min-h-0 w-full flex-col overflow-hidden transition-[width,opacity,border-color] duration-300 ease-panel group-data-resizing/page:transition-none motion-reduce:transition-none @[880px]:flex @[880px]:shrink-0 @[880px]:border-r",
          pr ? "hidden" : "flex",
          isFocused
            ? "@[880px]:w-0 @[880px]:border-transparent @[880px]:opacity-0"
            : "@[880px]:w-(--panel-width) @[880px]:border-border/60"
        )}
        inert={isFocused}
      >
        <div className="flex min-h-0 w-full flex-1 flex-col @[880px]:w-(--panel-width)">
          {isTauri() ? (
            <PullRequestList
              error={inbox.error}
              inbox={inbox.data}
              isFetching={inbox.isFetching}
              isPending={inbox.isPending}
              onRefresh={() => void inbox.refetch()}
              onSelect={select}
              selected={pr}
            />
          ) : (
            <p className="p-4 text-sm text-muted-foreground">
              Pull requests are available in the desktop app.
            </p>
          )}
        </div>
      </aside>
      {isFocused ? null : (
        // biome-ignore lint/a11y/useSemanticElements: an `hr` can't be a control
        <div
          {...handleProps}
          aria-label="Resize the list"
          aria-orientation="vertical"
          role="separator"
          className="relative z-10 -mx-1 hidden w-2 shrink-0 cursor-col-resize touch-none outline-hidden select-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:transition-colors hover:after:bg-border focus-visible:after:bg-ring motion-reduce:after:transition-none @[880px]:block"
        />
      )}
      <main
        className={cn(
          "min-h-0 min-w-0 flex-1 flex-col",
          pr ? "flex" : "hidden @[880px]:flex"
        )}
      >
        {pr ? (
          <PullRequestView
            isListShown={!isFocused}
            key={pr}
            onBack={() => select(undefined)}
            onOpen={(url) => select(url)}
            onToggleList={() => setListShown((shown) => !shown)}
            onTab={changeTab}
            tab={tab ?? "overview"}
            url={pr}
          />
        ) : (
          <NoPullRequest />
        )}
      </main>
    </div>
  )
}
