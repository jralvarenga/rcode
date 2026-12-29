import { createFileRoute } from "@tanstack/react-router"

import { IssuesPage } from "@/pages/issues-page"

export const Route = createFileRoute("/issues/")({
  component: IssuesPage,
})
