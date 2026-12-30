import { cn } from "@repo/ui/lib/utils"
import { CircleCheck, CircleDot } from "lucide-react"

import type { IssueState } from "@/models/issue"

interface Props {
  state: IssueState
  className?: string
}

/** Open or closed, with the tracker's own name for it on hover. */
export function IssueStateIcon({ state, className }: Props) {
  const isOpen = state.category === "open"
  const Icon = isOpen ? CircleDot : CircleCheck
  return (
    <span
      aria-label={`${isOpen ? "Open" : "Closed"}: ${state.name}`}
      className="flex shrink-0"
      role="img"
      title={state.name}
    >
      <Icon
        className={cn(
          "size-3.5",
          isOpen ? "text-success" : "text-nav-prs",
          className
        )}
      />
    </span>
  )
}
