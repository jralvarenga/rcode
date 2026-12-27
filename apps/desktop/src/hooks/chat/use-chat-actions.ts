import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { withDelegates } from "@/lib/chat/delegates"
import {
  archiveChats,
  deleteChat,
  settleChats,
  snoozeChat,
} from "@/lib/chat/organize"
import { useChatStore } from "@/lib/chat/store"
import { tabsOf } from "@/lib/chat/subagents"
import { useTabStore } from "@/lib/chat/tabs"

type ChatActions = {
  archive: (ids: readonly string[]) => Promise<void>
  /** Puts them away as done. A new message brings one back. */
  settle: (ids: readonly string[]) => Promise<void>
  /** Puts one away until the plan limit that stopped it resets. */
  snooze: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
}

/**
 * Takes chats away, and closes their tabs. When one of them is open, the
 * next tab takes its place, or Home when it was the last.
 */
export function useChatActions(): ChatActions {
  const { close } = useTabActions()

  /**
   * Leaves first, so the page never shows a chat that is gone. The tabs of its
   * subagents and of the given chats close with it.
   */
  function leave(ids: readonly string[]): Promise<void> {
    return close(tabsOf(useTabStore.getState().ids, ids))
  }

  return {
    archive: async (ids) => {
      await leave(withDelegates(useChatStore.getState(), ids))
      archiveChats(ids)
    },
    settle: async (ids) => {
      await leave(ids)
      settleChats(ids)
    },
    snooze: async (id) => {
      await leave([id])
      snoozeChat(id)
    },
    remove: async (id) => {
      await leave(withDelegates(useChatStore.getState(), [id]))
      deleteChat(id)
    },
  }
}
