import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

export type TrackTone =
  "plain" | "pending" | "done" | "working" | "asking" | "failed"

const tones: Record<TrackTone, string> = {
  plain: "border-border bg-card",
  pending: "border-dashed border-foreground/20 opacity-60",
  done: "border-transparent bg-success/12 text-success",
  working: "border-transparent bg-working/12",
  asking: "border-transparent bg-question text-background dark:text-foreground",
  failed: "border-transparent bg-destructive/12 text-destructive",
}

interface Props {
  tone: TrackTone
  mark: ReactNode
  title: string
  /** Whether the run is at it, to bring it into view. */
  isCurrent?: boolean
  /** At the end of the title's line. */
  end?: ReactNode
  children?: ReactNode
}

/** A stop on the line that joins the steps of a workflow. */
export function TrackStep({
  tone,
  mark,
  title,
  isCurrent = false,
  end,
  children,
}: Props) {
  return (
    <li
      aria-current={isCurrent ? "step" : undefined}
      className="group/track relative flex gap-3.5 pb-6 last:pb-0"
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-8 bottom-1 left-3.5 w-px group-last/track:hidden",
          tone === "done" ? "bg-success/40" : "bg-border"
        )}
      />
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full border [&_svg]:size-3.5",
          tones[tone]
        )}
      >
        {mark}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex min-h-7 items-center gap-3">
          <p
            className={cn(
              "min-w-0 flex-1 text-sm wrap-anywhere",
              tone === "pending" ? "text-muted-foreground" : "font-medium"
            )}
          >
            {title}
          </p>
          {end && (
            <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {end}
            </div>
          )}
        </div>
        {children}
      </div>
    </li>
  )
}
