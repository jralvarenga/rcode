import { createFileRoute } from "@tanstack/react-router"

import { RoutePlaceholder } from "@/components/route-placeholder"
import { routes } from "@/lib/routes"

export const Route = createFileRoute("/pull-requests")({
  component: () => (
    <RoutePlaceholder
      title={routes.pullRequests.title}
      description={routes.pullRequests.description}
    />
  ),
})
