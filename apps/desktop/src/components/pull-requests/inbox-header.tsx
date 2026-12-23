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
  BookMarked,
  ChevronDown,
  PanelLeft,
  RotateCw,
  Search,
} from "lucide-react"

import { useInboxView } from "@/lib/pull-requests/inbox-view"

interface Props {
  repositories: string[]
  repository: string | undefined
  isFetching: boolean
  onRefresh: () => void
}

/** The list's title, with what narrows it down at the far end. */
export function InboxHeader({
  repositories,
  repository,
  isFetching,
  onRefresh,
}: Props) {
  const isIndexShown = useInboxView((view) => view.isIndexShown)
  const filter = useInboxView((view) => view.filter)

  return (
    <header className="flex h-14 shrink-0 items-center gap-2 px-5">
      <Button
        aria-label={isIndexShown ? "Hide the sections" : "Show the sections"}
        aria-pressed={isIndexShown}
        className="-ml-1 hidden text-muted-foreground hover:text-foreground @[880px]:inline-flex"
        onClick={() => useInboxView.setState({ isIndexShown: !isIndexShown })}
        size="icon-sm"
        title={isIndexShown ? "Hide the sections" : "Show the sections"}
        variant="ghost"
      >
        <PanelLeft />
      </Button>
      <h1 className="mr-auto truncate text-lg font-medium">Pull requests</h1>

      <div className="relative w-56 min-w-0 shrink">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          aria-label="Filter pull requests"
          className="h-8 pl-8 text-sm"
          onChange={(event) =>
            useInboxView.setState({ filter: event.target.value })
          }
          onKeyDown={(event) => {
            if (event.key === "Escape") useInboxView.setState({ filter: "" })
          }}
          placeholder="Filter"
          title="Filter by title, repository, branch, author or number"
          value={filter}
        />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`Repository: ${repository ?? "all of them"}`}
              className="max-w-64 min-w-0 shrink font-normal"
              disabled={repositories.length === 0}
              size="sm"
              variant="outline"
            />
          }
        >
          <BookMarked aria-hidden="true" className="text-muted-foreground" />
          <span className="hidden truncate @[640px]:block">
            {repository ?? "All repositories"}
          </span>
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-80 min-w-56">
          <DropdownMenuRadioGroup
            onValueChange={(value: string) =>
              useInboxView.setState({ repository: value || undefined })
            }
            value={repository ?? ""}
          >
            <DropdownMenuRadioItem value="">
              All repositories
            </DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            {repositories.map((name) => (
              <DropdownMenuRadioItem key={name} title={name} value={name}>
                <span className="truncate">{name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        aria-label="Read pull requests again"
        className="-mr-1 text-muted-foreground hover:text-foreground"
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
    </header>
  )
}
