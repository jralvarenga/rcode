import { useChatStore } from "@/lib/chat/store"
import type { ChatSummary } from "@/models/chat"

/** Changes how chats are listed, whether they were opened or not. */
export function changeChats(
  ids: readonly string[],
  change: Partial<
    Pick<
      ChatSummary,
      | "title"
      | "isPinned"
      | "archivedAt"
      | "isUnread"
      | "branch"
      | "pullRequests"
      | "issues"
      | "settledAt"
      | "unsettledAt"
      | "snoozedUntil"
      | "updatedAt"
      | "limit"
      | "groupId"
    >
  >
): void {
  useChatStore.setState((state) => {
    const chats = { ...state.chats }
    const saved = { ...state.saved }
    for (const id of ids) {
      const opened = chats[id]
      const listed = saved[id]
      if (opened) chats[id] = { ...opened, ...change }
      if (listed) saved[id] = { ...listed, ...change }
    }
    return { chats, saved }
  })
}
