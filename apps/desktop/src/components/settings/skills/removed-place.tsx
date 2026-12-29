import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

interface Props {
  icon: ReactNode
  name: string
  /** What happens there. */
  detail: string
  /** Whether something is lost for good. */
  isWarning?: boolean
}

/** One place a skill is removed from. */
export function RemovedPlace({ icon, name, detail, isWarning }: Props) {
  return (
    <li className="flex min-h-11 items-center gap-3 px-3.5 py-2 text-sm">
      <span
        aria-hidden="true"
        className="flex size-4 shrink-0 items-center justify-center [&>svg]:size-4 [&>svg]:text-muted-foreground"
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      <span
        className={cn(
          "text-right",
          isWarning ? "text-warning" : "text-muted-foreground"
        )}
      >
        {detail}
      </span>
    </li>
  )
}
