import { createFileRoute } from "@tanstack/react-router"

import { RoutePlaceholder } from "@/components/route-placeholder"

export const Route = createFileRoute("/chats/$chatId")({
  component: () => (
    <RoutePlaceholder title="Chat" description="A direct chat with an agent." />
  ),
})
