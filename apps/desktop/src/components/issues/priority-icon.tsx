import { cn } from "@repo/ui/lib/utils"
import {
  Minus,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
} from "lucide-react"

import { priorityName } from "@/lib/issues/trackers"
import type { TrackerId } from "@/models/issue"

const looks = [
  { icon: Minus, className: "text-muted-foreground/60" },
  { icon: TriangleAlert, className: "text-destructive" },
  { icon: SignalHigh, className: "text-warning" },
  { icon: SignalMedium, className: "text-foreground" },
  { icon: SignalLow, className: "text-muted-foreground" },
] as const

interface Props {
  /** 1 is urgent and 4 is low. */
  level: number | null
  tracker: TrackerId
  className?: string
}

/** How urgent an issue is, with its name in words. */
export function PriorityIcon({ level, tracker, className }: Props) {
  const { icon: Icon, className: color } = looks[level ?? 0] ?? looks[0]
  const label =
    level === null ? "No priority" : `${priorityName(level, tracker)} priority`
  return (
    <span aria-label={label} className="flex shrink-0" role="img" title={label}>
      <Icon className={cn("size-4", color, className)} />
    </span>
  )
}
