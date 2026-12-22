import { createFileRoute } from "@tanstack/react-router"

import { RoutePlaceholder } from "@/components/route-placeholder"
import { routes } from "@/lib/routes"

export const Route = createFileRoute("/projects/")({
  component: () => (
    <RoutePlaceholder
      title={routes.projects.title}
      description={routes.projects.description}
    />
  ),
})
