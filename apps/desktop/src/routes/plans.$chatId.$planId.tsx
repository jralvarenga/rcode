import { createFileRoute } from "@tanstack/react-router"
import { PlanDocument } from "@/components/chat/plan-document"
import { openChat } from "@/lib/chat/history"

export const Route = createFileRoute("/plans/$chatId/$planId")({
  beforeLoad: ({ params }) => openChat(params.chatId),
  component: PlanRoute,
})

/** A saved implementation plan, opened as a workspace tab. */
function PlanRoute() {
  const { chatId, planId } = Route.useParams()
  return <PlanDocument chatId={chatId} planId={planId} />
}
