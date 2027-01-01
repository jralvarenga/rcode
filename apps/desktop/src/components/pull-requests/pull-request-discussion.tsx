import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { ArrowRight, MessageSquareText } from "lucide-react"
import { Markdown } from "@/components/chat/reply/markdown"
import { CommentComposer } from "@/components/comments/comment-composer"
import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { ReviewStateIcon } from "@/components/pull-requests/status-icons"
import { pullRequestComment } from "@/lib/pull-requests/comment"
import { commentOnPullRequest } from "@/lib/pull-requests/queries"
import { formatRelativeTime } from "@/lib/utils"
import type { PullRequestDetail } from "@/models/pull-request"

interface Props {
  pr: PullRequestDetail
  onOpenFiles: () => void
}

const reviewWords: Record<string, string> = {
  approved: "approved these changes",
  changes_requested: "requested changes",
  commented: "reviewed",
  dismissed: "had a review dismissed",
}

/**
 * Everything said about it in order, on one thread line. Comments on lines
 * stay in the diff, where they make sense, and a last row says how many
 * there are. A new comment goes at the end.
 */
export function PullRequestDiscussion({ pr, onOpenFiles }: Props) {
  const now = new Date()
  const lineComments = pr.threads.reduce(
    (sum, thread) => sum + (thread.commentCount ?? thread.comments.length),
    0
  )
  const unresolved = pr.threads.filter((thread) => !thread.resolved).length

  return (
    <div className="flex flex-col gap-6">
      {!pr.timeline.length && !lineComments ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : null}
      <ol className="relative flex flex-col gap-6 before:absolute before:top-3 before:bottom-3 before:left-[11px] before:w-px before:bg-border empty:hidden">
        {pr.timeline.map((event, index) => {
          const hasBody = Boolean(cleanBody(event.body).trim())
          return (
            <Entry index={index} key={event.id}>
              <span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-background">
                {event.kind === "review" ? (
                  <ReviewStateIcon state={event.state} />
                ) : (
                  <PersonAvatar className="size-6" person={event.person} />
                )}
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <p className="flex min-h-6 flex-wrap items-center gap-x-1.5 text-sm">
                  <span className="font-medium">
                    {event.person?.login ?? "Someone"}
                  </span>
                  <span className="text-muted-foreground">
                    {event.kind === "review"
                      ? (reviewWords[event.state ?? ""] ?? "reviewed")
                      : "commented"}{" "}
                    {formatRelativeTime(event.at, now)} ago
                  </span>
                </p>
                {hasBody ? (
                  <div
                    className={cn(
                      "rounded-xl border border-border px-4 py-3",
                      event.state === "changes_requested" &&
                        "border-destructive/30",
                      event.state === "approved" && "border-success/30"
                    )}
                  >
                    <Markdown
                      baseUrl={pr.url}
                      isStreaming={false}
                      look="document"
                      text={cleanBody(event.body)}
                    />
                  </div>
                ) : null}
              </div>
            </Entry>
          )
        })}

        {lineComments ? (
          <Entry index={pr.timeline.length}>
            <span className="relative flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <MessageSquareText aria-hidden="true" className="size-3" />
            </span>
            <div className="flex min-h-6 flex-1 flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>
                {lineComments} {lineComments === 1 ? "comment" : "comments"} on
                lines
                {unresolved ? `, ${unresolved} not resolved` : ", all resolved"}
              </span>
              <Button onClick={onOpenFiles} size="xs" variant="ghost">
                See them in the diff
                <ArrowRight aria-hidden="true" />
              </Button>
            </div>
          </Entry>
        ) : null}
      </ol>
      {pr.canComment ? (
        <CommentComposer
          count={pr.timeline.filter(({ kind }) => kind === "comment").length}
          send={(text, files) => commentOnPullRequest(pr.url, text, files)}
          target={pullRequestComment(pr)}
        />
      ) : null}
    </div>
  )
}

function Entry({
  index,
  children,
}: {
  index: number
  children: React.ReactNode
}) {
  return (
    <li
      className="flex animate-appear gap-3 motion-reduce:animate-none"
      style={{ ["--appear-delay" as string]: `${Math.min(index, 10) * 40}ms` }}
    >
      {children}
    </li>
  )
}

/** Drops the HTML comments bots leave to find their own text again. */
export function cleanBody(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, "").trim()
}
