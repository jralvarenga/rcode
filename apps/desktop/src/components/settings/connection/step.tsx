import { cn } from "@repo/ui/lib/utils"
import { Check } from "lucide-react"
import type { ReactNode } from "react"

interface Props {
  number: number
  state: "done" | "current" | "upcoming"
  title: string
  description: ReactNode
  action: ReactNode
  /** What the step is doing, once it started. */
  children: ReactNode
}

/** One numbered step, joined to the next by a line. */
export function Step({
  number,
  state,
  title,
  description,
  action,
  children,
}: Props) {
  return (
    <li
      aria-current={state === "current" ? "step" : undefined}
      className="group/step relative flex gap-4 pb-7 last:pb-0"
    >
      <span
        aria-hidden="true"
        className="absolute top-9 bottom-1 left-3.5 w-px bg-border group-last/step:hidden"
      />
      <span
        className={cn(
          "flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs",
          state === "current" &&
            "border-primary bg-primary text-primary-foreground",
          state !== "current" && "text-muted-foreground"
        )}
      >
        {state === "done" ? (
          <Check aria-label="Done" className="size-3.5" />
        ) : (
          number
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex min-h-7 items-start gap-4">
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "leading-7 font-medium",
                state !== "current" && "text-muted-foreground"
              )}
            >
              {title}
            </p>
            {description ? (
              <div className="text-muted-foreground">{description}</div>
            ) : null}
          </div>
          {action}
        </div>
        {children}
      </div>
    </li>
  )
}
