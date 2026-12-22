import { useNavigate, useParams } from "@tanstack/react-router"

import { startNewChat } from "@/lib/chat/drafts"
import { archiveChats, deleteChat } from "@/lib/chat/organize"

type ChatActions = {
  archive: (ids: readonly string[]) => Promise<void>
  remove: (id: string) => Promise<void>
}

/** Takes chats away. When one of them is open, New chat takes its place. */
export function useChatActions(): ChatActions {
  const navigate = useNavigate()
  const { chatId } = useParams({ strict: false })

  /** Leaves first, so the page never shows a chat that is gone. */
  async function leave(ids: readonly string[]): Promise<void> {
    if (!chatId || !ids.includes(chatId)) return
    startNewChat()
    await navigate({ to: "/", search: (search) => search })
  }

  return {
    archive: async (ids) => {
      await leave(ids)
      archiveChats(ids)
    },
    remove: async (id) => {
      await leave([id])
      deleteChat(id)
    },
  }
}
