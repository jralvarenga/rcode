import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown } from "lucide-react"
import { useState } from "react"

import { CheckStrip } from "@/components/chat/watch/check-strip"
import { WatchDetails } from "@/components/chat/watch/watch-details"
import { WatchGlyph } from "@/components/chat/watch/watch-glyph"
import { useNow } from "@/hooks/use-now"
import {
  describeFigure,
  describeSubtitle,
  describeTitle,
} from "@/lib/chat/watches/progress"
import type { Watch } from "@/models/watch"

interface Props {
  watches: Watch[]
  onStop: (watchId: string) => void
  onAllow: (watchId: string) => void
  onCheckNow: (watchId: string) => void
}

/**
 * Everything that will wake the agent, as one card above the composer: a
 * row per watch, split by hairlines. Each row opens in place to show what
 * rcode last saw and what it told the agent.
 */
export function WatchTray({ watches, onStop, onAllow, onCheckNow }: Props) {
  const now = useNow()
  return (
    <div className="divide-y divide-border/60 overflow-hidden rounded-xl bg-muted/60 text-sm">
      {watches.map((watch) => (
        <div
          className="grid grid-rows-[1fr] transition-[grid-template-rows] duration-300 ease-panel motion-reduce:transition-none starting:grid-rows-[0fr]"
          key={watch.id}
        >
          <div className="min-h-0 overflow-hidden">
            <WatchRow
              now={now}
              onAllow={() => onAllow(watch.id)}
              onCheckNow={() => onCheckNow(watch.id)}
              onStop={() => onStop(watch.id)}
              watch={watch}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

interface RowProps {
  watch: Watch
  now: number
  onStop: () => void
  onAllow: () => void
  onCheckNow: () => void
}

function WatchRow({ watch, now, onStop, onAllow, onCheckNow }: RowProps) {
  const isApproval = watch.status === "approval"
  const [isOpen, setIsOpen] = useState(isApproval)
  const { spec, snapshot } = watch
  if (!spec) return null
  // A command that waits shows itself whole below.
  const subtitle = isApproval ? undefined : describeSubtitle(watch)
  const figure = describeFigure(watch, now)
  const checks =
    snapshot?.kind === "pullRequest" || snapshot?.kind === "checks"
      ? snapshot.checks
      : []

  return (
    <Collapsible
      className={cn("@container/watch", isApproval && "bg-question/8")}
      onOpenChange={setIsOpen}
      open={isOpen}
    >
      <div className="flex h-10 items-center gap-1 pr-1.5">
        <CollapsibleTrigger className="group/watch flex h-full min-w-0 flex-1 items-center gap-3 rounded-l-xl pl-3 text-left outline-none focus-visible:bg-foreground/5">
          <WatchGlyph kind={spec.kind} status={watch.status} />
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="max-w-full shrink-0 truncate font-medium @max-[26rem]/watch:shrink">
              {describeTitle(watch)}
            </span>
            {subtitle && (
              <span
                className={cn(
                  "min-w-0 truncate text-muted-foreground",
                  spec.kind === "command" && "font-mono text-xs"
                )}
              >
                {subtitle}
              </span>
            )}
          </span>
          {checks.length > 0 && (
            <CheckStrip
              checks={checks}
              className="hidden w-16 shrink-0 @[30rem]/watch:flex"
            />
          )}
          {figure && (
            <span
              className={cn(
                "shrink-0 font-mono text-xs tabular-nums",
                watch.error ? "text-destructive" : "text-muted-foreground"
              )}
            >
              {figure}
            </span>
          )}
          <ChevronDown
            aria-label={isOpen ? "Hide details" : "Show details"}
            className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-250 ease-panel group-data-open/watch:rotate-180 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        {isApproval ? (
          <>
            <Button onClick={onStop} size="xs" variant="ghost">
              Deny
            </Button>
            <Button onClick={onAllow} size="xs">
              Allow
            </Button>
          </>
        ) : (
          <Button
            className="text-muted-foreground"
            onClick={onStop}
            size="xs"
            variant="ghost"
          >
            Stop
          </Button>
        )}
      </div>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <WatchDetails now={now} onCheckNow={onCheckNow} watch={watch} />
      </CollapsibleContent>
    </Collapsible>
  )
}
