import { TableCell, TableRow } from "@repo/ui/components/table"
import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import {
  CircleCheck,
  CircleX,
  Clock,
  Layers,
  Minus,
  SquarePen,
} from "lucide-react"
import type { ReactNode } from "react"

import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import {
  ConflictsBadge,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { WorkingRing } from "@/components/working-ring"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { usePreloadOnPoint } from "@/hooks/pull-requests/use-preload"
import type { StackPlace } from "@/lib/pull-requests/inbox"
import { pullRequestLink } from "@/lib/pull-requests/links"
import { isUnseen, useSeenPullRequests } from "@/lib/pull-requests/seen"
import { formatRelativeTime } from "@/lib/utils"
import type { PullRequestSummary } from "@/models/pull-request"

/** An open one that nobody has touched for this long stands out. */
const STALE_MS = 30 * 24 * 60 * 60_000

interface Props {
  pr: PullRequestSummary
  stack: StackPlace | undefined
  /** Whether its section has a column for the stacks. */
  hasStacks: boolean
  now: Date
}

/** One pull request. The whole row is the link that opens it in a tab. */
export function InboxRow({ pr, stack, hasStacks, now }: Props) {
  const { linkClick, keep, openInBackground } = useTabActions()
  const preload = usePreloadOnPoint(pr)
  const isNew = useSeenPullRequests((seen) => isUnseen(seen, pr))
  const isOver = pr.state === "merged" || pr.state === "closed"
  const isStale = !isOver && now.getTime() - pr.updatedAt.getTime() > STALE_MS

  return (
    <TableRow className="group/row relative border-0 odd:bg-muted/45 hover:bg-muted has-[a:focus-visible]:bg-muted motion-reduce:transition-none [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg">
      <TableCell className="py-2 pl-3">
        {isNew ? (
          <span
            aria-label="Something new"
            className="absolute top-1/2 left-1.5 size-1.5 -translate-y-1/2 rounded-full bg-usage"
            role="img"
          />
        ) : null}
        <span className="flex justify-center">
          <PersonAvatar className="size-7" person={pr.author} />
        </span>
      </TableCell>
      <TableCell className="py-2">
        <Link
          {...pullRequestLink(pr.url)}
          {...preload}
          className="block outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset"
          data-pull-request={pr.url}
          draggable={false}
          onAuxClick={(event) => {
            if (event.button !== 1) return
            event.preventDefault()
            openInBackground(pr.url)
          }}
          onClick={linkClick(pr.url)}
          onDoubleClick={() => keep(pr.url)}
          // A middle click doesn't start the browser's autoscroll.
          onMouseDown={(event) => {
            if (event.button === 1) event.preventDefault()
          }}
          title={pr.title}
        >
          <span
            className={cn(
              "block truncate text-sm font-medium",
              // What is over stays quieter than what is open.
              isOver && "text-muted-foreground"
            )}
          >
            {pr.title}
          </span>
          {/* The number always shows, however long the rest is. */}
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            <span className="truncate">
              {pr.author ? `${pr.author.login} · ` : ""}
              {pr.repository}
            </span>
            <span className="shrink-0">#{pr.number}</span>
            <span className="flex shrink-0 pl-1 empty:hidden">
              <ConflictsBadge mergeable={pr.mergeable} state={pr.state} />
            </span>
          </span>
        </Link>
      </TableCell>
      {hasStacks ? (
        <TableCell className="hidden @[720px]:table-cell">
          {stack ? (
            <span
              className="flex items-center justify-end gap-1.5 tabular-nums"
              title={`${stack.position} of ${stack.total} in its stack`}
            >
              <Layers
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
              {stack.position}/{stack.total}
            </span>
          ) : null}
        </TableCell>
      ) : null}
      <TableCell className="hidden @[560px]:table-cell">
        <Centered>
          <ReviewMark pr={pr} />
        </Centered>
      </TableCell>
      <TableCell className="px-1">
        <Centered>
          <ChecksMark checks={pr.checks} />
        </Centered>
      </TableCell>
      <TableCell className="px-1">
        <Centered>
          <PullRequestIcon
            className="size-4"
            mergeable={pr.mergeable}
            state={pr.state}
          />
        </Centered>
      </TableCell>
      <TableCell className="hidden text-right tabular-nums @[560px]:table-cell">
        <span className="text-success">+{pr.additions}</span>
        <span className="text-muted-foreground"> / </span>
        <span className="text-destructive">−{pr.deletions}</span>
      </TableCell>
      <TableCell
        className={cn(
          "pr-3 text-right tabular-nums",
          isStale ? "text-destructive" : "text-muted-foreground"
        )}
        title={`${isStale ? "Nothing new for over a month. " : ""}Updated ${pr.updatedAt.toLocaleString()}`}
      >
        {formatRelativeTime(pr.updatedAt, now)}
      </TableCell>
    </TableRow>
  )
}

function Centered({ children }: { children: ReactNode }) {
  return <span className="flex justify-center">{children}</span>
}

function None({ label }: { label: string }) {
  return (
    <Named label={label}>
      <Minus className="size-4 text-muted-foreground/60" />
    </Named>
  )
}

/** How its review is going. A draft doesn't wait for one yet. */
function ReviewMark({ pr }: { pr: PullRequestSummary }) {
  if (pr.reviewDecision === "approved") {
    return (
      <Named label="Approved">
        <CircleCheck className="size-4 text-success" />
      </Named>
    )
  }
  if (pr.reviewDecision === "changes_requested") {
    return (
      <Named label="Changes requested">
        <CircleX className="size-4 text-destructive" />
      </Named>
    )
  }
  if (pr.state === "draft") {
    return (
      <Named label="Still a draft">
        <SquarePen className="size-4 text-muted-foreground" />
      </Named>
    )
  }
  if (pr.reviewDecision === "review_required" && pr.state === "open") {
    return (
      <Named label="Waiting for a review">
        <Clock className="size-4 text-muted-foreground" />
      </Named>
    )
  }
  return <None label="No review needed" />
}

function ChecksMark({ checks }: { checks: PullRequestSummary["checks"] }) {
  if (checks === "passing") {
    return (
      <Named label="Checks passed">
        <CircleCheck className="size-4 text-success" />
      </Named>
    )
  }
  if (checks === "failing") {
    return (
      <Named label="Checks failed">
        <CircleX className="size-4 text-destructive" />
      </Named>
    )
  }
  if (checks === "pending") {
    return (
      <Named label="Checks running">
        <WorkingRing className="size-4" />
      </Named>
    )
  }
  return <None label="No checks" />
}

interface NamedProps {
  label: string
  children: ReactNode
}

/** An icon with its meaning in words. */
function Named({ label, children }: NamedProps) {
  return (
    <span aria-label={label} className="flex" role="img" title={label}>
      {children}
    </span>
  )
}
