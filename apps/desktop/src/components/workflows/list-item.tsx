import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"

interface Props {
  search: { run: string } | { workflow: string }
  isShown: boolean
  mark?: ReactNode
  title: string
  /** Under the title. */
  line: ReactNode
  /** At the end of each line. */
  age?: string
  end?: ReactNode
}

/** A run or a workflow in a list, which shows it beside the list. */
export function ListItem({
  search,
  isShown,
  mark,
  title,
  line,
  age,
  end,
}: Props) {
  return (
    <li>
      <Link
        aria-current={isShown ? "true" : undefined}
        data-shown={isShown || undefined}
        className="flex cursor-default gap-2.5 rounded-lg px-2.5 py-2 transition-colors duration-100 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 data-shown:bg-muted motion-reduce:transition-none"
        search={search}
        to="/workflows"
      >
        {mark && (
          <span className="flex h-5 shrink-0 items-center [&_svg]:size-4">
            {mark}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span
              className="min-w-0 flex-1 truncate text-sm leading-5 font-medium"
              title={title}
            >
              {title}
            </span>
            {age && (
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {age}
              </span>
            )}
          </span>
          <span className="flex h-4 items-center gap-3 text-xs text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{line}</span>
            {end}
          </span>
        </span>
      </Link>
    </li>
  )
}
