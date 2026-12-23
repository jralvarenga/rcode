import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { Input } from "@repo/ui/components/input"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import {
  Check,
  ChevronDown,
  ChevronRight,
  RotateCw,
  Search,
  X,
} from "lucide-react"
import { LayoutGroup, motion, useReducedMotion } from "motion/react"
import { useDeferredValue, useEffect, useMemo, useState } from "react"

import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useNow } from "@/hooks/use-now"
import { type InboxSection, inboxSections } from "@/lib/pull-requests/inbox"
import { formatRelativeTime } from "@/lib/utils"
import type {
  PullRequestInbox,
  PullRequestSummary,
} from "@/models/pull-request"

interface Props {
  inbox: PullRequestInbox | undefined
  error: Error | null
  isPending: boolean
  isFetching: boolean
  selected: string | undefined
  onSelect: (url: string) => void
  onRefresh: () => void
}

/**
 * The open pull requests that wait for the person's review, their own, the
 * ones they're assigned, the ones they watch, and the closed ones. A filter matches the title, repository, branch and number.
 */
export function PullRequestList({
  inbox,
  error,
  isPending,
  isFetching,
  selected,
  onSelect,
  onRefresh,
}: Props) {
  const [filter, setFilter] = useState("")
  const query = useDeferredValue(filter.trim().toLowerCase())
  const now = new Date(useNow(false))

  const sections = useMemo(() => {
    if (!inbox) return []
    const matches = (pr: PullRequestSummary) =>
      !query ||
      query
        .split(/\s+/)
        .every((word) =>
          `${pr.title} ${pr.repository} ${pr.headRef} #${pr.number}`
            .toLowerCase()
            .includes(word)
        )
    return inboxSections(inbox)
      .map((section) => ({ ...section, rows: section.rows.filter(matches) }))
      .filter(({ rows }) => rows.length)
  }, [inbox, query])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h1 className="sr-only">Pull requests</h1>
      {/* As tall as the toolbar beside it, so the two line up. */}
      <div className="flex h-12 shrink-0 items-center gap-1 px-2">
        <div className="relative min-w-0 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="Filter pull requests"
            className="h-7 border-transparent bg-transparent pl-7.5 text-sm shadow-none hover:bg-muted/50 focus-visible:bg-muted/50 dark:bg-transparent dark:hover:bg-muted/50"
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") setFilter("")
            }}
            placeholder="Filter"
            title="Filter by title, repository, branch or number"
            value={filter}
          />
        </div>
        <Button
          aria-label="Read pull requests again"
          disabled={isFetching}
          onClick={onRefresh}
          size="icon-xs"
          title="Read again"
          variant="ghost"
        >
          <RotateCw
            className={cn(
              "size-3.5 text-muted-foreground",
              isFetching && "animate-spin motion-reduce:animate-none"
            )}
          />
        </Button>
      </div>

      <div className="no-scrollbar min-h-0 flex-1 scroll-fade overflow-y-auto px-2 pb-4">
        {error ? (
          <div className="flex flex-col items-start gap-2 px-2 py-4 text-sm text-muted-foreground">
            {error.message}
            <Button onClick={onRefresh} size="xs" variant="outline">
              Try again
            </Button>
          </div>
        ) : isPending ? (
          <ListSkeleton />
        ) : sections.length === 0 ? (
          <p className="px-2 py-4 text-sm text-muted-foreground">
            {query ? "Nothing matches that." : "No pull requests yet."}
          </p>
        ) : (
          <LayoutGroup id="pull-request-list">
            {sections.map((section) => (
              <Section
                isFiltered={Boolean(query)}
                key={section.title}
                now={now}
                onSelect={onSelect}
                section={section}
                selected={selected}
              />
            ))}
          </LayoutGroup>
        )}
      </div>
    </div>
  )
}

/** How many more rows each click shows. */
const STEP = 10

interface SectionProps {
  section: InboxSection
  /** A filter opens every section whole, so no match stays hidden. */
  isFiltered: boolean
  selected: string | undefined
  now: Date
  onSelect: (url: string) => void
}

