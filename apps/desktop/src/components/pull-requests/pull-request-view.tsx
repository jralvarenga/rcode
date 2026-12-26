import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/ui/components/tabs"
import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { ArrowUpRight, MessageSquareText } from "lucide-react"
import { useEffect } from "react"

import { LoadFailed } from "@/components/load-failed"
import { MergeButton } from "@/components/pull-requests/merge-button"
import { PullRequestFiles } from "@/components/pull-requests/pull-request-files"
import { PullRequestMenu } from "@/components/pull-requests/pull-request-menu"
import { PullRequestOverview } from "@/components/pull-requests/pull-request-overview"
import { ResolveConflictsButton } from "@/components/pull-requests/resolve-conflicts-button"
import { ReviewButton } from "@/components/pull-requests/review-button"
import { useGithubAccount } from "@/hooks/pull-requests/use-pull-request-inbox"
import { openLink } from "@/lib/external"
import { hasConflicts } from "@/lib/pull-requests/conflicts"
import type { PullRequestTab } from "@/lib/pull-requests/links"
import { preloadDiff } from "@/lib/pull-requests/preload"
import {
  findListed,
  pullRequestDetailOptions,
  pullRequestPreviewOptions,
} from "@/lib/pull-requests/queries"
import { threadsByFile } from "@/lib/pull-requests/readiness"
import { markSeen } from "@/lib/pull-requests/seen"
import type {
  PullRequestDetail,
  PullRequestPreview,
} from "@/models/pull-request"

interface Props {
  url: string
  tab: PullRequestTab
  onTab: (tab: PullRequestTab) => void
  /** Opens another pull request, one of its stack. */
  onOpen: (url: string) => void
}

/** One pull request: its overview, and its changed files apart. */
export function PullRequestView({ url, tab, onTab, onOpen }: Props) {
  const github = useGithubAccount()
  const account = github?.isSignedIn ? github.key : undefined
  const detail = useQuery({
    ...pullRequestDetailOptions(url, account),
    enabled: isTauri() && Boolean(account),
    meta: { errorTitle: "Couldn’t read the pull request" },
  })
  // What is on the page has been seen, so the list stops marking it as new.
  const updatedAt = detail.data?.updatedAt.getTime()
  useEffect(() => {
    if (updatedAt !== undefined) markSeen(url, updatedAt)
  }, [url, updatedAt])

  // What the list knows shows at once. One it doesn't have is asked for.
  const listed = detail.data ? undefined : findListed(url, account)
  const asked = useQuery({
    ...pullRequestPreviewOptions(url, account),
    enabled: isTauri() && Boolean(account) && !detail.data && !listed,
  })
  const summary = listed ?? asked.data
  const pr = detail.data ?? summary

  // The diff is read before anyone goes to Files changed.
  const headSha = pr?.headSha
  useEffect(() => {
    if (headSha && account) preloadDiff(url, headSha, account)
  }, [url, headSha, account])

  if (!isTauri())
    return (
      <p className="p-6 text-sm text-muted-foreground">
        Open rcode to view this pull request.
      </p>
    )

  if (github && !github.isSignedIn)
    return (
      <p className="p-6 text-sm text-muted-foreground">
        Sign in to GitHub in Settings to view this pull request.
      </p>
    )

  if (detail.error && !detail.data) {
    return (
      <LoadFailed
        actions={
          <Button onClick={() => openLink(url)} size="xs" variant="ghost">
            Open on GitHub
            <ArrowUpRight aria-hidden="true" />
          </Button>
        }
        className="p-6"
        refetch={detail.refetch}
        title="Couldn’t read the pull request"
      >
        This pull request isn’t available right now.
      </LoadFailed>
    )
  }
  if (!pr) return <DetailSkeleton />
  return (
    <Loaded
      detail={detail.data}
      key={JSON.stringify([url, account])}
      onOpen={onOpen}
      onTab={onTab}
      pr={pr}
      tab={tab}
    />
  )
}

