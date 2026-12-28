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

import { isEnded } from "@/lib/workflows/engine"
import { deleteWorkflow } from "@/lib/workflows/runner"
import { useWorkflowStore } from "@/lib/workflows/store"
import type { Workflow } from "@/models/workflow"

interface Props {
  workflow: Workflow
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Asks before deleting a workflow along with its runs. */
export function DeleteWorkflowDialog({ workflow, open, onOpenChange }: Props) {
  const { id, title } = workflow
  const unfinished = useWorkflowStore(
    ({ runs }) =>
      runs.filter((run) => run.workflowId === id && !isEnded(run)).length
  )
  const remove = useMutation({
    mutationFn: () => deleteWorkflow(id),
    meta: { errorTitle: `Couldn’t delete “${title}”` },
  })
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent className="motion-reduce:animate-none">
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle>Delete this workflow?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            “{title}” and the record of its runs go for good. The chats it
            started stay.
            {unfinished > 0 &&
              ` ${unfinished === 1 ? "The run that isn’t over is" : `The ${unfinished} runs that aren’t over are`} canceled first.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>
            Cancel
          </AlertDialogCancel>
          <Button
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
            variant="destructive"
          >
            Delete
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
