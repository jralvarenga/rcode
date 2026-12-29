import { useMemo } from "react"

import { useChatList } from "@/hooks/chat/use-chat-list"
import { isSameIssue } from "@/lib/issues/links"
import type { ListedChat } from "@/models/chat"

interface IssueChats {
  /** Those about it, the latest first. */
  linked: ListedChat[]
  /** The rest of the chats, which can be linked. */
  others: ListedChat[]
}

/** The chats of an issue, and those that could be. */
export function useIssueChats(url: string): IssueChats {
  const { active } = useChatList()
  return useMemo(() => {
    const chats = [
      ...active.chats,
      ...active.settled,
      ...active.snoozed,
      ...active.projects.flatMap(({ recentChats }) => recentChats),
    ]
      .filter(({ isUnsent }) => !isUnsent)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
    const isLinked = ({ issues }: ListedChat) =>
      issues?.some((other) => isSameIssue(other, url)) ?? false
    return {
      linked: chats.filter(isLinked),
      others: chats.filter((chat) => !isLinked(chat)),
    }
  }, [active, url])
}