interface LoadedProps extends Omit<Props, "url"> {
  pr: PullRequestPreview
  /** Everything about it, once it's read. */
  detail: PullRequestDetail | undefined
}

function Loaded({ pr, detail, tab, onTab, onOpen }: LoadedProps) {
  const threads = [...threadsByFile(detail?.threads ?? []).values()].flat()
  const isFiles = tab === "files"
  const lineComments = threads.reduce(
    (sum, thread) => sum + (thread.commentCount ?? thread.comments.length),
    0
  )
  const unresolved = threads.filter((thread) => !thread.resolved).length

  return (
    <Tabs
      className="flex min-h-0 flex-1 flex-col gap-0"
      onValueChange={(value) => onTab(value as PullRequestTab)}
      value={tab}
    >
      {/* The toolbar stays, so the files are always one click away. */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/60 px-4">
        <TabsList className="h-8 shrink-0">
          <TabsTrigger className="h-7 px-2.5" value="overview">
            Overview
          </TabsTrigger>
          <TabsTrigger className="h-7 px-2.5" value="files">
            Files changed
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {pr.changedFiles}
            </span>
          </TabsTrigger>
        </TabsList>
        <div className="flex min-w-0 flex-1">
          {isFiles ? (
            <Button
              className="h-auto min-w-0 shrink animate-appear justify-start px-1 font-normal text-muted-foreground hover:text-foreground motion-reduce:animate-none"
              onClick={() => openLink(pr.url)}
              title={`${pr.title}\nOpen on GitHub`}
              variant="link"
            >
              <span className="truncate">
                <span className="font-mono text-xs">#{pr.number}</span>{" "}
                {pr.title}
              </span>
            </Button>
          ) : null}
        </div>
        <span className="flex shrink-0 items-center gap-1">
          {lineComments ? (
            <Button
              onClick={() => onTab("files")}
              size="sm"
              title={`${lineComments} ${lineComments === 1 ? "comment" : "comments"} on lines${unresolved ? `, ${unresolved} not resolved` : ""}`}
              variant="ghost"
            >
              <MessageSquareText aria-hidden="true" />
              <span className="font-mono text-xs tabular-nums">
                {unresolved || lineComments}
              </span>
            </Button>
          ) : null}
          {detail ? (
            <>
              {hasConflicts(detail) ? (
                <ResolveConflictsButton pr={detail} />
              ) : (
                <MergeButton key={`merge ${pr.url}`} pr={detail} />
              )}
              <ReviewButton key={pr.url} pr={detail} />
              <PullRequestMenu key={`menu ${pr.url}`} pr={detail} />
            </>
          ) : (
            // They act on what GitHub says now, so they wait for it.
            <>
              <Skeleton className="h-8 w-22 rounded-lg" />
              <Skeleton className="size-8 rounded-lg" />
            </>
          )}
        </span>
      </div>

      <TabsContent
        // The editor's toolbar and Save stick to the edges, where the
        // fade would dim them.
        className="min-h-0 scroll-fade overflow-y-auto has-[.rcode-editor-inline]:[--scroll-fade-mask:none]"
        value="overview"
      >
        <PullRequestOverview
          detail={detail}
          onOpen={onOpen}
          onOpenFiles={() => onTab("files")}
          pr={pr}
        />
      </TabsContent>
      <TabsContent className="flex min-h-0 flex-1 flex-col" value="files">
        <PullRequestFiles detail={detail} pr={pr} />
      </TabsContent>
    </Tabs>
  )
}

function DetailSkeleton() {
  return (
    <div
      aria-label="Reading the pull request"
      className="flex flex-col gap-4 px-6 pt-5"
      role="status"
    >
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-8 w-3/4" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-10 w-full rounded-xl" />
      <div className="flex flex-col gap-3 pt-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    </div>
  )
}
