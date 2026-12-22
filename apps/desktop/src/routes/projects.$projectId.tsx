import { createFileRoute } from "@tanstack/react-router"

import { ProjectPage } from "@/pages/project-page"

export const Route = createFileRoute("/projects/$projectId")({
  component: function Page() {
    const { projectId } = Route.useParams()
    return <ProjectPage key={projectId} projectId={projectId} />
  },
})
