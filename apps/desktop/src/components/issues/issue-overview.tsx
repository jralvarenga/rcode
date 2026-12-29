import { Skeleton } from "@repo/ui/components/skeleton"

import { IssueDescription } from "@/components/issues/issue-description"
import { IssueDiscussion } from "@/components/issues/issue-discussion"
import { IssueReactions } from "@/components/issues/issue-reactions"
import { IssueSidebar } from "@/components/issues/issue-sidebar"
import { IssueStateMenu } from "@/components/issues/issue-state-menu"
import { IssueTitle } from "@/components/issues/issue-title"
import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { PullRequestSection } from "@/components/pull-requests/pull-request-section"
import { formatRelativeTime } from "@/lib/utils"
import type { IssueDetail, IssueSummary } from "@/models/issue"

interface Props {
  issue: IssueSummary
  /** The rest of it, which shows as it comes in. */
  detail: IssueDetail | undefined
}

/**
 * What it says and what was said on the left, and how it stands on the right,
 * like a pull request's. A narrow pane puts the status after the description.
 */
export function IssueOverview({ issue, detail }: Props) {
  const status = detail ? <IssueSidebar issue={detail} /> : <StatusSkeleton />
  return (
    <div className="@container mx-auto flex w-full max-w-[1240px] flex-col px-6 pt-5 pb-16">
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 @[880px]:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Header detail={detail} issue={issue} />
          <IssueDescription detail={detail} issue={issue} />
          {detail ? (
            <IssueReactions issue={detail} reactions={detail.reactions} />
          ) : null}
          <div className="@[880px]:hidden">{status}</div>
          <PullRequestSection
            meta={countComments(issue, detail) || undefined}
            title="Discussion"
          >
            {detail ? (
              <IssueDiscussion issue={detail} />
            ) : (
              <DiscussionSkeleton />
            )}
          </PullRequestSection>
        </div>
        <div className="hidden @[880px]:block">
          <div className="sticky top-5">{status}</div>
        </div>
      </div>
    </div>
  )
}

/** How many there are, or that there are more than the ones read. */
function countComments(
  issue: IssueSummary,
  detail: IssueDetail | undefined
): number | string | null {
  if (!detail) return issue.commentCount
  const read = detail.comments.length
  return detail.olderComments ? (detail.commentCount ?? `${read}+`) : read
}

function Header({ issue, detail }: Props) {
  const now = new Date()
  const { author, createdAt, updatedAt, closedAt } = issue
  return (
    <header className="flex animate-appear flex-col items-start gap-2 motion-reduce:animate-none">
      <IssueStateMenu detail={detail} issue={issue} />
      <div className="w-full">
        <IssueTitle canEdit={detail?.permissions.edit ?? false} issue={issue} />
      </div>
      <div className="mt-1 flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <PersonAvatar className="size-6" person={author} />
        <span className="font-medium text-foreground">
          {author?.login ?? "Someone"}
        </span>
        <span title={createdAt.toLocaleString()}>
          opened it {formatRelativeTime(createdAt, now)} ago
        </span>
        <span className="ml-auto">
          {closedAt && issue.state.category === "closed"
            ? `Closed ${formatRelativeTime(closedAt, now)} ago`
            : `Updated ${formatRelativeTime(updatedAt, now)} ago`}
        </span>
      </div>
    </header>
  )
}

function StatusSkeleton() {
  return (
    <div
      aria-label="Reading how it stands"
      className="flex flex-col gap-6"
      role="status"
    >
      {[1, 2, 1].map((rows, group) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: they never move
        <div className="flex flex-col gap-3 pt-1" key={group}>
          <Skeleton className="h-4 w-20" />
          {Array.from({ length: rows }, (_, row) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: they never move
            <div className="flex items-center gap-2.5" key={row}>
              <Skeleton className="size-5 rounded-full" />
              <Skeleton className="h-4 w-28" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function DiscussionSkeleton() {
  return (
    <div
      aria-label="Reading the discussion"
      className="flex gap-3 py-1"
      role="status"
    >
      <Skeleton className="size-6 shrink-0 rounded-full" />
      <div className="flex flex-1 flex-col gap-2.5 pt-1">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-4 w-4/5" />
        <Skeleton className="h-4 w-3/5" />
      </div>
    </div>
  )
}
