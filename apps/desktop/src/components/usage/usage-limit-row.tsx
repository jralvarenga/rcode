import { Progress } from "@repo/ui/components/progress"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { Gauge, TrendingDown, TrendingUp } from "lucide-react"
import { TextMorph } from "torph/react"

import {
  clampPercent,
  limitName,
  resetText,
  type UsageLevel,
  usageLevel,
  usageTextClass,
} from "@/lib/agents/usage"
import { elapsedShare, type LimitPace, paceOf } from "@/lib/usage/limits"
import type { UsageLimit } from "@/models/agents/usage"

const barClass: Record<UsageLevel, string> = {
  normal: "*:data-[slot=progress-track]:*:bg-usage",
  warning: "*:data-[slot=progress-track]:*:bg-warning",
  critical: "*:data-[slot=progress-track]:*:bg-destructive",
}

const paces: Record<
  LimitPace,
  { label: string; detail: string; icon: typeof Gauge; className: string }
> = {
  ahead: {
    label: "Ahead of pace",
    detail: "Used faster than the window passes: it may run out before reset.",
    icon: TrendingUp,
    className: "text-warning",
  },
  on: {
    label: "On pace",
    detail: "Used about as fast as the window passes.",
    icon: Gauge,
    className: "text-muted-foreground",
  },
  under: {
    label: "Under pace",
    detail: "Used slower than the window passes: there's room to spare.",
    icon: TrendingDown,
    className: "text-muted-foreground",
  },
}

interface Props {
  limit: UsageLimit
  now: number
}

/**
 * One plan window: how much is used, how much of the window has passed (the
 * tick on the bar), and when it starts over.
 */
export function UsageLimitRow({ limit, now }: Props) {
  const used = clampPercent(limit.usedPercent)
  const level = usageLevel(used)
  const elapsed = elapsedShare(limit, now)
  const pace = paceOf(limit, now)
  const paceInfo = pace ? paces[pace] : null

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="truncate text-sm text-muted-foreground">
          {limitName(limit)}
        </span>
        <span className="flex shrink-0 items-baseline gap-1">
          <TextMorph
            className={cn(
              "text-2xl font-medium tabular-nums",
              usageTextClass[level]
            )}
          >
            {`${Math.round(used)}%`}
          </TextMorph>
          <span className="text-xs text-muted-foreground">used</span>
        </span>
      </div>
      <div className="relative">
        <Progress
          aria-label={`${limitName(limit)}: ${Math.round(used)}% used`}
          className={barClass[level]}
          value={used}
        />
        {elapsed !== null && (
          <span
            aria-hidden="true"
            className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground/60 transition-[left] duration-500 ease-panel motion-reduce:transition-none"
            style={{ left: `${elapsed * 100}%` }}
          />
        )}
      </div>
      <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
        <span className="truncate">
          {limit.resetsAt ? resetText(limit.resetsAt, now) : "No reset time"}
        </span>
        {paceInfo && (
          <Tooltip>
            <TooltipTrigger
              render={
                <span
                  className={cn(
                    "flex shrink-0 cursor-default items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                    paceInfo.className
                  )}
                  // Focusable, so the explanation reaches the keyboard too.
                  // biome-ignore lint/a11y/noNoninteractiveTabindex: it opens a tooltip
                  tabIndex={0}
                />
              }
            >
              <paceInfo.icon aria-hidden="true" className="size-3.5" />
              {paceInfo.label}
            </TooltipTrigger>
            <TooltipContent side="top">
              {paceInfo.detail} The tick marks how much of the window has
              passed.
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  )
}
