import { createFileRoute } from "@tanstack/react-router"

import { PullRequestsPage } from "@/pages/pull-requests-page"

export const Route = createFileRoute("/pull-requests/")({
  component: PullRequestsPage,
})
