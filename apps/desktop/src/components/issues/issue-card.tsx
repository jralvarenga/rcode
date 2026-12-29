import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table"
import { cn } from "@repo/ui/lib/utils"
import {
  ArrowDownWideNarrow,
  ChevronDown,
  CircleDot,
  MessageSquareText,
  UserRound,
} from "lucide-react"

import { IssueRow } from "@/components/issues/issue-row"
import { IconHead } from "@/components/pull-requests/icon-head"
import { SectionCount } from "@/components/pull-requests/inbox-index"
import { SortHead } from "@/components/pull-requests/sort-head"
import {
  defaultIssueSort,
  type IssueSection,
  type IssueSort,
  type IssueSortKey,
  nextIssueSort,
  sortIssues,
} from "@/lib/issues/inbox"
import {
  ROWS_STEP,
  setIssueSectionOpen,
  setIssueSort,
  showMoreIssues,
  useIssueView,
} from "@/lib/issues/inbox-view"

const sorts: { label: string; sort: IssueSort }[] = [
  { label: "Recently updated", sort: { key: "updated", isDescending: true } },
  { label: "Oldest update", sort: { key: "updated", isDescending: false } },
  { label: "Title, A to Z", sort: { key: "title", isDescending: false } },
  { label: "Title, Z to A", sort: { key: "title", isDescending: true } },
  { label: "Most urgent", sort: { key: "priority", isDescending: true } },
  { label: "Least urgent", sort: { key: "priority", isDescending: false } },
]

interface Props {
  section: IssueSection
  /** A filter opens every section whole, so no match stays hidden. */
  isFiltered: boolean
  now: Date
  /** Whether more than one tracker is connected, so rows say theirs. */
  showsTracker: boolean
}

/** One section as a card: its title, and its issues in a table. */
export function IssueCard({ section, isFiltered, now, showsTracker }: Props) {
  const { id, title, rows, isPartial, isFoldedAtFirst } = section
  const isOpen = useIssueView((view) => view.open[id] ?? !isFoldedAtFirst)
  const sort = useIssueView((view) => view.sorts[id] ?? defaultIssueSort)
  const asked = useIssueView((view) => view.shown[id] ?? ROWS_STEP)
  const isEmpty = rows.length === 0
  const shown = isFiltered ? rows.length : asked
  // Its column only takes room from the titles when there is one to show.
  const hasPriorities = rows.some(({ priority }) => priority !== null)
  const sortBy = (key: IssueSortKey) => ({
    isDescending: sort.key === key ? sort.isDescending : undefined,
    onSort: () => setIssueSort(id, nextIssueSort(sort, key)),
  })

  return (
    <Collapsible
      aria-labelledby={`section-${id}`}
      className="scroll-mt-4 rounded-xl border bg-card"
      data-section={id}
      onOpenChange={(open) => setIssueSectionOpen(id, open)}
      open={!isEmpty && (isOpen || isFiltered)}
      render={<section />}
    >
      <div className="relative flex h-12 items-center pr-3">
        <h2 className="min-w-0 flex-1" id={`section-${id}`}>
          <CollapsibleTrigger
            className="group/trigger flex h-12 w-full items-center gap-2.5 rounded-xl pl-4 text-left text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-default"
            disabled={isEmpty}
          >
            <ChevronDown
              aria-hidden="true"
              className="size-4 -rotate-90 text-muted-foreground transition-[rotate,color] duration-200 ease-panel group-hover/trigger:text-foreground group-disabled/trigger:opacity-40 group-data-open/trigger:rotate-0 motion-reduce:transition-none"
            />
            <SectionCount count={rows.length} isPartial={isPartial} />
            <span
              className={cn(
                "truncate font-medium",
                isEmpty && "text-muted-foreground"
              )}
            >
              {title}
            </span>
          </CollapsibleTrigger>
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={`Sort ${title}`}
                className="text-muted-foreground hover:text-foreground"
                disabled={rows.length < 2}
                size="icon-sm"
                title="Sort"
                variant="ghost"
              />
            }
          >
            <ArrowDownWideNarrow />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuRadioGroup
              onValueChange={(label: string) => {
                const next = sorts.find((option) => option.label === label)
                if (next) setIssueSort(id, next.sort)
              }}
              value={
                sorts.find(
                  (option) =>
                    option.sort.key === sort.key &&
                    option.sort.isDescending === sort.isDescending
                )?.label
              }
            >
              {sorts
                .filter(({ sort: { key } }) =>
                  key === "priority" ? hasPriorities : true
                )
                .map(({ label }) => (
                  <DropdownMenuRadioItem key={label} value={label}>
                    {label}
                  </DropdownMenuRadioItem>
                ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <div className="mx-3 border-t pt-1 pb-3">
          <Table className="table-fixed">
            <TableHeader className="[&_tr]:border-0">
              <TableRow className="hover:bg-transparent">
                <IconHead className="w-12 pl-3" label="State">
                  <CircleDot />
                </IconHead>
                <SortHead {...sortBy("title")} label="Title" />
                <TableHead className="hidden w-52 @[820px]:table-cell">
                  <span className="sr-only">Labels</span>
                </TableHead>
                {hasPriorities ? (
                  <SortHead
                    className="w-20 px-1"
                    label="Priority"
                    {...sortBy("priority")}
                  />
                ) : null}
                <IconHead
                  className="hidden w-20 @[560px]:table-cell"
                  label="Assignees"
                >
                  <UserRound />
                </IconHead>
                <IconHead
                  className="hidden w-14 @[560px]:table-cell"
                  label="Comments"
                >
                  <MessageSquareText />
                </IconHead>
                <SortHead
                  className="w-24 pr-3"
                  isAtEnd
                  label="Updated"
                  {...sortBy("updated")}
                />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortIssues(rows, sort)
                .slice(0, shown)
                .map((issue) => (
                  <IssueRow
                    hasPriorities={hasPriorities}
                    issue={issue}
                    key={issue.url}
                    now={now}
                    showsTracker={showsTracker}
                  />
                ))}
            </TableBody>
          </Table>
          {rows.length > shown ? (
            <Button
              className="mt-1 h-9 w-full font-normal text-muted-foreground"
              onClick={() => showMoreIssues(id)}
              size="sm"
              variant="ghost"
            >
              <ChevronDown aria-hidden="true" />
              Show {Math.min(ROWS_STEP, rows.length - shown)} more
            </Button>
          ) : null}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
