import { Button } from "@repo/ui/components/button"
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

import { CreateIssueDialog } from "@/components/issues/create-issue-dialog"
import { IssueCard } from "@/components/issues/issue-card"
import { IssuesHeader } from "@/components/issues/issues-header"
import { IssuesSkeleton } from "@/components/issues/issues-skeleton"
import { LoadFailed } from "@/components/load-failed"
import { InboxIndex } from "@/components/pull-requests/inbox-index"
import { useIssueInbox } from "@/hooks/issues/use-issue-inbox"
import { useInboxKeys } from "@/hooks/pull-requests/use-inbox-keys"
import { useSectionInView } from "@/hooks/pull-requests/use-section-in-view"
import { useNow } from "@/hooks/use-now"
import { useSettings } from "@/hooks/use-settings"
import {
  filterIssues,
  type IssueSectionId,
  issueScopeId,
  issueSections,
  listScopes,
} from "@/lib/issues/inbox"
import {
  issueScroll,
  setIssueSectionOpen,
  useIssueView,
} from "@/lib/issues/inbox-view"

/**
 * The issues that matter to the person on every connected tracker (FR-IS-1),
 * over the whole page: a card for each section, with an index of them on the
 * left. Each one opens in a tab.
 */
export function IssuesPage() {
  const inbox = useIssueInbox()
  const { open: openSettings } = useSettings()
  const now = new Date(useNow(false))
  const isIndexShown = useIssueView((view) => view.isIndexShown)
  const chosen = useIssueView((view) => view.scope)
  const text = useDeferredValue(useIssueView((view) => view.filter))
  const scrollerRef = useRef<HTMLDivElement>(null)
  // The cards only come in one by one when the list was read just now.
  const [wasRead] = useState(Boolean(inbox.data))
  const [isCreating, setCreating] = useState(false)

  const all = useMemo(
    () => (inbox.data ? issueSections(inbox.data) : []),
    [inbox.data]
  )
  const scopes = useMemo(() => listScopes(all), [all])
  // One without issues anymore would leave the page empty.
  const scope = scopes.find((one) => issueScopeId(one) === chosen)
  const scopeId = scope && issueScopeId(scope)
  const sections = useMemo(
    () => filterIssues(all, { scope: scopeId, text }),
    [all, scopeId, text]
  )
  const isFiltered = Boolean(text.trim())
  const isNothing =
    isFiltered && sections.every(({ rows }) => rows.length === 0)
  const isEmpty =
    inbox.data !== undefined && all.every(({ rows }) => rows.length === 0)
  const hasList = sections.length > 0 && !isNothing && !isEmpty
  const hasAccounts = inbox.accounts.length > 0

  const { active, goTo } = useSectionInView<IssueSectionId>(
    scrollerRef,
    hasList
  )
  useInboxKeys(scrollerRef)

  // Coming back from an issue shows the list where it was left.
  useLayoutEffect(() => {
    if (hasList && scrollerRef.current) {
      scrollerRef.current.scrollTop = issueScroll.top
    }
  }, [hasList])

  function select(id: IssueSectionId): void {
    setIssueSectionOpen(id, true)
    goTo(id)
  }

  const connect = (
    <Button
      onClick={() => openSettings("accounts")}
      size="sm"
      variant="outline"
    >
      Open Accounts
    </Button>
  )

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <IssuesHeader
        isFetching={inbox.isFetching}
        onCreate={hasAccounts ? () => setCreating(true) : undefined}
        onRefresh={() => void inbox.refetch()}
        scope={scope}
        scopes={scopes}
      />
      <div
        className="min-h-0 flex-1 scroll-fade overflow-y-auto"
        onScroll={(event) => {
          if (hasList) issueScroll.top = event.currentTarget.scrollTop
        }}
        ref={scrollerRef}
      >
        {!isTauri() ? (
          <Message>Issues are available in the desktop app.</Message>
        ) : inbox.hasFailed && !inbox.data ? (
          <LoadFailed
            className="px-6 py-4"
            refetch={inbox.refetch}
            title="Couldn’t read your issues"
          >
            Your issues aren’t available right now.
          </LoadFailed>
        ) : inbox.isPending ? (
          <IssuesSkeleton isIndexShown={isIndexShown} />
        ) : !hasAccounts ? (
          <Message>
            Connect GitHub, GitLab, Linear, Jira, ClickUp or Azure DevOps to see
            your issues.
            {connect}
          </Message>
        ) : isEmpty ? (
          <Message>
            No issues here yet. Those assigned to you, created by you or in your
            projects show up on this page.
            {connect}
          </Message>
        ) : isNothing ? (
          <Message>
            Nothing matches that.
            <Button
              onClick={() => useIssueView.setState({ filter: "" })}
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
                  <IssueCard
                    isFiltered={isFiltered}
                    now={now}
                    section={section}
                    showsTracker={inbox.accounts.length > 1}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      <CreateIssueDialog
        accounts={inbox.accounts}
        isOpen={isCreating}
        onOpenChange={setCreating}
        scope={scope}
      />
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
