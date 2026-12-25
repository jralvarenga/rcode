import { createFileRoute } from "@tanstack/react-router"

import { TerminalsPage } from "@/pages/terminals-page"

export const Route = createFileRoute("/terminals/")({
  component: TerminalsPage,
})
