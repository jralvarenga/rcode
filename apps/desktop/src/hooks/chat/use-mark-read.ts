import { useLayoutEffect } from "react"

import { markChatRead } from "@/lib/chat/organize"
import { useChatStore } from "@/lib/chat/store"

/** Marks a chat as read while it's open in the window someone is using. */
export function useMarkRead(chatId: string): void {
  const isUnread = useChatStore(({ chats }) => chats[chatId]?.isUnread)

  // Before it's drawn, so an open chat never shows as unread.
  useLayoutEffect(() => {
    if (!isUnread) return
    const read = () => {
      if (document.hasFocus()) markChatRead(chatId)
    }
    read()
    window.addEventListener("focus", read)
    return () => window.removeEventListener("focus", read)
  }, [chatId, isUnread])
}
