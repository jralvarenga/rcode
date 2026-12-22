import { createFileRoute } from "@tanstack/react-router"

import { NewChatPage } from "@/pages/new-chat-page"

export const Route = createFileRoute("/")({ component: NewChatPage })
