import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { useMutation } from "@tanstack/react-query"
import { ChevronDown, Ellipsis, Pause, Play, Trash2 } from "lucide-react"
import { useState } from "react"

import { DeleteWorkflowDialog } from "@/components/workflows/delete-workflow-dialog"
import { RunWorkflowDialog } from "@/components/workflows/run-workflow-dialog"
import { StepDetails } from "@/components/workflows/step-details"
import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { usesInput } from "@/lib/workflows/definition"
import { describeWorkflow } from "@/lib/workflows/describe"
import { enableWorkflow, runWorkflow } from "@/lib/workflows/runner"
import type { Workflow } from "@/models/workflow"

interface Props {
  workflow: Workflow
}

/** A workflow: what starts it, and all it does once opened. */
export function WorkflowRow({ workflow }: Props) {
  const { id, title, folder, isEnabled, steps, triggers, workspace } = workflow
  const projects = useProjectStore((state) => state.projects)
  const [isAsking, setAsking] = useState(false)
  const [isDeleting, setDeleting] = useState(false)
  const start = useMutation({
    mutationFn: (input?: string) =>
      runWorkflow(id, { origin: "person", input }),
    onSuccess: () => setAsking(false),
    meta: { errorTitle: `Couldn’t run “${title}”` },
  })
  const toggle = useMutation({
    mutationFn: () => enableWorkflow(id, !isEnabled),
    meta: { errorTitle: `Couldn’t change “${title}”` },
  })
  const place = folder ? workplaceName(projects, folder) : "No project"
  const line = `${describeWorkflow(workflow)} · ${place}`
  return (
    <li>
      <Collapsible>
        <div className="flex items-center gap-1.5 pr-2 transition-colors duration-100 has-[>button:first-child:hover]:bg-muted/50 motion-reduce:transition-none">
          <CollapsibleTrigger className="group/workflow flex min-h-15 min-w-0 flex-1 cursor-default items-center gap-3 px-3 py-2 text-left -outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring/60">
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform duration-200 group-data-open/workflow:rotate-0 motion-reduce:transition-none"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-sm font-medium">{title}</span>
              <span className="truncate text-xs text-muted-foreground">
                {line}
              </span>
            </span>
          </CollapsibleTrigger>
          <Button
            disabled={start.isPending}
            onClick={() =>
              usesInput(workflow) ? setAsking(true) : start.mutate(undefined)
            }
            size="sm"
            variant="outline"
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
        </div>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
          <div className="flex flex-col gap-4 py-3 pr-4 pl-10 text-sm">
            <ol className="flex flex-col gap-3">
              {steps.map((step) => (
                <StepDetails key={step.id} step={step} />
              ))}
            </ol>
            <p className="text-xs text-muted-foreground">
              {workspace === "worktree"
                ? "Each run gets a new worktree that its steps share."
                : "Works in the project’s own folder."}
            </p>
          </div>
        </CollapsibleContent>
      </Collapsible>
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
    </li>
  )
}
