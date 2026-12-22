import { cn } from "@repo/ui/lib/utils"

import { type UsageLevel, usageLevel } from "@/lib/agents/usage"

const strokes: Record<UsageLevel, string> = {
  normal: "stroke-usage",
  warning: "stroke-warning",
  critical: "stroke-destructive",
}

interface Props {
  /** From 0 to 100. */
  percent: number
}

/** A small ring that fills clockwise, and turns amber, then red, as it runs out. */
export function UsageRing({ percent }: Props) {
  return (
    <svg
      aria-hidden="true"
      className="size-3.5 -rotate-90"
      fill="none"
      strokeWidth="2.5"
      viewBox="0 0 16 16"
    >
      <circle className="stroke-foreground/20" cx="8" cy="8" r="6.5" />
      {percent > 0 && (
        <circle
          className={cn(
            "transition-[stroke-dasharray] duration-300 ease-panel motion-reduce:transition-none",
            strokes[usageLevel(percent)]
          )}
          cx="8"
          cy="8"
          pathLength="100"
          r="6.5"
          strokeDasharray={`${percent} 100`}
        />
      )}
    </svg>
  )
}
