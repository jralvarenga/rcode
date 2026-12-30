import type { FileDiffMetadata } from "@pierre/diffs"
import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { Eye, RefreshCw, Square } from "lucide-react"
import { useRef } from "react"

import { GuideStop } from "@/components/pull-requests/guide/guide-stop"
import { useSectionInView } from "@/hooks/pull-requests/use-section-in-view"
import type { GuideRun } from "@/lib/review-guides/store"
import { formatRelativeTime } from "@/lib/utils"
import type { LineComment } from "@/models/line-comment"
import type { ReviewGuide } from "@/models/review-guide"

interface Props {
  /** The pull request's link, as its page has it. */
  url: string
  guide: ReviewGuide
  /** The commit the pull request is at now. */
  headSha: string
  run: GuideRun | undefined
  /** The files as the pull request has them now, once its diff is read. */
  files: ReadonlyMap<string, FileDiffMetadata> | undefined
  review: { isRanged: boolean } | undefined
  onAddLines: (lines: Omit<LineComment, "id" | "place">) => void
  onWrite: () => void
  onStop: () => void
}

const stopId = (index: number) => `guide-stop-${index + 1}`

/** The guide's stops in order, beside a list of them that stays in view. */
export function GuideTour({
  url,
  guide,
  headSha,
  run,
  files,
  review,
  onAddLines,
  onWrite,
  onStop,
}: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const { active, goTo } = useSectionInView<string>(scroller, true)
  const isCurrent = guide.headSha === headSha
  const isWriting = run?.status === "writing"

  return (
    <div className="min-h-0 flex-1 scroll-fade overflow-y-auto" ref={scroller}>
      <div className="mx-auto flex w-full max-w-[1080px] gap-10 px-6 pt-6 pb-16">
        <nav
          aria-label="Stops"
          className="sticky top-6 hidden h-fit w-56 shrink-0 flex-col gap-0.5 @[880px]:flex"
        >
          {guide.stops.map((stop, index) => (
            <Button
              className={cn(
                "h-auto justify-start gap-2.5 px-2 py-1.5 text-left font-normal text-muted-foreground hover:text-foreground",
                active === stopId(index) && "bg-muted text-foreground"
              )}
              key={stopId(index)}
              onClick={() => goTo(stopId(index))}
              variant="ghost"
            >
              <span className="font-mono text-xs tabular-nums">
                {String(index + 1).padStart(2, "0")}
              </span>
              <span className="min-w-0 flex-1 truncate">{stop.title}</span>
              {stop.attention && (
                <Eye
                  aria-label="Look closely"
                  className="size-3.5 shrink-0 text-warning"
                />
              )}
            </Button>
          ))}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col gap-10">
          <header className="flex flex-col gap-3">
            <div className="flex min-h-8 items-center gap-3">
              <p className="min-w-0 flex-1 text-sm text-muted-foreground">
                Written by {guide.model.name} {writtenWhen(guide.writtenAt)} for{" "}
                <span className="font-mono text-xs">
                  {guide.headSha.slice(0, 7)}
                </span>
                . {guide.stops.length}{" "}
                {guide.stops.length === 1 ? "stop" : "stops"}.
              </p>
              {isWriting ? (
                <span className="flex shrink-0 items-center gap-1">
                  <span
                    className="flex items-center gap-2 text-sm text-muted-foreground"
                    role="status"
                  >
                    <Spinner aria-hidden="true" />
                    Rewriting
                  </span>
                  <Button onClick={onStop} size="sm" variant="ghost">
                    <Square aria-hidden="true" />
                    Stop
                  </Button>
                </span>
              ) : (
                isCurrent && (
                  <Button
                    className="shrink-0 text-muted-foreground"
                    onClick={onWrite}
                    size="sm"
                    variant="ghost"
                  >
                    <RefreshCw aria-hidden="true" />
                    Rewrite
                  </Button>
                )
              )}
            </div>
            {!isCurrent && !isWriting && (
              <div className="flex items-center gap-3 rounded-lg bg-warning/8 py-2 pr-2 pl-3 text-sm">
                <p className="min-w-0 flex-1">
                  New commits were pushed since this guide was written. Its
                  lines may have moved, and they can only go to the agent.
                </p>
                <Button
                  className="shrink-0"
                  onClick={onWrite}
                  size="sm"
                  variant="outline"
                >
                  <RefreshCw aria-hidden="true" />
                  Rewrite guide
                </Button>
              </div>
            )}
            {guide.leftOut.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {guide.leftOut.length}{" "}
                {guide.leftOut.length === 1 ? "file was" : "files were"} too
                long to show the agent, so it only placed them.
              </p>
            )}
          </header>

          {guide.stops.map((stop, index) => (
            <GuideStop
              files={isCurrent ? files : undefined}
              headSha={headSha}
              id={stopId(index)}
              key={stopId(index)}
              number={index + 1}
              onAddLines={onAddLines}
              review={isCurrent ? review : undefined}
              stop={stop}
              url={url}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

/**
 * When a guide was written, as words: "just now", "5m ago" or "on Mar 3".
 */
function writtenWhen(at: number): string {
  const time = formatRelativeTime(new Date(at))
  if (time === "now") {
    return "just now"
  }
  return /^\d+[mhdw]$/.test(time) ? `${time} ago` : `on ${time}`
}
