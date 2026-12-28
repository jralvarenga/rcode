import { createFileRoute } from "@tanstack/react-router"

import { openChat } from "@/lib/chat/history"
import { SideChatPage } from "@/pages/side-chat-page"

/** A side chat, in a tab of its own. */
export const Route = createFileRoute("/side-chats/$chatId/$sideId")({
  beforeLoad: ({ params }) => openChat(params.chatId),
  component: SideChatRoute,
})

function SideChatRoute() {
  const { chatId, sideId } = Route.useParams()
  return <SideChatPage chatId={chatId} key={sideId} sideId={sideId} />
}
