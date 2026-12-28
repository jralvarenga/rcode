import { needsPerson } from "@/lib/workflows/engine"
import { useWorkflowStore } from "@/lib/workflows/store"

/** How many runs wait for the person, at the end of the sidebar's row. */
export function WaitingRuns() {
  const count = useWorkflowStore(({ runs }) => runs.filter(needsPerson).length)
  if (count === 0) return null
  return (
    <span className="ml-auto font-mono text-xs text-sidebar-foreground/55 tabular-nums">
      {count}
      <span className="sr-only"> waiting for you</span>
    </span>
  )
}
