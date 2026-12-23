import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { archiveChats, deleteChat } from "@/lib/chat/organize"
import { tabsOf } from "@/lib/chat/subagents"
import { useTabStore } from "@/lib/chat/tabs"

type ChatActions = {
  archive: (ids: readonly string[]) => Promise<void>
  remove: (id: string) => Promise<void>
}

/**
 * Takes chats away, and closes their tabs. When one of them is open, the
 * next tab takes its place, or Home when it was the last.
 */
export function useChatActions(): ChatActions {
  const { close } = useTabActions()

  /**
   * Leaves first, so the page never shows a chat that is gone. Its subagents'
   * tabs close with it.
   */
  function leave(ids: readonly string[]): Promise<void> {
    return close(tabsOf(useTabStore.getState().ids, ids))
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
