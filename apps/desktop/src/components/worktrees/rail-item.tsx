import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

interface Props {
  /** The first one, which the others branch off from. */
  isTrunk?: boolean
  isLast: boolean
  /** How far down its node sits, to line up with the first line of text. */
  size: "compact" | "roomy"
  node: ReactNode
  className?: string
  children: ReactNode
}

/**
 * One checkout on the branch rail, drawn like a git graph: the main checkout
 * is the trunk, and each worktree curves off it to a node of its own.
 */
export function RailItem({
  isTrunk = false,
  isLast,
  size,
  node,
  className,
  children,
}: Props) {
  const isCompact = size === "compact"
  return (
    <li className={cn("relative flex min-w-0 gap-2", className)}>
      {/* Faded together, so lines that meet don't look darker there. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-20"
      >
        {!isLast && (
          <span
            className={cn(
              "absolute bottom-0 left-[7px] w-px bg-foreground",
              !isTrunk ? "top-0" : isCompact ? "top-6" : "top-7"
            )}
          />
        )}
        {!isTrunk && (
          <span
            className={cn(
              "absolute top-0 left-[7px] w-3.5 rounded-bl-lg border-b border-l border-foreground",
              isCompact ? "h-4" : "h-5"
            )}
          />
        )}
      </span>
      <span
        className={cn(
          "relative flex size-4 shrink-0 items-center justify-center",
          isCompact ? "mt-2" : "mt-3",
          !isTrunk && "ml-5"
        )}
      >
        {node}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  )
}
