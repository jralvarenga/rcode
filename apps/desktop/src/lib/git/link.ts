import { linkPullRequest } from "@/lib/chat/organize"
import { useChatStore } from "@/lib/chat/store"

/** Links a new pull request to its chat, unless the chat was never sent. */
export function linkToChat(chatId: string, url: string): void {
  const { chats, saved } = useChatStore.getState()
  if (chats[chatId] ?? saved[chatId]) linkPullRequest(chatId, url)
}
