import { cn } from "@repo/ui/lib/utils"

import { needsPerson } from "@/lib/workflows/engine"
import { useWorkflowStore } from "@/lib/workflows/store"

interface Props {
  /** Leaves only a dot, since a folded row has no room for the count. */
  isFolded: boolean
}

/** How many runs wait for the person, at the end of the sidebar's row. */
export function WaitingRuns({ isFolded }: Props) {
  const count = useWorkflowStore(({ runs }) => runs.filter(needsPerson).length)
  if (count === 0) return null
  return (
    <>
      <span
        className={cn(
          "ml-auto font-mono text-xs text-sidebar-foreground/55 tabular-nums transition-opacity duration-200 motion-reduce:transition-none",
          isFolded && "opacity-0 duration-75"
        )}
      >
        {count}
        <span className="sr-only"> waiting for you</span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-1.5 right-1.5 size-1.5 rounded-full bg-nav-workflows transition-[opacity,scale] duration-250 ease-panel motion-reduce:transition-none",
          isFolded ? "delay-200" : "scale-0 opacity-0"
        )}
      />
    </>
  )
}
