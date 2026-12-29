import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Input } from "@repo/ui/components/input"
import { cn } from "@repo/ui/lib/utils"
import {
  ChevronDown,
  Layers,
  PanelLeft,
  Plus,
  RotateCw,
  Search,
} from "lucide-react"

import { TrackerIcon } from "@/components/issues/tracker-icon"
import { type IssueScope, issueScopeId } from "@/lib/issues/inbox"
import { useIssueView } from "@/lib/issues/inbox-view"
import { trackerName } from "@/lib/issues/trackers"

interface Props {
  /** The trackers and places the list can be narrowed to. */
  scopes: IssueScope[]
  /** The only one shown. */
  scope: IssueScope | undefined
  isFetching: boolean
  onRefresh: () => void
  /** Missing while no tracker is connected. */
  onCreate: (() => void) | undefined
}

/** The list's title, with what narrows it down at the far end. */
export function IssuesHeader({
  scopes,
  scope,
  isFetching,
  onRefresh,
  onCreate,
}: Props) {
  const isIndexShown = useIssueView((view) => view.isIndexShown)
  const filter = useIssueView((view) => view.filter)
  const trackers = scopes.filter(({ place }) => place === undefined)
  const places = scopes.filter(({ place }) => place !== undefined)
  const name = scope ? (scope.place ?? trackerName(scope.tracker)) : undefined

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 px-5">
      <Button
        aria-label={isIndexShown ? "Hide the sections" : "Show the sections"}
        aria-pressed={isIndexShown}
        className="-ml-1 hidden text-muted-foreground hover:text-foreground @[880px]:inline-flex"
        onClick={() => useIssueView.setState({ isIndexShown: !isIndexShown })}
        size="icon-sm"
        title={isIndexShown ? "Hide the sections" : "Show the sections"}
        variant="ghost"
      >
        <PanelLeft />
      </Button>
      <h1 className="mr-auto truncate text-lg font-medium">Issues</h1>

      <div className="relative w-56 min-w-0 shrink">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label="Filter issues"
          className="h-8 pl-8 text-sm"
          onChange={(event) =>
            useIssueView.setState({ filter: event.target.value })
          }
          onKeyDown={(event) => {
            if (event.key === "Escape") useIssueView.setState({ filter: "" })
          }}
          placeholder="Filter"
          title="Filter by title, place, key, state, label or person"
          value={filter}
        />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`Show: ${name ?? "everything"}`}
              className="max-w-64 min-w-0 shrink font-normal"
              disabled={scopes.length === 0}
              size="sm"
              variant="outline"
            />
          }
        >
          {scope ? (
            <TrackerIcon className="size-3.5" tracker={scope.tracker} />
          ) : (
            <Layers aria-hidden="true" className="text-muted-foreground" />
          )}
          <span className="hidden truncate @[640px]:block">
            {name ?? "All trackers"}
          </span>
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-80 min-w-56">
          <DropdownMenuRadioGroup
            onValueChange={(value: string) =>
              useIssueView.setState({ scope: value || undefined })
            }
            value={scope ? issueScopeId(scope) : ""}
          >
            <DropdownMenuRadioItem value="">All trackers</DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            {trackers.map((one) => (
              <DropdownMenuRadioItem key={one.tracker} value={one.tracker}>
                <TrackerIcon className="size-3.5" tracker={one.tracker} />
                {trackerName(one.tracker)}
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuSeparator />
            {places.map((one) => (
              <DropdownMenuRadioItem
                key={issueScopeId(one)}
                title={one.place}
                value={issueScopeId(one)}
              >
                <TrackerIcon className="size-3.5" tracker={one.tracker} />
                <span className="truncate">{one.place}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        aria-label="Read issues again"
        className="text-muted-foreground hover:text-foreground"
        disabled={isFetching}
        onClick={onRefresh}
        size="icon-sm"
        title="Read again"
        variant="ghost"
      >
        <RotateCw
          className={cn(
            isFetching && "animate-spin motion-reduce:animate-none"
          )}
        />
      </Button>
      <Button
        aria-label="New issue"
        disabled={!onCreate}
        onClick={onCreate}
        size="sm"
      >
        <Plus aria-hidden="true" />
        <span className="hidden @[640px]:block">New issue</span>
      </Button>
    </header>
  )
}
