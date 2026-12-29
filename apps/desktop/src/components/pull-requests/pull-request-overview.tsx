import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { ArrowRight, ArrowUpRight, Check, Copy, Link2 } from "lucide-react"
import { useState } from "react"

import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { PullRequestCommits } from "@/components/pull-requests/pull-request-commits"
import { PullRequestDescription } from "@/components/pull-requests/pull-request-description"
import { PullRequestDiscussion } from "@/components/pull-requests/pull-request-discussion"
import { PullRequestSection } from "@/components/pull-requests/pull-request-section"
import { PullRequestSidebar } from "@/components/pull-requests/pull-request-sidebar"
import { PullRequestStack } from "@/components/pull-requests/pull-request-stack"
import { StackActionButtons } from "@/components/pull-requests/stack-action-buttons"
import {
  ConflictsBadge,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { useAskAgent } from "@/hooks/pull-requests/use-ask-agent"
import { usePullRequestStack } from "@/hooks/pull-requests/use-pull-request-inbox"
import { openLink } from "@/lib/external"
import { formatNumber, openOnHost } from "@/lib/pull-requests/hosts"
import { formatRelativeTime } from "@/lib/utils"
import type {
  PullRequestDetail,
  PullRequestPreview,
} from "@/models/pull-request"

interface Props {
  pr: PullRequestPreview
  /** The rest of it, which shows as it comes in. */
  detail: PullRequestDetail | undefined
  onOpenFiles: () => void
  /** Opens another pull request here, one of its stack. */
  onOpen: (url: string) => void
}

/**
 * Everything but the diff: what it is and where it sits on the left, how it
 * stands on the right. A narrow pane puts the status after the
 * description.
 */
export function PullRequestOverview({
  pr,
  detail,
  onOpenFiles,
  onOpen,
}: Props) {
  const { ask } = useAskAgent(pr)
  const listedStack = usePullRequestStack(pr.url)
  const listedMember = listedStack?.members[listedStack.position - 1]
  const isOpen = pr.state === "open" || pr.state === "draft"
  const stack =
    listedMember?.baseRef === pr.baseRef &&
    listedMember?.headRef === pr.headRef &&
    isOpen
      ? listedStack
      : undefined
  const [isCopied, setCopied] = useState(false)

  const status = detail ? (
    <PullRequestSidebar onAsk={ask} pr={detail} />
  ) : (
    <StatusSkeleton />
  )

  return (
    <div className="@container mx-auto flex w-full max-w-[1240px] flex-col px-6 pt-5 pb-16">
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 @[880px]:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Header pr={pr} />

          <PullRequestSection
            actions={
              <>
                {(stack || detail?.stackedOn) && isOpen ? (
                  <StackActionButtons url={pr.url} />
                ) : null}
                <Button
                  onClick={async () => {
                    if (
                      !(await navigator.clipboard?.writeText(pr.url).then(
                        () => true,
                        () => false
                      ))
                    )
                      return
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1200)
                  }}
                  size="xs"
                  variant="ghost"
                >
                  {isCopied ? (
                    <Check aria-hidden="true" className="text-success" />
                  ) : (
                    <Link2 aria-hidden="true" />
                  )}
                  {isCopied ? "Copied" : "Share"}
                </Button>
              </>
            }
            meta={
              stack
                ? `${stack.position} of ${stack.total}`
                : detail?.stackedOn
                  ? "2 of 2"
                  : undefined
            }
            title="Stack"
          >
            <PullRequestStack
              detail={detail}
              onOpen={onOpen}
              pr={pr}
              stack={stack}
            />
          </PullRequestSection>

          <PullRequestDescription
            canEdit={detail?.canEdit ?? false}
            key={pr.url}
            pr={pr}
          />

          {/* On a narrow pane the status follows the description. */}
          <div className="@[880px]:hidden">{status}</div>

          <PullRequestSection
            meta={detail?.timeline.length || undefined}
            title="Discussion"
          >
            {detail ? (
              <PullRequestDiscussion onOpenFiles={onOpenFiles} pr={detail} />
            ) : (
              <DiscussionSkeleton />
            )}
          </PullRequestSection>

          <PullRequestSection
            isDefaultOpen={false}
            meta={detail?.commitCount}
            title="Commits"
          >
            {detail ? <PullRequestCommits pr={detail} /> : null}
          </PullRequestSection>
        </div>

        <div className="hidden @[880px]:block">
          <div className="sticky top-5">{status}</div>
        </div>
      </div>
    </div>
  )
}

