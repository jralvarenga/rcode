import { cn } from "@repo/ui/lib/utils"

import { useTerminals } from "@/hooks/terminal/use-terminals"
import { countRunning } from "@/lib/terminal/describe"

interface Props {
  /** Leaves only a dot, since a folded row has no room for the count. */
  isFolded: boolean
}

/** How many terminals run something now, at the end of the sidebar's row. */
export function RunningTerminals({ isFolded }: Props) {
  const count = countRunning(useTerminals("count").terminals)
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
        <span className="sr-only"> running</span>
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-1.5 right-1.5 size-1.5 rounded-full bg-nav-terminals transition-[opacity,scale] duration-250 ease-panel motion-reduce:transition-none",
          isFolded ? "delay-200" : "scale-0 opacity-0"
        )}
      />
    </>
  )
}
