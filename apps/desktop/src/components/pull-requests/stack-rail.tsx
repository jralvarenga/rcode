import { cn } from "@repo/ui/lib/utils"
import { GitBranch } from "lucide-react"

interface RailProps {
  label: string
  className?: string
  children: React.ReactNode
}

/** Pull requests on the line that joins them, from the branch they go into. */
export function StackRail({ label, className, children }: RailProps) {
  return (
    <ol aria-label={label} className={cn("flex flex-col", className)}>
      {children}
    </ol>
  )
}

interface RowProps {
  /** What stands on the line: how it is, or how it's going. */
  icon: React.ReactNode
  isCurrent?: boolean
  className?: string
  children: React.ReactNode
}

/**
 * One stop of the line. The line leaves room for the icon and reaches the
 * middle of the next row, so all rows of a rail need the same height.
 */
export function RailRow({
  icon,
  isCurrent = false,
  className,
  children,
}: RowProps) {
  return (
    <li
      aria-current={isCurrent ? "true" : undefined}
      className={cn(
        "relative flex items-center gap-3 rounded-lg px-3 text-sm after:pointer-events-none after:absolute after:top-[calc(50%+11px)] after:left-[19.5px] after:z-10 after:h-[calc(100%-22px)] after:w-px after:bg-foreground/20 last:after:hidden",
        isCurrent && "bg-muted/60",
        className
      )}
    >
      <span className="flex size-4 shrink-0 items-center justify-center">
        {icon}
      </span>
      {children}
    </li>
  )
}

/** The branch the stack goes into, or one it sits on. */
export function RailBranch({
  name,
  className,
}: {
  name: string
  className?: string
}) {
  return (
    <RailRow
      className={className}
      icon={
        <GitBranch
          aria-hidden="true"
          className="size-3.5 text-muted-foreground"
        />
      }
    >
      <span className="min-w-0 truncate font-mono text-xs" title={name}>
        {name}
      </span>
    </RailRow>
  )
}
