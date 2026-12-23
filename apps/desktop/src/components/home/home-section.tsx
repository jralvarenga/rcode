import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

interface Props {
  title: string
  /** Quiet text or a control at the end of the header. */
  aside?: ReactNode
  className?: string
  children: ReactNode
}

/** One part of Home: a plain title over its content, with no box around it. */
export function HomeSection({ title, aside, className, children }: Props) {
  return (
    <section
      aria-label={title}
      className={cn("flex min-w-0 flex-col", className)}
    >
      <header className="flex h-8 items-center justify-between gap-4 border-b border-border">
        <h2 className="text-sm font-medium">{title}</h2>
        {aside && (
          <div className="flex shrink-0 items-center text-sm text-muted-foreground">
            {aside}
          </div>
        )}
      </header>
      {children}
    </section>
  )
}

/** What a section says when it has nothing to show. */
export function HomeEmpty({ children }: { children: ReactNode }) {
  return <p className="py-4 text-sm text-muted-foreground">{children}</p>
}
