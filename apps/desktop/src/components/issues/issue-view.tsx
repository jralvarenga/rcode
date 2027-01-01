import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { ArrowUpRight } from "lucide-react"
import { useEffect } from "react"

import { CommentDrop } from "@/components/comments/comment-drop"
import { IssueMenu } from "@/components/issues/issue-menu"
import { IssueOverview } from "@/components/issues/issue-overview"
import { TrackerIcon } from "@/components/issues/tracker-icon"
import { LoadFailed } from "@/components/load-failed"
import { useIssueAccountOf } from "@/hooks/issues/use-issue-accounts"
import { useSettings } from "@/hooks/use-settings"
import { openLink } from "@/lib/external"
import { issueAccountKey } from "@/lib/issues/accounts"
import { issueComment } from "@/lib/issues/comment"
import { readIssueUrl } from "@/lib/issues/links"
import { findListedIssue, issueDetailOptions } from "@/lib/issues/queries"
import { markIssueSeen } from "@/lib/issues/seen"
import { formatKey, trackerWords } from "@/lib/issues/trackers"
import type { IssueDetail, IssueSummary } from "@/models/issue"

interface Props {
  url: string
}

/** One issue of any tracker: what it says, what was said, and how it stands. */
export function IssueView({ url }: Props) {
  const { account, isKnown } = useIssueAccountOf(url)
  const { open: openSettings } = useSettings()
  const key = account && issueAccountKey(account)
  const tracker = readIssueUrl(url)?.tracker ?? "github"
  const { term, name } = trackerWords(tracker)
  const detail = useQuery({
    ...issueDetailOptions(url, key),
    enabled: isTauri() && Boolean(key),
    meta: { errorTitle: `Couldn’t read the ${term}` },
  })
  // What is on the page has been seen, so the list stops marking it as new.
  const updatedAt = detail.data?.updatedAt.getTime()
  useEffect(() => {
    if (updatedAt !== undefined) markIssueSeen(url, updatedAt)
  }, [url, updatedAt])

  if (!isTauri()) {
    return (
      <p className="p-6 text-sm text-muted-foreground">
        Open rcode to view this {term}.
      </p>
    )
  }
  if (isKnown && !account) {
    return (
      <div className="flex flex-col items-start gap-3 p-6 text-sm text-muted-foreground">
        Connect {name} in Settings → Accounts to view this {term}.
        <Button
          onClick={() => openSettings("accounts")}
          size="sm"
          variant="outline"
        >
          Open Accounts
        </Button>
      </div>
    )
  }
  if (detail.error && !detail.data) {
    return (
      <LoadFailed
        actions={
          <Button onClick={() => openLink(url)} size="xs" variant="ghost">
            Open on {name}
            <ArrowUpRight aria-hidden="true" />
          </Button>
        }
        className="p-6"
        refetch={detail.refetch}
        title={`Couldn’t read the ${term}`}
      >
        This {term} isn’t available right now.
      </LoadFailed>
    )
  }
  // What the list knows shows at once.
  const issue = detail.data ?? findListedIssue(url, account)
  if (!issue) return <ViewSkeleton term={term} />
  return <Loaded detail={detail.data} issue={issue} key={`${url} ${key}`} />
}

interface LoadedProps {
  issue: IssueSummary
  /** Everything about it, once it's read. */
  detail: IssueDetail | undefined
}

function Loaded({ issue, detail }: LoadedProps) {
  const { name } = trackerWords(issue.tracker)
  return (
    <CommentDrop
      target={detail?.permissions.comment ? issueComment(detail) : undefined}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/60 px-4">
        <Button
          className="group/link h-auto min-w-0 shrink justify-start gap-2 px-1 font-normal text-muted-foreground hover:text-foreground"
          onClick={() => openLink(issue.url)}
          title={`Open on ${name}`}
          variant="link"
        >
          <TrackerIcon tracker={issue.tracker} />
          <span className="truncate">{issue.place}</span>
          <span className="shrink-0 font-mono text-xs">{formatKey(issue)}</span>
          <ArrowUpRight
            aria-hidden="true"
            className="size-3.5 opacity-60 transition-opacity duration-100 group-hover/link:opacity-100"
          />
        </Button>
        <span className="ml-auto flex shrink-0 items-center gap-1">
          {detail ? (
            <IssueMenu issue={detail} />
          ) : (
            // They act on what the tracker says now, so they wait for it.
            <>
              <Skeleton className="h-8 w-22 rounded-lg" />
              <Skeleton className="size-8 rounded-lg" />
            </>
          )}
        </span>
      </div>
      <div className="min-h-0 flex-1 scroll-fade overflow-y-auto has-[.rcode-editor-inline]:[--scroll-fade-mask:none]">
        <IssueOverview detail={detail} issue={issue} />
      </div>
    </CommentDrop>
  )
}

function ViewSkeleton({ term }: { term: string }) {
  return (
    <div
      aria-label={`Reading the ${term}`}
      className="flex flex-col gap-4 px-6 pt-5"
      role="status"
    >
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-8 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <div className="flex flex-col gap-3 pt-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    </div>
  )
}
