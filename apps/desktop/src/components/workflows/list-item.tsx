import type { ReactNode } from "react"

import { TabLink, type WorkflowTarget } from "@/components/workflows/tab-link"

interface Props {
  target: WorkflowTarget
  mark: ReactNode
  title: string
  /** Under the title. */
  line: ReactNode
  /** At the end of the row. */
  end?: ReactNode
  age?: string
}

/** A run or a workflow in a list. The whole row opens it in a tab. */
export function ListItem({ target, mark, title, line, end, age }: Props) {
  return (
    <li>
      <TabLink
        className="flex min-h-15 cursor-default items-center gap-3 px-3 py-2 -outline-offset-2 transition-colors duration-100 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring/60 motion-reduce:transition-none"
        target={target}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/70 [&_svg]:size-4.5">
          {mark}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-medium" title={title}>
            {title}
          </span>
          <span className="truncate text-xs text-muted-foreground">{line}</span>
        </span>
        {end}
        {age && (
          <span className="w-9 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
            {age}
          </span>
        )}
      </TabLink>
    </li>
  )
}
