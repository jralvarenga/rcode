import { useSameRows } from "@/hooks/chat/use-chat-list"
import { type ComparedRow, listCompared } from "@/lib/chat/comparison"
import { listOpenChat } from "@/lib/chat/list"
import { useChatStore } from "@/lib/chat/store"
import type { Comparison } from "@/models/chat"

/**
 * Lists the chats that were sent the same prompt and how each stands. It
 * changes only when what the row shows does, not with every word written.
 */
export function useCompared(comparison: Comparison | undefined): ComparedRow[] {
  const pick = useSameRows(({ chats, saved }) => {
    if (!comparison) return []
    return listCompared(comparison, (chatId) => {
      const open = chats[chatId]
      if (!open) return saved[chatId]
      const model = open.turns.findLast(({ prompt }) => prompt)?.prompt?.model
      return { ...listOpenChat(open), model }
    })
  })
  return useChatStore(pick)
}
