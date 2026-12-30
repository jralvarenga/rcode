import { cn } from "@repo/ui/lib/utils"

import { isEnded } from "@/lib/workflows/engine"
import type { StepState, WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
}

/** How far a run got, a bar for each step. The words beside it say the rest. */
export function StepProgress({ run }: Props) {
  const isOver = isEnded(run)
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex w-16 shrink-0 @[560px]:w-28",
        // Many steps need the room for their bars.
        run.steps.length > 10 ? "gap-px" : "gap-0.5"
      )}
    >
      {run.steps.map((step, index) => (
        <span
          className={cn(
            "h-1 min-w-0 flex-1 rounded-full",
            barColor(run.states[index], isOver)
          )}
          key={step.id}
        />
      ))}
    </span>
  )
}

function barColor(state: StepState | undefined, isOver: boolean): string {
  const status = state?.status
  if (status === "completed") return "bg-success/80"
  if (status === "failed") return isOver ? "bg-muted-foreground" : "bg-warning"
  if (isOver) return "bg-foreground/12"
  if (status === "running") return "bg-working"
  if (status === "waiting") {
    // One that waits for a time needs nobody.
    return state?.wakeAt ? "bg-muted-foreground" : "bg-question"
  }
  return "bg-foreground/12"
}
