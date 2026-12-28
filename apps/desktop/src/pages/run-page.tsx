import { RunView } from "@/components/workflows/run-view"
import { WorkflowMissing } from "@/components/workflows/workflow-missing"
import { useWorkflowStore } from "@/lib/workflows/store"

interface Props {
  runId: string
}

/** One run of a workflow, over the whole page (FR-OR-8). */
export function RunPage({ runId }: Props) {
  const run = useWorkflowStore(({ runs }) =>
    runs.find(({ id }) => id === runId)
  )
  return (
    <main className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      {run ? (
        <RunView run={run} />
      ) : (
        <WorkflowMissing title="This run is gone">
          Its workflow was deleted, or newer runs took its place.
        </WorkflowMissing>
      )}
    </main>
  )
}
