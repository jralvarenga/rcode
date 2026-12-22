import { createFileRoute, useParams } from "@tanstack/react-router"

import { ChatMissing } from "@/components/chat/chat-missing"
import { useChatStore } from "@/lib/chat/store"
import { ChatPage } from "@/pages/chat-page"

/**
 * Renders both `/` and `/chats/$chatId`. A new chat already has its id, so
 * its first message changes the address without remounting the page.
 */
export const Route = createFileRoute("/_chat")({ component: ChatRoute })

function ChatRoute() {
  const { chatId } = useParams({ strict: false })
  const draftId = useChatStore((state) => state.draftId)
  const exists = useChatStore(
    ({ chats }) => !chatId || Object.hasOwn(chats, chatId)
  )

  if (!exists) return <ChatMissing />
  return <ChatPage chatId={chatId ?? draftId} key={chatId ?? draftId} />
}
