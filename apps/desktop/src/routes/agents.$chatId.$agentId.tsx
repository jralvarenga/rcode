import { createFileRoute } from "@tanstack/react-router"

import { openChat } from "@/lib/chat/history"
import { SubagentPage } from "@/pages/subagent-page"

/** What a subagent of a chat did, in a tab of its own. */
export const Route = createFileRoute("/agents/$chatId/$agentId")({
  beforeLoad: ({ params }) => openChat(params.chatId),
  component: SubagentRoute,
})

function SubagentRoute() {
  const { chatId, agentId } = Route.useParams()
  return (
    <SubagentPage
      agentId={agentId}
      chatId={chatId}
      key={`${chatId}/${agentId}`}
    />
  )
}