function Section({
  section: { title, rows, limit, isClosedAtFirst, isPartial },
  isFiltered,
  selected,
  now,
  onSelect,
}: SectionProps) {
  const [isOpen, setOpen] = useState(!isClosedAtFirst)
  const [asked, setAsked] = useState(limit)
  const hasSelected = rows.some(({ url }) => url === selected)
  // Going to one with `j`, or by a link, opens the section it's in.
  useEffect(() => {
    if (hasSelected) setOpen(true)
  }, [hasSelected])
  // The one being read always shows, also when `j` goes past the last row.
  const shown = isFiltered
    ? rows.length
    : Math.max(asked, rows.findIndex(({ url }) => url === selected) + 1)
  return (
    <Collapsible
      className="pt-1.5"
      onOpenChange={setOpen}
      open={isOpen || isFiltered}
      render={<section />}
    >
      <h2>
        <CollapsibleTrigger className="group/section flex h-7 w-full items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          {title}
          <span className="font-mono tabular-nums opacity-60">
            {rows.length}
            {isPartial && !isFiltered ? "+" : ""}
          </span>
          <ChevronRight
            aria-hidden="true"
            className="ml-auto size-3 opacity-60 transition-[rotate,opacity] duration-150 group-hover/section:opacity-100 group-focus-visible/section:opacity-100 group-data-open/section:rotate-90 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
      </h2>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-200 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <ul className="flex flex-col gap-px">
          {rows.slice(0, shown).map((pr, index) => (
            <li
              className="animate-appear motion-reduce:animate-none"
              key={pr.url}
              style={{
                ["--appear-delay" as string]: `${Math.min(index % STEP, 8) * 24}ms`,
              }}
            >
              <PullRequestRow
                isSelected={pr.url === selected}
                now={now}
                onSelect={onSelect}
                pr={pr}
              />
            </li>
          ))}
        </ul>
        {rows.length > shown ? (
          <Button
            className="mt-px h-8 w-full justify-start gap-2 rounded-md px-2 font-normal text-muted-foreground"
            onClick={() => setAsked(shown + STEP)}
            size="sm"
            variant="ghost"
          >
            <ChevronDown aria-hidden="true" />
            Show more
          </Button>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  )
}

interface RowProps {
  pr: PullRequestSummary
  isSelected: boolean
  now: Date
  onSelect: (url: string) => void
}

function PullRequestRow({ pr, isSelected, now, onSelect }: RowProps) {
  const reduceMotion = useReducedMotion()
  const repository = pr.repository.split("/").at(-1) ?? pr.repository
  return (
    <button
      aria-current={isSelected ? "page" : undefined}
      className="group/row relative flex w-full flex-col gap-0.5 rounded-md px-2 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      data-pull-request={pr.url}
      onClick={() => onSelect(pr.url)}
      title={`${pr.title}\n${pr.repository}#${pr.number}`}
      type="button"
    >
      {isSelected ? (
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 rounded-md bg-muted"
          layoutId="pull-request-selected"
          transition={
            reduceMotion
              ? { duration: 0 }
              : { type: "spring", duration: 0.35, bounce: 0.12 }
          }
        />
      ) : (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-md transition-colors duration-100 group-hover/row:bg-muted/60 motion-reduce:transition-none"
        />
      )}
      <span className="relative flex min-w-0 items-center gap-2">
        <span className="flex size-4 shrink-0 items-center justify-center">
          <PullRequestIcon state={pr.state} />
        </span>
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm",
            // What is over stays quieter than what is open.
            (pr.state === "merged" || pr.state === "closed") &&
              !isSelected &&
              "text-muted-foreground"
          )}
        >
          {pr.title}
        </span>
      </span>
      <span className="relative flex min-w-0 items-center gap-1.5 pl-6 text-xs text-muted-foreground">
        <span className="flex min-w-0 gap-1">
          <span className="truncate">{repository}</span>
          <span className="shrink-0">#{pr.number}</span>
        </span>
        <ChecksMark checks={pr.checks} />
        <span className="ml-auto shrink-0 tabular-nums">
          {formatRelativeTime(pr.updatedAt, now)}
        </span>
      </span>
    </button>
  )
}

function ChecksMark({ checks }: { checks: PullRequestSummary["checks"] }) {
  if (checks === "passing") {
    return (
      <Check
        aria-label="Checks passed"
        className="size-3 shrink-0 text-success"
        role="img"
      />
    )
  }
  if (checks === "failing") {
    return (
      <X
        aria-label="Checks failed"
        className="size-3 shrink-0 text-destructive"
        role="img"
      />
    )
  }
  if (checks === "pending") {
    return (
      <span
        aria-label="Checks running"
        className="size-1.5 shrink-0 animate-pulse rounded-full bg-working motion-reduce:animate-none"
        role="img"
      />
    )
  }
  return null
}

function ListSkeleton() {
  return (
    <div
      aria-label="Reading pull requests"
      className="flex flex-col gap-4 px-2 pt-4"
      role="status"
    >
      {[0, 1, 2, 3, 4, 5].map((row) => (
        <div className="flex flex-col gap-2" key={row}>
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="ml-6 h-3 w-1/2" />
        </div>
      ))}
    </div>
  )
}
