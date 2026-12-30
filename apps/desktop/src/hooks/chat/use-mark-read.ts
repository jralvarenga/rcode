import { useLayoutEffect } from "react"
import { markChatRead } from "@/lib/chat/organize"
import { useChatStore } from "@/lib/chat/store"
import { useOwnerWindow } from "@/lib/chat-windows/context"

/**
 * Marks a chat as read while it's open in the window someone is using: the
 * main one, or the chat's own.
 */
export function useMarkRead(chatId: string): void {
  const isUnread = useChatStore(({ chats }) => chats[chatId]?.isUnread)
  const view = useOwnerWindow()

  // Before it's drawn, so an open chat never shows as unread.
  useLayoutEffect(() => {
    if (!isUnread) return
    const read = () => {
      if (view.document.hasFocus()) markChatRead(chatId)
    }
    read()
    view.addEventListener("focus", read)
    return () => view.removeEventListener("focus", read)
  }, [chatId, isUnread, view])
}
