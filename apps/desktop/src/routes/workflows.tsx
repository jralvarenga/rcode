import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { WorkflowsPage } from "@/pages/workflows-page"

export const Route = createFileRoute("/workflows")({
  validateSearch: z.object({
    /** The run to show open. */
    run: z.string().optional().catch(undefined),
  }),
  component: WorkflowsPage,
})
