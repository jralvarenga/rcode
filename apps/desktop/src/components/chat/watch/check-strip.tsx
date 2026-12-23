import { cn } from "@repo/ui/lib/utils"

import { sortChecks, summarizeChecks } from "@/lib/chat/watches/progress"
import type { WatchCheck } from "@/models/watch"

const tones: Record<WatchCheck["status"], string> = {
  failed: "bg-destructive",
  running:
    "bg-working animate-pulse [animation-duration:1.6s] motion-reduce:animate-none",
  queued: "bg-foreground/15",
  passed: "bg-success",
  cancelled: "bg-foreground/30",
  skipped: "bg-foreground/30",
}

interface Props {
  checks: WatchCheck[]
  className?: string
}

/**
 * One short bar per check, in the order that matters: what failed, what
 * runs, what waits, then what passed. It reads at a glance how far CI got,
 * and its label says the same in words.
 */
export function CheckStrip({ checks, className }: Props) {
  if (!checks.length) return null
  return (
    <div
      aria-label={summarizeChecks(checks)}
      className={cn("flex h-1 min-w-0 overflow-hidden", className)}
      role="img"
    >
      {sortChecks(checks).map((check) => (
        <span
          className={cn(
            "min-w-0 flex-1 rounded-full border-r border-background transition-colors duration-250",
            tones[check.status]
          )}
          key={check.name}
        />
      ))}
    </div>
  )
}
