import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Link } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect, useState } from "react"

import { HomeEmpty, HomeSection } from "@/components/home/home-section"
import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useGithubActivity } from "@/hooks/home/use-github-activity"
import { pullRequestLink } from "@/lib/pull-requests/links"
import { formatRelativeTime } from "@/lib/utils"

/** The pull requests the GitHub account opened last, in any repository. */
export function HomePullRequests() {
  const { data, error, isPending, refetch } = useGithubActivity()
  const { linkClick } = useTabActions()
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
        <div className="flex flex-col items-start gap-2 py-4 text-sm text-muted-foreground">
          {error.message}
          <Button onClick={() => refetch()} size="xs" variant="outline">
            Try again
          </Button>
        </div>
      ) : isPending ? (
        <div
          aria-label="Reading pull requests"
          className="flex flex-col gap-3 py-3"
          role="status"
        >
          {[0, 1, 2].map((row) => (
            <Skeleton className="h-4 w-full" key={row} />
          ))}
        </div>
      ) : data.pullRequests.length === 0 ? (
        <HomeEmpty>No pull requests yet.</HomeEmpty>
      ) : (
        <ul className="flex flex-col divide-y divide-border/60">
          {data.pullRequests.map((pullRequest) => (
            <li key={pullRequest.url}>
              <Link
                {...pullRequestLink(pullRequest.url)}
                className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors duration-100 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
                draggable={false}
                onClick={linkClick(pullRequest.url)}
                title={pullRequest.url}
              >
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <PullRequestIcon state={pullRequest.state} />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">
                  {pullRequest.title}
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
