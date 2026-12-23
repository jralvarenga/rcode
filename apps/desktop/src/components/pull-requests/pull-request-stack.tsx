import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"

import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { formatRelativeTime } from "@/lib/utils"
import type {
  PullRequestDetail,
  PullRequestPreview,
} from "@/models/pull-request"

interface Props {
  pr: PullRequestPreview
  /** What it sits on, once it's read. */
  detail: PullRequestDetail | undefined
  /** Opens another pull request of the stack here. */
  onOpen: (url: string) => void
}

const stateWords: Record<PullRequestPreview["state"], string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
}

/** How many pull requests the stack shows, for its title. */
export function stackSize(pr: PullRequestDetail): number {
  return pr.stackedOn ? 2 : 1
}

/**
 * Where it sits: this pull request on top, the one it's based on below it
 * when it's stacked, then the branch everything lands in.
 */
export function PullRequestStack({ pr, detail, onOpen }: Props) {
  const trunk = detail?.trunk ?? pr.baseRef
  const stackedOn = detail?.stackedOn
  // A base that's neither trunk nor another pull request's branch.
  const looseBase = !stackedOn && pr.baseRef !== trunk ? pr.baseRef : undefined

  return (
    <ol className="relative flex flex-col">
      {/* The stack's spine, through every dot. */}
      <span
        aria-hidden="true"
        className="absolute top-5 bottom-5 left-[17px] w-0.5 rounded-full bg-primary/50"
      />
      <Item isCurrent>
        <PersonAvatar person={pr.author} />
        <span className="min-w-0 flex-1 truncate">
          <span className="text-muted-foreground">#{pr.number}</span> {pr.title}
        </span>
        <StatePill state={pr.state} />
        <span className="w-8 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
          {formatRelativeTime(pr.createdAt, new Date())}
        </span>
      </Item>
      {stackedOn ? (
        <Item>
          <button
            className="-my-1 flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={() => onOpen(stackedOn.url)}
            type="button"
          >
            <span className="min-w-0 flex-1 truncate">
              <span className="text-muted-foreground">#{stackedOn.number}</span>{" "}
              {stackedOn.title}
            </span>
          </button>
          <StatePill state={stackedOn.state} />
          <span className="w-8 shrink-0" />
        </Item>
      ) : null}
      {looseBase ? (
        <Item>
          <span className="font-mono text-sm">{looseBase}</span>
        </Item>
      ) : null}
      <Item>
        {detail ? (
          <span className="font-mono text-sm">
            {trunk}
            <span className="font-sans text-muted-foreground"> (trunk)</span>
          </span>
        ) : (
          <Skeleton className="h-4 w-28" />
        )}
      </Item>
    </ol>
  )
}

function Item({
  isCurrent = false,
  children,
}: {
  isCurrent?: boolean
  children: React.ReactNode
}) {
  return (
    <li
      aria-current={isCurrent ? "true" : undefined}
      className={cn(
        "relative flex min-h-10 items-center gap-2 rounded-lg py-1.5 pr-3 pl-9 text-sm",
        isCurrent && "bg-muted/60"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-1/2 left-3 size-3 -translate-y-1/2 rounded-full border-2 border-primary",
          isCurrent ? "bg-primary" : "bg-background"
        )}
      />
      {children}
    </li>
  )
}

function StatePill({ state }: { state: PullRequestPreview["state"] }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium",
        state === "open" && "bg-success/12 text-success",
        state === "merged" && "bg-nav-prs/12 text-nav-prs",
        state === "closed" && "bg-destructive/12 text-destructive",
        state === "draft" && "bg-background text-muted-foreground"
      )}
    >
      {stateWords[state]}
    </span>
  )
}
