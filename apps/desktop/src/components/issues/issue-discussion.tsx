import { Badge } from "@repo/ui/components/badge"
import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import {
  ArrowUpRight,
  CircleCheck,
  CircleDot,
  type LucideIcon,
  Pencil,
  StickyNote,
  Tag,
  UserRound,
} from "lucide-react"

import { Markdown } from "@/components/chat/reply/markdown"
import { CommentComposer } from "@/components/comments/comment-composer"
import { IssueReactions } from "@/components/issues/issue-reactions"
import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { cleanBody } from "@/components/pull-requests/pull-request-discussion"
import { useOlderComments } from "@/hooks/issues/use-older-comments"
import { openLink } from "@/lib/external"
import { fromMarkdown, toMarkdown } from "@/lib/issues/bodies"
import { issueComment } from "@/lib/issues/comment"
import { changeIssue, commentWithFiles } from "@/lib/issues/queries"
import { issueTimeline } from "@/lib/issues/timeline"
import { formatRelativeTime } from "@/lib/utils"
import type { IssueComment, IssueDetail, IssueEvent } from "@/models/issue"

/** What each thing that happened reads like, before what it's about. */
const eventWords: Record<IssueEvent["kind"], string> = {
  closed: "closed it",
  reopened: "reopened it",
  stateChanged: "moved it to",
  labeled: "added the label",
  unlabeled: "removed the label",
  assigned: "assigned",
  unassigned: "unassigned",
  renamed: "renamed it to",
  referenced: "mentioned it in",
  note: "",
}

const eventIcons: Record<IssueEvent["kind"], LucideIcon> = {
  closed: CircleCheck,
  reopened: CircleDot,
  stateChanged: CircleDot,
  labeled: Tag,
  unlabeled: Tag,
  assigned: UserRound,
  unassigned: UserRound,
  renamed: Pencil,
  referenced: ArrowUpRight,
  note: StickyNote,
}

interface Props {
  issue: IssueDetail
}

/** What was said and what happened, in order on one line, then a new comment. */
export function IssueDiscussion({ issue }: Props) {
  const now = new Date()
  const older = useOlderComments(issue)
  const timeline = issueTimeline({
    comments: older.comments,
    events: issue.events,
    hasOlderComments: older.hasOlder,
  })
  return (
    <div className="flex flex-col gap-6">
      {older.hasOlder ? (
        <Button
          className="self-start"
          disabled={older.isLoading}
          onClick={() => void older.load()}
          size="sm"
          variant="outline"
        >
          {older.isLoading ? <Spinner /> : null}
          {older.isLoading ? "Reading older comments…" : "Load older comments"}
        </Button>
      ) : null}
      {timeline.length ? (
        <ol className="relative flex flex-col gap-6 before:absolute before:top-3 before:bottom-3 before:left-[11px] before:w-px before:bg-border">
          {timeline.map((item, index) => (
            <li
              className="flex animate-appear gap-3 motion-reduce:animate-none"
              key={`${item.type}:${item.entry.id}`}
              style={{
                ["--appear-delay" as string]: `${Math.min(index, 10) * 40}ms`,
              }}
            >
              {item.type === "comment" ? (
                <Comment comment={item.entry} issue={issue} now={now} />
              ) : (
                <Event event={item.entry} now={now} />
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      )}
      {issue.permissions.comment ? (
        <CommentComposer
          count={issue.comments.length}
          isInternal={issue.commentsInternally}
          send={(text, files) => {
            const body = fromMarkdown(text, issue.format)
            return files.length
              ? commentWithFiles(issue.url, body, files)
              : changeIssue(issue.url, { kind: "comment", body })
          }}
          target={issueComment(issue)}
        />
      ) : null}
    </div>
  )
}

interface CommentProps {
  comment: IssueComment
  issue: IssueDetail
  now: Date
}

function Comment({ comment, issue, now }: CommentProps) {
  const body = cleanBody(toMarkdown(comment.body, issue.format))
  return (
    <>
      <span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-background">
        <PersonAvatar className="size-6" person={comment.person} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="flex min-h-6 flex-wrap items-center gap-x-1.5 text-sm">
          <span className="font-medium">
            {comment.person?.login ?? "Someone"}
          </span>
          <span
            className="text-muted-foreground"
            title={comment.at.toLocaleString()}
          >
            commented {formatRelativeTime(comment.at, now)} ago
          </span>
          {comment.isInternal ? (
            <Badge className="bg-warning/10 text-warning">Internal</Badge>
          ) : null}
        </p>
        {body ? (
          <div className="rounded-xl border border-border px-4 py-3">
            <Markdown
              baseUrl={issue.url}
              isStreaming={false}
              look="document"
              text={body}
            />
          </div>
        ) : null}
        <IssueReactions
          comment={comment.id}
          issue={issue}
          reactions={comment.reactions}
        />
      </div>
    </>
  )
}

function Event({ event, now }: { event: IssueEvent; now: Date }) {
  const Icon = eventIcons[event.kind]
  const { url, detail } = event
  return (
    <>
      <span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon aria-hidden="true" className="size-3" />
      </span>
      <p className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">
          {event.person?.login ?? "Someone"}
        </span>
        {eventWords[event.kind]}
        {url ? (
          <button
            className="min-w-0 truncate rounded-xs text-link underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={() => openLink(url)}
            type="button"
          >
            {detail ?? "a link"}
          </button>
        ) : detail ? (
          <span className="min-w-0 wrap-anywhere text-foreground">
            {detail}
          </span>
        ) : null}
        <span title={event.at.toLocaleString()}>
          {formatRelativeTime(event.at, now)} ago
        </span>
      </p>
    </>
  )
}
