import { TableCell, TableRow } from "@repo/ui/components/table"
import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import { MessageSquareText } from "lucide-react"

import { IssueStateIcon } from "@/components/issues/issue-state-icon"
import { LabelDot } from "@/components/issues/label-dot"
import { PriorityIcon } from "@/components/issues/priority-icon"
import { TrackerIcon } from "@/components/issues/tracker-icon"
import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { usePreloadIssue } from "@/hooks/issues/use-preload-issue"
import { formatDay, isPast, readDate } from "@/lib/issues/dates"
import { issueLink } from "@/lib/issues/links"
import { isUnseenIssue, useSeenIssues } from "@/lib/issues/seen"
import { formatKey, trackerName } from "@/lib/issues/trackers"
import { formatRelativeTime } from "@/lib/utils"
import type { IssueSummary } from "@/models/issue"

const LABELS_SHOWN = 2
const PEOPLE_SHOWN = 3

interface Props {
  issue: IssueSummary
  /** Whether its section has a column for the priorities. */
  hasPriorities: boolean
  now: Date
  /** Whether to say which tracker it's on, when more than one is connected. */
  showsTracker: boolean
}

/** One issue. The whole row is the link that opens it in a tab. */
export function IssueRow({ issue, hasPriorities, now, showsTracker }: Props) {
  const { linkClick, keep, openInBackground } = useTabActions()
  const preload = usePreloadIssue(issue.url)
  const isNew = useSeenIssues((seen) => isUnseenIssue(seen, issue))
  const isOver = issue.state.category === "closed"
  const due = isOver ? undefined : readDate(issue.dueAt)
  const isLate = due !== undefined && isPast(due, now)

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
          <IssueStateIcon className="size-4" state={issue.state} />
        </span>
      </TableCell>
      <TableCell className="py-2">
        <Link
          {...issueLink(issue.url)}
          {...preload}
          className="block outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring/60 focus-visible:after:ring-inset"
          data-issue={issue.url}
          draggable={false}
          onAuxClick={(event) => {
            if (event.button !== 1) return
            event.preventDefault()
            openInBackground(issue.url)
          }}
          onClick={linkClick(issue.url)}
          onDoubleClick={() => keep(issue.url)}
          // A middle click doesn't start the browser's autoscroll.
          onMouseDown={(event) => {
            if (event.button === 1) event.preventDefault()
          }}
          title={issue.title}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span
              className={cn(
                "min-w-0 truncate text-sm font-medium",
                // What is over stays quieter than what is open.
                isOver && "text-muted-foreground"
              )}
            >
              {issue.title}
            </span>
            <Labels labels={issue.labels} />
          </span>
          {/* The key always shows, however long the rest is. */}
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            {showsTracker ? (
              <span
                aria-label={trackerName(issue.tracker)}
                className="flex shrink-0 pr-0.5"
                role="img"
                title={trackerName(issue.tracker)}
              >
                <TrackerIcon className="size-3.5" tracker={issue.tracker} />
              </span>
            ) : null}
            <span className="truncate">{issue.place}</span>
            <span className="shrink-0">{formatKey(issue)}</span>
            <span className="truncate">· {issue.state.name}</span>
            {due ? (
              <span
                className={cn("shrink-0", isLate && "text-destructive")}
                title={isLate ? "Its due date has passed" : undefined}
              >
                · Due {formatDay(due, now)}
              </span>
            ) : null}
          </span>
        </Link>
      </TableCell>
      {hasPriorities ? (
        <TableCell className="px-1">
          <span className="flex justify-center">
            <PriorityIcon level={issue.priority} tracker={issue.tracker} />
          </span>
        </TableCell>
      ) : null}
      <TableCell className="hidden @[560px]:table-cell">
        <Assignees people={issue.assignees} />
      </TableCell>
      <TableCell className="hidden text-muted-foreground tabular-nums @[560px]:table-cell">
        {issue.commentCount ? (
          <span
            className="flex items-center justify-end gap-1"
            title={`${issue.commentCount} ${issue.commentCount === 1 ? "comment" : "comments"}`}
          >
            <MessageSquareText aria-hidden="true" className="size-3.5" />
            {issue.commentCount}
          </span>
        ) : null}
      </TableCell>
      <TableCell
        className="pr-3 text-right text-muted-foreground tabular-nums"
        title={`Updated ${issue.updatedAt.toLocaleString()}`}
      >
        {formatRelativeTime(issue.updatedAt, now)}
      </TableCell>
    </TableRow>
  )
}

function Labels({ labels }: Pick<IssueSummary, "labels">) {
  if (!labels.length) return null
  const rest = labels.length - LABELS_SHOWN
  return (
    <span
      className="hidden max-w-2/5 shrink-0 items-center gap-1 @[820px]:flex"
      title={labels.map(({ name }) => name).join(", ")}
    >
      {labels.slice(0, LABELS_SHOWN).map(({ name, color }) => (
        <span
          className="flex min-w-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs"
          key={name}
        >
          <LabelDot color={color} />
          <span className="truncate">{name}</span>
        </span>
      ))}
      {rest > 0 ? (
        <span className="shrink-0 text-xs text-muted-foreground">+{rest}</span>
      ) : null}
    </span>
  )
}

function Assignees({ people }: { people: IssueSummary["assignees"] }) {
  if (!people.length) return null
  const names = people.map(({ login }) => login).join(", ")
  return (
    <span
      aria-label={`Assigned to ${names}`}
      className="flex justify-center -space-x-1.5"
      role="img"
      title={names}
    >
      {people.slice(0, PEOPLE_SHOWN).map((person) => (
        <PersonAvatar
          className="size-6 ring-2 ring-card"
          key={person.id ?? person.login}
          person={person}
        />
      ))}
    </span>
  )
}
