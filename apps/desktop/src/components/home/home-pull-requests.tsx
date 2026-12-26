import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect, useState } from "react"

import {
  arrivalClass,
  HomeBar,
  useArrivesLate,
} from "@/components/home/home-motion"
import { HomeEmpty, HomeSection } from "@/components/home/home-section"
import { LoadFailed } from "@/components/load-failed"
import {
  ConflictsBadge,
  PullRequestIcon,
} from "@/components/sidebar/pull-request-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useGithubActivity } from "@/hooks/home/use-github-activity"
import { keepShape, readShape } from "@/lib/home/placeholder"
import { pullRequestLink } from "@/lib/pull-requests/links"
import { formatRelativeTime } from "@/lib/utils"

const SHAPE = "pullRequests"
/** How many rows GitHub sends, and so the guess before the first answer. */
const MOST = 6

function isCount(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 0 && Number(value) <= MOST
}

/**
 * The pull requests the GitHub account opened last, in any repository. While
 * they load, as many placeholder rows as last time hold their room.
 */
export function HomePullRequests() {
  const { data, error, isPending, refetch } = useGithubActivity()
  const { linkClick, keep } = useTabActions()
  const arrivesLate = useArrivesLate(isPending)
  const count = data?.pullRequests.length
  useEffect(() => {
    if (count !== undefined) keepShape(SHAPE, count)
  }, [count])
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <HomeSection title="Pull requests">
      {!isTauri() ? (
        <HomeEmpty>Pull requests are available in the desktop app.</HomeEmpty>
      ) : error ? (
        <LoadFailed
          className="py-4"
          refetch={refetch}
          title="Couldn’t read GitHub"
        >
          Pull requests show here once GitHub is connected.
        </LoadFailed>
      ) : isPending ? (
        <PullRequestsPlaceholder />
      ) : data.pullRequests.length === 0 ? (
        <div className={cn(arrivesLate && arrivalClass)}>
          <HomeEmpty>No pull requests yet.</HomeEmpty>
        </div>
      ) : (
        <ul
          className={cn(
            "flex flex-col divide-y divide-border/60",
            arrivesLate && arrivalClass
          )}
        >
          {data.pullRequests.map((pullRequest) => (
            <li key={pullRequest.url}>
              <Link
                {...pullRequestLink(pullRequest.url)}
                className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors duration-100 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
                draggable={false}
                onClick={linkClick(pullRequest.url)}
                onDoubleClick={() => keep(pullRequest.url)}
                title={pullRequest.url}
              >
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <PullRequestIcon
                    mergeable={pullRequest.mergeable}
                    state={pullRequest.state}
                  />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {pullRequest.title}
                </span>
                <span className="flex shrink-0 empty:hidden">
                  <ConflictsBadge
                    mergeable={pullRequest.mergeable}
                    state={pullRequest.state}
                  />
                </span>
                <span className="hidden max-w-[40%] truncate font-mono text-xs text-muted-foreground @[560px]:block">
                  {pullRequest.repository}#{pullRequest.number}
                </span>
                <span className="w-8 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
                  {formatRelativeTime(pullRequest.createdAt, now)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </HomeSection>
  )
}

/** How wide each placeholder title is, so they read as different titles. */
const titleWidths = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-1/3", "w-[45%]"]

/** Rows the shape of the real ones: icon, title, repository and time. */
function PullRequestsPlaceholder() {
  const rows = readShape(SHAPE, isCount) ?? MOST
  if (rows === 0) {
    return (
      <div
        aria-busy="true"
        aria-label="Reading pull requests"
        className="flex h-[3.25rem] items-center"
        role="status"
      >
        <HomeBar className="w-36" />
      </div>
    )
  }
  return (
    <ul
      aria-busy="true"
      aria-label="Reading pull requests"
      className="flex flex-col divide-y divide-border/60"
      role="status"
    >
      {titleWidths.slice(0, rows).map((width) => (
        <li className="flex h-10 items-center gap-3" key={width}>
          <span className="flex size-4 items-center justify-center">
            <HomeBar className="size-3.5 rounded-full" />
          </span>
          <span className="min-w-0 flex-1">
            <HomeBar className={width} />
          </span>
          <HomeBar className="hidden w-24 @[560px]:block" />
          <span className="flex w-8 justify-end">
            <HomeBar className="w-6" />
          </span>
        </li>
      ))}
    </ul>
  )
}
