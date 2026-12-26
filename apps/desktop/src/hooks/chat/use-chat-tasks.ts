import { useSameRows } from "@/hooks/chat/use-chat-list"
import { delegatesOf, type TaskRow, toTaskRow } from "@/lib/chat/delegates"
import { useChatStore } from "@/lib/chat/store"

/** The tasks a chat's agent handed to other agents, in order. */
export function useChatTasks(chatId: string): TaskRow[] {
  return useChatStore(
    useSameRows((state) => delegatesOf(state, chatId).map(toTaskRow))
  )
}
