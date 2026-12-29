import { createFileRoute, useParams } from "@tanstack/react-router"

import { ChatMissing } from "@/components/chat/chat-missing"
import { ChatElsewhere } from "@/components/chat-windows/chat-elsewhere"
import { useChatStore } from "@/lib/chat/store"
import { useChatWindow } from "@/lib/chat-windows/windows"
import { ChatPage } from "@/pages/chat-page"

/**
 * Renders both `/` and `/chats/$chatId`. A new chat already has its id, so
 * its first message changes the address without remounting the page. A draft
 * has an address too, and keeps it when all of its text is deleted.
 */
export const Route = createFileRoute("/_chat")({ component: ChatRoute })

function ChatRoute() {
  const { chatId } = useParams({ strict: false })
  const draftId = useChatStore((state) => state.draftId)
  const exists = useChatStore(
    ({ chats, drafts }) =>
      !chatId || Object.hasOwn(chats, chatId) || Object.hasOwn(drafts, chatId)
  )

  const away = useChatWindow(chatId)

  if (!exists) return <ChatMissing />
  if (chatId && away) return <ChatElsewhere chatId={chatId} />
  return <ChatPage chatId={chatId ?? draftId} key={chatId ?? draftId} />
}
