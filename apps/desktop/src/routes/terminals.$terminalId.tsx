import { createFileRoute } from "@tanstack/react-router"

import { TerminalPage } from "@/pages/terminal-page"

/** One terminal, in a tab of its own. */
export const Route = createFileRoute("/terminals/$terminalId")({
  component: TerminalRoute,
})

function TerminalRoute() {
  const { terminalId } = Route.useParams()
  return <TerminalPage key={terminalId} terminalId={terminalId} />
}
