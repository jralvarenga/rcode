import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

interface Props {
  icon: LucideIcon
  title: string
  description: ReactNode
  action: ReactNode
  /** What the row's action is doing, once it started. */
  children?: ReactNode
}

/** Something about a connection, lined up with the accounts around it. */
export function Row({
  icon: Icon,
  title,
  description,
  action,
  children,
}: Props) {
  return (
    <li className="flex min-h-16 gap-4 py-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full border text-muted-foreground">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex min-h-10 items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="truncate text-base leading-6 font-medium">{title}</p>
            <div className="text-muted-foreground">{description}</div>
          </div>
          {action}
        </div>
        {children}
      </div>
    </li>
  )
}
