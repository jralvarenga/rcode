import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@repo/ui/components/alert-dialog"
import { Button } from "@repo/ui/components/button"
import { useMutation } from "@tanstack/react-query"

import { currentStep } from "@/lib/workflows/engine"
import { cancelWorkflowRun } from "@/lib/workflows/runner"
import type { WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks before ending a run for good. */
export function CancelRunDialog({ run, open, onOpenChange }: Props) {
  const cancel = useMutation({
    mutationFn: () => cancelWorkflowRun(run.id),
    onSuccess: () => onOpenChange(false),
    meta: { errorTitle: `Couldn’t cancel “${run.title}”` },
  })
  const at = currentStep(run)
  const isWorking = at?.state.status === "running"
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>Cancel this run?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            “{run.title}” ends here and can’t go on. What it changed so far
            stays.
            {isWorking && at.step.kind === "agent" && " Its agent stops."}
            {isWorking &&
              at.step.kind === "script" &&
              " The script that runs now finishes first."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={cancel.isPending}>
            Keep it
          </AlertDialogCancel>
          <Button
            disabled={cancel.isPending}
            onClick={() => cancel.mutate()}
            variant="destructive"
          >
            Cancel run
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
