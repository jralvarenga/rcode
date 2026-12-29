import { createFileRoute } from "@tanstack/react-router"

import { WorkflowPage } from "@/pages/workflow-page"

/** One workflow, in a tab of its own. */
export const Route = createFileRoute("/workflows/$workflowId")({
  component: WorkflowRoute,
})

function WorkflowRoute() {
  const { workflowId } = Route.useParams()
  return <WorkflowPage key={workflowId} workflowId={workflowId} />
}
