import { Button } from "@repo/ui/components/button"
import { GitBranch } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { CancelRunDialog } from "@/components/workflows/cancel-run-dialog"
import { RunDock } from "@/components/workflows/run-dock"
import { RunStep } from "@/components/workflows/run-step"
import { TabLink } from "@/components/workflows/tab-link"
import { ViewHeader } from "@/components/workflows/view-header"
import { useKeepFocus } from "@/hooks/use-keep-focus"
import { formatMoment } from "@/lib/orchestration/schedule"
import {
  describeOrigin,
  describeRun,
  readRunTitle,
} from "@/lib/workflows/describe"
import { currentStep, isEnded } from "@/lib/workflows/engine"
import { useWorkflowStore } from "@/lib/workflows/store"
import type { WorkflowRun } from "@/models/workflow"

interface Props {
  run: WorkflowRun
}

/** One run: its steps on a line, and what it needs from the person. */
export function RunView({ run }: Props) {
  const [isCancelling, setCancelling] = useState(false)
  const workflow = useWorkflowStore(({ workflows }) =>
    workflows.find(({ id }) => id === run.workflowId)
  )
  const { title, workflow: name } = readRunTitle(run, workflow)
  const view = useRef<HTMLDivElement>(null)
  const at = currentStep(run)
  // The button that was pressed goes with its step, and the focus with it.
  useKeepFocus(view, `${at?.step.id}:${run.status}`)

  // A long run opens at the step it's at.
  useEffect(() => {
    view.current
      ?.querySelector("[aria-current=step]")
      ?.scrollIntoView({ block: "center" })
  }, [])

  return (
    <div
      className="flex min-h-0 flex-1 flex-col outline-none"
      ref={view}
      tabIndex={-1}
    >
      <p className="sr-only" role="status">
        {describeRun(run)}
      </p>
      <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 pt-5 pb-8">
          <ViewHeader
            above={
              name && <WorkflowLink id={run.workflowId}>{name}</WorkflowLink>
            }
            facts={[
              `${describeOrigin(run)}, ${formatMoment(run.startedAt)}`,
              run.branch && (
                <span className="flex items-center gap-1.5">
                  <GitBranch aria-hidden="true" className="size-3.5" />
                  <span className="font-mono text-xs wrap-anywhere">
                    {run.branch}
                  </span>
                </span>
              ),
              !name && workflow && (
                <WorkflowLink id={workflow.id}>See the workflow</WorkflowLink>
              ),
            ]}
            title={title}
          >
            {!isEnded(run) && (
              <Button
                className="text-muted-foreground hover:text-foreground"
                onClick={() => setCancelling(true)}
                size="sm"
                variant="ghost"
              >
                Cancel run
              </Button>
            )}
          </ViewHeader>
          <ol>
            {run.steps.map((step, index) => {
              const state = run.states[index]
              return (
                state && (
                  <RunStep key={step.id} run={run} state={state} step={step} />
                )
              )
            })}
          </ol>
          {run.script?.result && run.script.result !== "null" && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium">Result</h2>
              <div className="overflow-hidden rounded-lg bg-muted/50">
                <pre className="max-h-64 scroll-fade overflow-auto p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
                  {run.script.result}
                </pre>
              </div>
            </section>
          )}
        </div>
      </div>
      <RunDock run={run} />
      <CancelRunDialog
        onOpenChange={setCancelling}
        open={isCancelling}
        run={run}
      />
    </div>
  )
}

function WorkflowLink({ id, children }: { id: string; children: string }) {
  return (
    <TabLink
      className="w-fit max-w-full truncate rounded-sm text-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      target={{ workflowId: id }}
    >
      {children}
    </TabLink>
  )
}
