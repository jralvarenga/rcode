import type { ReactNode } from "react"

interface Props {
  title: string
  count: number
  children: ReactNode
}

/** A titled group of rows. Without any row it isn't there. */
export function WorkflowSection({ title, count, children }: Props) {
  if (count === 0) return null
  return (
    <section aria-label={title}>
      <h2 className="mb-2.5 flex h-6 items-center gap-2 px-1 text-sm font-medium">
        {title}
        <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
          {count}
        </span>
      </h2>
      <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border bg-card dark:bg-card/60">
        {children}
      </ul>
    </section>
  )
}
