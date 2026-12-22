import { createFileRoute } from "@tanstack/react-router"

import { openChat } from "@/lib/chat/history"

export const Route = createFileRoute("/_chat/chats/$chatId")({
  // A chat that is open already doesn't wait, so sending stays smooth.
  beforeLoad: ({ params }) => openChat(params.chatId),
})
