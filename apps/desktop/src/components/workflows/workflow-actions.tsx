import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { useMutation } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Ellipsis, Pause, Play, Trash2 } from "lucide-react"
import { useState } from "react"

import { DeleteWorkflowDialog } from "@/components/workflows/delete-workflow-dialog"
import { RunWorkflowDialog } from "@/components/workflows/run-workflow-dialog"
import { usesInput } from "@/lib/workflows/definition"
import { enableWorkflow, runWorkflow } from "@/lib/workflows/runner"
import type { Workflow } from "@/models/workflow"

interface Props {
  workflow: Workflow
}

/** Runs a workflow, holds its triggers, or deletes it. */
export function WorkflowActions({ workflow }: Props) {
  const { id, title, isEnabled, triggers } = workflow
  const navigate = useNavigate()
  const [isAsking, setAsking] = useState(false)
  const [isDeleting, setDeleting] = useState(false)
  const start = useMutation({
    mutationFn: (input?: string) =>
      runWorkflow(id, { origin: "person", input }),
    onSuccess: (run) => {
      setAsking(false)
      void navigate({ to: "/workflows", search: { run: run.id } })
    },
    meta: { errorTitle: `Couldn’t run “${title}”` },
  })
  const toggle = useMutation({
    mutationFn: () => enableWorkflow(id, !isEnabled),
    meta: { errorTitle: `Couldn’t change “${title}”` },
  })
  return (
    <>
      <Button
        disabled={start.isPending}
        onClick={() =>
          usesInput(workflow) ? setAsking(true) : start.mutate(undefined)
        }
        size="sm"
      >
        Run now
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`Options for ${title}`}
              className="text-muted-foreground"
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {triggers.length > 0 && (
            <>
              <DropdownMenuItem
                disabled={toggle.isPending}
                onClick={() => toggle.mutate()}
              >
                {isEnabled ? <Pause /> : <Play />}
                {isEnabled ? "Pause triggers" : "Resume triggers"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            onClick={() => setDeleting(true)}
            variant="destructive"
          >
            <Trash2 />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {isAsking && (
        <RunWorkflowDialog
          isPending={start.isPending}
          onOpenChange={setAsking}
          onRun={(input) => start.mutate(input)}
          open
          workflow={workflow}
        />
      )}
      <DeleteWorkflowDialog
        onOpenChange={setDeleting}
        open={isDeleting}
        workflow={workflow}
      />
    </>
  )
}
