import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"
import { ArrowUpRight } from "lucide-react"
import { useEffect, useState } from "react"

import { HomeEmpty, HomeSection } from "@/components/home/home-section"
import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useGithubActivity } from "@/hooks/home/use-github-activity"
import { openExternal } from "@/lib/external"
import { formatRelativeTime } from "@/lib/utils"

/** The pull requests the GitHub account opened last, in any repository. */
export function HomePullRequests() {
  const { data, error, isPending, refetch } = useGithubActivity()
  const [openError, setOpenError] = useState("")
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
              <button
                className="group/row -mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2.5 text-left transition-colors duration-100 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
                onClick={() => {
                  setOpenError("")
                  openExternal(pullRequest.url).catch((reason: unknown) =>
                    setOpenError(
                      reason instanceof Error ? reason.message : String(reason)
                    )
                  )
                }}
                title={pullRequest.url}
                type="button"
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
                <span className="relative w-8 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
                  <span className="transition-opacity duration-100 group-hover/row:opacity-0 motion-reduce:transition-none">
                    {formatRelativeTime(pullRequest.createdAt, now)}
                  </span>
                  <ArrowUpRight
                    aria-hidden="true"
                    className="absolute top-1/2 right-0 size-3.5 -translate-y-1/2 opacity-0 transition-opacity duration-100 group-hover/row:opacity-100 motion-reduce:transition-none"
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {openError ? (
        <p className="pt-2 text-xs text-destructive" role="alert">
          {openError}
        </p>
      ) : null}
    </HomeSection>
  )
}
