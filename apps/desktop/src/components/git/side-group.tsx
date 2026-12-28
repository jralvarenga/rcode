import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

interface Props {
  title: string
  /** A count or a control at the other end of the title. */
  end?: ReactNode
  className?: string
  children?: ReactNode
}

/** A titled group in the column beside the text. */
export function SideGroup({ title, end, className, children }: Props) {
  return (
    <section
      aria-label={title}
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
    >
      <div className="flex h-6 shrink-0 items-center justify-between gap-2 text-muted-foreground">
        <h3>{title}</h3>
        {end}
      </div>
      {children}
    </section>
  )
}
