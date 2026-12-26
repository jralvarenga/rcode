import { useTerminals } from "@/hooks/terminal/use-terminals"
import { countRunning } from "@/lib/terminal/describe"

/** How many terminals run something now, at the end of the sidebar's row. */
export function RunningTerminals() {
  const count = countRunning(useTerminals("slow").terminals)
  if (count === 0) return null
  return (
    <span className="ml-auto font-mono text-xs text-sidebar-foreground/55 tabular-nums">
      {count}
      <span className="sr-only"> running</span>
    </span>
  )
}
