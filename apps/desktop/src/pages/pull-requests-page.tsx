import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { isTauri } from "@tauri-apps/api/core"
import {
  type ReactNode,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { LoadFailed } from "@/components/load-failed"
import { InboxCard } from "@/components/pull-requests/inbox-card"
import { InboxHeader } from "@/components/pull-requests/inbox-header"
import { InboxIndex } from "@/components/pull-requests/inbox-index"
import { useInboxKeys } from "@/hooks/pull-requests/use-inbox-keys"
import { usePreloadRows } from "@/hooks/pull-requests/use-preload"
import { usePullRequestInbox } from "@/hooks/pull-requests/use-pull-request-inbox"
import { useSectionInView } from "@/hooks/pull-requests/use-section-in-view"
import { useNow } from "@/hooks/use-now"
import {
  filterSections,
  type InboxSectionId,
  inboxRepositories,
  inboxSections,
  inboxStackPlaces,
  isInScope,
  readScope,
  type StackPlace,
  scopeId,
} from "@/lib/pull-requests/inbox"
import {
  inboxScroll,
  setSectionOpen,
  useInboxView,
} from "@/lib/pull-requests/inbox-view"

/**
 * The pull requests that matter to the person, over the whole page: a card for
 * each section, with an index of them on the left. Each one opens in a tab.
 */
export function PullRequestsPage() {
  const inbox = usePullRequestInbox()
  const now = new Date(useNow(false))
  const isIndexShown = useInboxView((view) => view.isIndexShown)
  const chosen = useInboxView((view) => view.repository)
  const text = useDeferredValue(useInboxView((view) => view.filter))
  const scrollerRef = useRef<HTMLDivElement>(null)
  // The cards only come in one by one when the list was read just now.
  const [wasRead] = useState(Boolean(inbox.data))

  const all = useMemo(
    () => (inbox.data ? inboxSections(inbox.data) : []),
    [inbox.data]
  )
  const repositories = useMemo(() => inboxRepositories(all), [all])
  const stacks = useMemo(
    () =>
      inbox.data ? inboxStackPlaces(inbox.data) : new Map<string, StackPlace>(),
    [inbox.data]
  )
  // One without pull requests anymore would leave the page empty.
  const scope =
    chosen &&
    repositories.some((id) => {
      const { host, name } = readScope(id)
      return isInScope({ host, repository: name }, chosen)
    })
      ? chosen
      : undefined
  const hosts = new Set(inbox.accounts.map(({ host }) => host))
  // Repository names repeat across hosts, so the host shows once there are two.
  const showsHost = hosts.size > 1
  const logins = inbox.accounts.flatMap(({ host, login }) =>
    login ? [scopeId(host, login)] : []
  )
  const sections = useMemo(
    () => filterSections(all, { scope, text }),
    [all, scope, text]
  )
  const isFiltered = Boolean(text.trim())
  const isNothing =
    isFiltered && sections.every(({ rows }) => rows.length === 0)
  const isEmpty =
    inbox.data !== undefined && all.every(({ rows }) => rows.length === 0)
  const hasList = sections.length > 0 && !isNothing && !isEmpty

  const { active, goTo } = useSectionInView(scrollerRef, hasList)
  useInboxKeys(scrollerRef)
  usePreloadRows(all, inbox.isFetching)

  // Coming back from a pull request shows the list where it was left.
  useLayoutEffect(() => {
    if (hasList && scrollerRef.current) {
      scrollerRef.current.scrollTop = inboxScroll.top
    }
  }, [hasList])

  function select(id: InboxSectionId): void {
    setSectionOpen(id, true)
    goTo(id)
  }

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <InboxHeader
        isFetching={inbox.isFetching}
        onRefresh={() => void inbox.refetch()}
        logins={logins}
        repositories={repositories}
        scope={scope}
        showsHost={showsHost}
      />
      <div
        className="min-h-0 flex-1 scroll-fade overflow-y-auto"
        onScroll={(event) => {
          if (hasList) inboxScroll.top = event.currentTarget.scrollTop
        }}
        ref={scrollerRef}
      >
        {!isTauri() ? (
          <Message>Pull requests are available in the desktop app.</Message>
        ) : !inbox.isPending && !inbox.accounts.length ? (
          <Message>
            Connect GitHub, GitLab, Bitbucket, Origin or Azure DevOps in
            Settings → Accounts to see pull requests.
          </Message>
        ) : inbox.hasFailed && !inbox.data ? (
          <LoadFailed
            className="px-6 py-4"
            refetch={inbox.refetch}
            title="Couldn’t read your pull requests"
          >
            Your pull requests aren’t available right now.
          </LoadFailed>
        ) : inbox.isPending ? (
          <InboxSkeleton isIndexShown={isIndexShown} />
        ) : isEmpty ? (
          <Message>
            No pull requests wait for you. Connect more of GitHub, GitLab,
            Bitbucket, Origin and Azure DevOps in Settings → Accounts to see
            theirs here.
          </Message>
        ) : isNothing ? (
          <Message>
            Nothing matches that.
            <Button
              onClick={() => useInboxView.setState({ filter: "" })}
              size="sm"
              variant="outline"
            >
              Clear the filter
            </Button>
          </Message>
        ) : (
          <div className="flex items-start px-5 pt-3 pb-8">
            <div
              className={cn(
                "sticky top-3 hidden shrink-0 overflow-hidden transition-[width,opacity] duration-300 ease-panel motion-reduce:transition-none @[880px]:block",
                isIndexShown ? "w-55" : "w-0 opacity-0"
              )}
              inert={!isIndexShown}
            >
              <div className="-m-1 w-53 p-1">
                <InboxIndex
                  active={active}
                  onSelect={select}
                  sections={sections}
                />
              </div>
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              {inbox.notices.map((notice) => (
                <p className="px-1 text-sm text-muted-foreground" key={notice}>
                  {notice}
                </p>
              ))}
              {sections.map((section, index) => (
                <div
                  className={
                    wasRead
                      ? undefined
                      : "animate-appear motion-reduce:animate-none"
                  }
                  key={section.id}
                  style={{ ["--appear-delay" as string]: `${index * 30}ms` }}
                >
                  <InboxCard
                    isFiltered={isFiltered}
                    now={now}
                    section={section}
                    showsHost={showsHost}
                    stacks={stacks}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Message({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 px-6 py-4 text-muted-foreground">
      {children}
    </div>
  )
}

function InboxSkeleton({ isIndexShown }: { isIndexShown: boolean }) {
  return (
    <div
      aria-label="Reading pull requests"
      className="flex gap-3 px-5 pt-3"
      role="status"
    >
      {isIndexShown ? (
        <div className="hidden w-52 shrink-0 flex-col gap-0.5 @[880px]:flex">
          {[60, 50, 35, 65, 28, 55].map((width) => (
            <div className="flex h-9 items-center px-3" key={width}>
              <Skeleton className="h-4" style={{ width: `${width}%` }} />
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        {[3, 0, 2, 0].map((rows, index) => (
          <div
            className="rounded-xl border bg-card px-4"
            // biome-ignore lint/suspicious/noArrayIndexKey: they never move
            key={index}
          >
            <div className="flex h-12 items-center">
              <Skeleton className="h-4 w-40" />
            </div>
            {Array.from({ length: rows }, (_, row) => (
              <div
                className="flex items-center gap-4 py-3"
                // biome-ignore lint/suspicious/noArrayIndexKey: they never move
                key={row}
              >
                <Skeleton className="size-7 rounded-full" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
                <Skeleton className="h-4 w-24" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
