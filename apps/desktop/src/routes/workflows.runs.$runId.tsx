import { createFileRoute } from "@tanstack/react-router"

import { RunPage } from "@/pages/run-page"

/** One run of a workflow, in a tab of its own. */
export const Route = createFileRoute("/workflows/runs/$runId")({
  component: RunRoute,
})

function RunRoute() {
  const { runId } = Route.useParams()
  return <RunPage key={runId} runId={runId} />
}
