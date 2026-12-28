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
  ChevronsUpDown,
  ChevronUp,
  CircleCheck,
  GitPullRequest,
  ListChecks,
  UserRound,
} from "lucide-react"
import type { ReactNode } from "react"

import { SectionCount } from "@/components/pull-requests/inbox-index"
import { InboxRow } from "@/components/pull-requests/inbox-row"
import {
  defaultSort,
  type InboxSection,
  type InboxSort,
  type InboxSortKey,
  nextSort,
  type StackPlace,
  sortRows,
} from "@/lib/pull-requests/inbox"
import {
  ROWS_STEP,
  setSectionOpen,
  setSectionSort,
  showMoreRows,
  useInboxView,
} from "@/lib/pull-requests/inbox-view"

const sorts: { label: string; sort: InboxSort }[] = [
  { label: "Recently updated", sort: { key: "updated", isDescending: true } },
  { label: "Oldest update", sort: { key: "updated", isDescending: false } },
  { label: "Title, A to Z", sort: { key: "title", isDescending: false } },
  { label: "Title, Z to A", sort: { key: "title", isDescending: true } },
  { label: "Most changes", sort: { key: "changes", isDescending: true } },
  { label: "Fewest changes", sort: { key: "changes", isDescending: false } },
]

interface Props {
  section: InboxSection
  /** A filter opens every section whole, so no match stays hidden. */
  isFiltered: boolean
  stacks: Map<string, StackPlace>
  now: Date
  /** Whether more than one host is connected, so rows say theirs. */
  showsHost: boolean
}

/** One section as a card: its title, and its pull requests in a table. */
export function InboxCard({
  section,
  isFiltered,
  stacks,
  now,
  showsHost,
}: Props) {
  const { id, title, rows, isPartial, isFoldedAtFirst } = section
  const isOpen = useInboxView((view) => view.open[id] ?? !isFoldedAtFirst)
  const sort = useInboxView((view) => view.sorts[id] ?? defaultSort)
  const asked = useInboxView((view) => view.shown[id] ?? ROWS_STEP)
  const isEmpty = rows.length === 0
  const shown = isFiltered ? rows.length : asked
  // Its column only takes room from the titles when there is a stack to show.
  const hasStacks = rows.some(({ url }) => stacks.has(url.toLowerCase()))

  return (
    <Collapsible
      aria-labelledby={`section-${id}`}
      className="scroll-mt-4 rounded-xl border bg-card"
      data-section={id}
      onOpenChange={(open) => setSectionOpen(id, open)}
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
                if (next) setSectionSort(id, next.sort)
              }}
              value={
                sorts.find(
                  (option) =>
                    option.sort.key === sort.key &&
                    option.sort.isDescending === sort.isDescending
                )?.label
              }
            >
              {sorts.map(({ label }) => (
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
                <IconHead className="w-12 pl-3" label="Author">
                  <UserRound />
                </IconHead>
                <SortHead id={id} label="Title" sort={sort} sortKey="title" />
                {hasStacks ? (
                  <TableHead className="hidden w-16 @[720px]:table-cell">
                    <span className="sr-only">Stack</span>
                  </TableHead>
                ) : null}
                <IconHead
                  className="hidden w-9 @[560px]:table-cell"
                  label="Review"
                >
                  <CircleCheck />
                </IconHead>
                <IconHead className="w-9 px-1" label="Checks">
                  <ListChecks />
                </IconHead>
                <IconHead className="w-9 px-1" label="State">
                  <GitPullRequest />
                </IconHead>
                <SortHead
                  className="hidden w-32 @[560px]:table-cell"
                  id={id}
                  isAtEnd
                  label="Changes"
                  sort={sort}
                  sortKey="changes"
                />
                <SortHead
                  className="w-24 pr-3"
                  id={id}
                  isAtEnd
                  label="Updated"
                  sort={sort}
                  sortKey="updated"
                />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sortRows(rows, sort)
                .slice(0, shown)
                .map((pr) => (
                  <InboxRow
                    key={pr.url}
                    now={now}
                    hasStacks={hasStacks}
                    pr={pr}
                    showsHost={showsHost}
                    stack={stacks.get(pr.url.toLowerCase())}
                  />
                ))}
            </TableBody>
          </Table>
          {rows.length > shown ? (
            <Button
              className="mt-1 h-9 w-full font-normal text-muted-foreground"
              onClick={() => showMoreRows(id)}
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

interface IconHeadProps {
  label: string
  className?: string
  children: ReactNode
}

/** A narrow column named by its icon, and in words on hover. */
function IconHead({ label, className, children }: IconHeadProps) {
  return (
    <TableHead className={className} title={label}>
      <span className="flex justify-center text-muted-foreground [&>svg]:size-4">
        {children}
        <span className="sr-only">{label}</span>
      </span>
    </TableHead>
  )
}

interface SortHeadProps {
  id: InboxSection["id"]
  label: string
  sortKey: InboxSortKey
  sort: InboxSort
  isAtEnd?: boolean
  className?: string
}

function SortHead({
  id,
  label,
  sortKey,
  sort,
  isAtEnd = false,
  className,
}: SortHeadProps) {
  const isSorted = sort.key === sortKey
  const Icon = !isSorted
    ? ChevronsUpDown
    : sort.isDescending
      ? ChevronDown
      : ChevronUp
  return (
    <TableHead
      aria-sort={
        isSorted ? (sort.isDescending ? "descending" : "ascending") : "none"
      }
      className={className}
    >
      <button
        className={cn(
          "-mx-1 flex items-center gap-1 rounded-md px-1 py-0.5 font-normal text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
          isAtEnd && "ml-auto flex-row-reverse"
        )}
        onClick={() => setSectionSort(id, nextSort(sort, sortKey))}
        type="button"
      >
        {label}
        <Icon
          aria-hidden="true"
          className={cn("size-3", !isSorted && "opacity-60")}
        />
      </button>
    </TableHead>
  )
}
