import { createFileRoute } from "@tanstack/react-router"

import { RoutePlaceholder } from "@/components/route-placeholder"

export const Route = createFileRoute("/projects/$projectId")({
  component: () => (
    <RoutePlaceholder
      title="Project"
      description="Chats, docs and memory for this project."
    />
  ),
})