function StatusSkeleton() {
  return (
    <div
      aria-label="Reading the reviewers and checks"
      className="flex flex-col gap-6"
      role="status"
    >
      {[2, 1, 1].map((rows, group) => (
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

const stateWords: Record<PullRequestDetail["state"], string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
}

const stateTints: Record<PullRequestDetail["state"], string> = {
  open: "bg-success/10 text-success",
  draft: "bg-muted text-muted-foreground",
  merged: "bg-nav-prs/10 text-nav-prs",
  closed: "bg-destructive/10 text-destructive",
}

function StateBadge({ state }: { state: PullRequestDetail["state"] }) {
  return (
    <span
      className={cn(
        "flex h-6 shrink-0 items-center gap-1.5 rounded-full pr-2.5 pl-2 text-sm font-medium [&_svg]:text-current",
        stateTints[state]
      )}
    >
      <PullRequestIcon state={state} />
      {stateWords[state]}
    </span>
  )
}

function Header({ pr }: { pr: PullRequestPreview }) {
  const [isCopied, setCopied] = useState(false)
  const now = new Date()
  const ended = pr.mergedAt ?? pr.closedAt
  return (
    <header className="flex animate-appear flex-col gap-2 motion-reduce:animate-none">
      <div className="flex min-w-0 items-center gap-2.5">
        <StateBadge state={pr.state} />
        <ConflictsBadge
          className="h-6 px-2.5 text-sm"
          mergeable={pr.mergeable}
          state={pr.state}
        />
        <Button
          className="group/link h-auto gap-1.5 p-0 text-base font-normal text-muted-foreground hover:text-foreground"
          onClick={() => openLink(pr.url)}
          title={openOnHost(pr.host)}
          variant="link"
        >
          {pr.repository.split("/").at(-1)}
          <span className="font-mono text-sm">
            {formatNumber(pr.host, pr.number)}
          </span>
          <ArrowUpRight
            aria-hidden="true"
            className="size-3.5 opacity-60 transition-opacity duration-100 group-hover/link:opacity-100"
          />
        </Button>
      </div>
      <h2 className="text-3xl leading-tight font-medium text-balance">
        {pr.title}
      </h2>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <span className="flex items-center gap-2">
          <PersonAvatar className="size-6" person={pr.author} />
          <span className="font-medium">{pr.author?.login ?? "Someone"}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5">
          <button
            aria-label={`Copy branch ${pr.headRef}`}
            className="group/branch flex min-w-0 items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 font-mono text-xs outline-none hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={async () => {
              if (
                !(await navigator.clipboard?.writeText(pr.headRef).then(
                  () => true,
                  () => false
                ))
              )
                return
              setCopied(true)
              window.setTimeout(() => setCopied(false), 1200)
            }}
            title="Copy the branch"
            type="button"
          >
            <span className="max-w-64 truncate">{pr.headRef}</span>
            {isCopied ? (
              <Check aria-hidden="true" className="size-3 text-success" />
            ) : (
              <Copy
                aria-hidden="true"
                className="size-3 text-muted-foreground opacity-0 transition-opacity duration-100 group-hover/branch:opacity-100"
              />
            )}
          </button>
          <ArrowRight
            aria-label="into"
            className="size-3.5 shrink-0 text-muted-foreground"
            role="img"
          />
          <span className="font-mono text-xs">{pr.baseRef}</span>
        </span>
        <span className="ml-auto flex items-center gap-3 text-muted-foreground">
          {pr.changedFiles !== null ? (
            <span>
              {pr.changedFiles} {pr.changedFiles === 1 ? "file" : "files"}
              {pr.additions !== null && pr.deletions !== null ? (
                <>
                  {" "}
                  <span className="font-mono text-xs tabular-nums">
                    <span className="text-success">+{pr.additions}</span>
                    <span> / </span>
                    <span className="text-destructive">−{pr.deletions}</span>
                  </span>
                </>
              ) : null}
            </span>
          ) : null}
          <span>
            {ended
              ? `${pr.state === "merged" ? "Merged" : "Closed"} ${formatRelativeTime(ended, now)} ago`
              : `Updated ${formatRelativeTime(pr.updatedAt, now)} ago`}
          </span>
        </span>
      </div>
    </header>
  )
}
