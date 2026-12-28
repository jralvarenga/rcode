import { WorkflowMissing } from "@/components/workflows/workflow-missing"
import { WorkflowView } from "@/components/workflows/workflow-view"
import { useWorkflowStore } from "@/lib/workflows/store"

interface Props {
  workflowId: string
}

/** One workflow, over the whole page (FR-OR-8). */
export function WorkflowPage({ workflowId }: Props) {
  const workflow = useWorkflowStore(({ workflows }) =>
    workflows.find(({ id }) => id === workflowId)
  )
  return (
    <main className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {workflow ? (
        <WorkflowView workflow={workflow} />
      ) : (
        <WorkflowMissing title="This workflow is gone">
          It was deleted, along with its runs.
        </WorkflowMissing>
      )}
    </main>
  )
}
