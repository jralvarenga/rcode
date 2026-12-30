import { LoadFailed } from "@/components/load-failed"
import { retryWorkflows } from "@/lib/workflows/runner"

/** Shown when the saved workflows couldn't be read. */
export function WorkflowsFailed() {
  return (
    <LoadFailed
      className="px-6 py-4"
      refetch={retryWorkflows}
      title="Couldn’t read your workflows"
    >
      Your workflows aren’t available right now, and none will run.
    </LoadFailed>
  )
}
