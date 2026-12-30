import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"
import { CirclePause } from "lucide-react"

import { ErrorDetails } from "@/components/error-details"
import { useSettled } from "@/hooks/use-settled"
import type { CurrentStep } from "@/lib/workflows/engine"
import { resumeWorkflowRun } from "@/lib/workflows/runner"
import type { WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
  at?: CurrentStep
}

/** Where a run paused and why, with a way to go on. */
export function RunPaused({ run, at }: Props) {
  const isSettled = useSettled()
  const error = run.script?.error ?? at?.state.error
  const resume = useMutation({
    mutationFn: () => resumeWorkflowRun(run.id),
    meta: { errorTitle: `Couldn’t go on with “${run.title}”` },
  })
  return (
    <div className="flex items-center gap-2 py-2 pr-2 pl-3.5 text-sm">
      <CirclePause
        aria-hidden="true"
        className="size-4 shrink-0 text-warning"
      />
      <p className="min-w-0 flex-1 truncate">
        {at && !run.script?.error
          ? `Paused at “${at.step.title}”`
          : "Workflow paused"}
      </p>
      {error && (
        <ErrorDetails
          message={error}
          title={`“${at?.step.title ?? run.title}” paused`}
        />
      )}
      <Button
        disabled={!isSettled || resume.isPending}
        onClick={() => resume.mutate()}
        size="sm"
      >
        Try again
      </Button>
    </div>
  )
}
