import { ListSection } from "@/components/workflows/list-section"
import { RunItem } from "@/components/workflows/run-item"
import { ScriptEditor } from "@/components/workflows/script-editor"
import { StepDetails } from "@/components/workflows/step-details"
import { ViewHeader } from "@/components/workflows/view-header"
import { WebhooksSection } from "@/components/workflows/webhooks-section"
import { WorkflowActions } from "@/components/workflows/workflow-actions"
import { workplaceName } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { describeWorkflow } from "@/lib/workflows/describe"
import { useWorkflowStore } from "@/lib/workflows/store"
import type { Workflow } from "@/models/workflow"

interface Props {
  workflow: Workflow
}

/** One workflow: what starts it, all it does, and how it went before. */
export function WorkflowView({ workflow }: Props) {
  const { id, title, folder, steps, workspace } = workflow
  const projects = useProjectStore((state) => state.projects)
  const all = useWorkflowStore((state) => state.runs)
  const runs = all
    .filter(({ workflowId }) => workflowId === id)
    .toSorted((a, b) => b.startedAt - a.startedAt)
  return (
    <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 pt-5 pb-8">
        <ViewHeader
          facts={[
            describeWorkflow(workflow),
            folder ? workplaceName(projects, folder) : "No project",
            workspace === "worktree"
              ? "New worktree each run"
              : "In the project’s folder",
          ]}
          title={title}
        >
          <WorkflowActions workflow={workflow} />
        </ViewHeader>
        {workflow.script ? (
          <ScriptEditor key={id} workflow={workflow} />
        ) : (
          <ol>
            {steps.map((step) => (
              <StepDetails key={step.id} step={step} steps={steps} />
            ))}
          </ol>
        )}
        <WebhooksSection workflow={workflow} />
        <ListSection title="Runs">
          {runs.map((run) => (
            <RunItem isInWorkflow key={run.id} run={run} />
          ))}
        </ListSection>
      </div>
    </div>
  )
}
