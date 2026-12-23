import { Button } from "@repo/ui/components/button"
import { Kbd } from "@repo/ui/components/kbd"
import { Skeleton } from "@repo/ui/components/skeleton"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/ui/components/tabs"
import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import {
  ArrowLeft,
  ArrowUpRight,
  MessageSquareText,
  PanelLeft,
} from "lucide-react"

import { MergeButton } from "@/components/pull-requests/merge-button"
import { PullRequestFiles } from "@/components/pull-requests/pull-request-files"
import { PullRequestMenu } from "@/components/pull-requests/pull-request-menu"
import { PullRequestOverview } from "@/components/pull-requests/pull-request-overview"
import { ReviewButton } from "@/components/pull-requests/review-button"
import { openExternal } from "@/lib/external"
import { pullRequestDetailOptions } from "@/lib/pull-requests/queries"
import type { PullRequestDetail } from "@/models/pull-request"
import type { PullRequestTab } from "@/routes/pull-requests"

interface Props {
  url: string
  tab: PullRequestTab
  onTab: (tab: PullRequestTab) => void
  onBack: () => void
  /** Opens another pull request, one of its stack. */
  onOpen: (url: string) => void
  /** Shows or hides the list, on both tabs. */
  onToggleList?: () => void
  isListShown: boolean
}

/** One pull request: its overview, and its changed files apart. */
export function PullRequestView({
  url,
  tab,
  onTab,
  onBack,
  onOpen,
  onToggleList,
  isListShown,
}: Props) {
  const detail = useQuery({
    ...pullRequestDetailOptions(url),
    enabled: isTauri(),
  })

  if (detail.error) {
    return (
      <div className="flex flex-col items-start gap-3 p-6 text-sm text-muted-foreground">
        <BackButton onBack={onBack} />
        {detail.error.message}
        <div className="flex gap-2">
          <Button onClick={() => detail.refetch()} size="xs" variant="outline">
            Try again
          </Button>
          <Button
            onClick={() => void openExternal(url)}
            size="xs"
            variant="ghost"
          >
            Open on GitHub
            <ArrowUpRight aria-hidden="true" />
          </Button>
        </div>
      </div>
    )
  }
  if (!detail.data) return <DetailSkeleton onBack={onBack} />
  return (
    <Loaded
      isListShown={isListShown}
      onBack={onBack}
      onOpen={onOpen}
      onTab={onTab}
      onToggleList={onToggleList}
      pr={detail.data}
      tab={tab}
    />
  )
}

interface LoadedProps extends Omit<Props, "url"> {
  pr: PullRequestDetail
}

function Loaded({
  pr,
  tab,
  onTab,
  onBack,
  onOpen,
  onToggleList,
  isListShown,
}: LoadedProps) {
  const isFiles = tab === "files"
  const lineComments = pr.threads.reduce(
    (sum, thread) => sum + thread.comments.length,
    0
  )
  const unresolved = pr.threads.filter((thread) => !thread.resolved).length

  return (
    <Tabs
      className="flex min-h-0 flex-1 flex-col gap-0"
      onValueChange={(value) => onTab(value as PullRequestTab)}
      value={tab}
    >
      {/* The toolbar stays, so the files are always one click away. */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border/60 px-4">
        <BackButton onBack={onBack} />
        {onToggleList ? (
          <Button
            aria-label={isListShown ? "Hide the list" : "Show the list"}
            aria-pressed={isListShown}
            className="hidden @[880px]:inline-flex"
            onClick={onToggleList}
            size="icon-sm"
            title={isListShown ? "Hide the list" : "Show the list"}
            variant="ghost"
          >
            <PanelLeft className="size-4 text-muted-foreground" />
          </Button>
        ) : null}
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
              onClick={() => void openExternal(pr.url)}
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
          <MergeButton key={`merge ${pr.url}`} pr={pr} />
          <ReviewButton key={pr.url} pr={pr} />
          <PullRequestMenu key={`menu ${pr.url}`} pr={pr} />
        </span>
      </div>

      <TabsContent
        // The editor's toolbar and Save stick to the edges, where the
        // fade would dim them.
        className="min-h-0 scroll-fade overflow-y-auto has-[.rcode-editor-inline]:[--scroll-fade-mask:none]"
        value="overview"
      >
        <PullRequestOverview
          onOpen={onOpen}
          onOpenFiles={() => onTab("files")}
          pr={pr}
        />
      </TabsContent>
      <TabsContent className="flex min-h-0 flex-1 flex-col" value="files">
        <PullRequestFiles pr={pr} />
      </TabsContent>
    </Tabs>
  )
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <Button
      aria-label="Back to the list"
      className="-ml-2 @[880px]:hidden"
      onClick={onBack}
      size="icon-sm"
      variant="ghost"
    >
      <ArrowLeft className="size-4" />
    </Button>
  )
}

function DetailSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <div
      aria-label="Reading the pull request"
      className="flex flex-col gap-4 px-6 pt-5"
      role="status"
    >
      <div className="flex items-center gap-2">
        <BackButton onBack={onBack} />
        <Skeleton className="h-4 w-32" />
      </div>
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

/** Shown beside the list until one is chosen. */
export function NoPullRequest() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
      <p className="text-muted-foreground">
        Choose a pull request to read it here.
      </p>
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Kbd>j</Kbd>
        <Kbd>k</Kbd>
        move through the list
      </p>
    </div>
  )
}
