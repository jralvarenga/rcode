import { useMemo } from "react"

import { useChatList } from "@/hooks/chat/use-chat-list"
import {
  isAbout,
  isOnBranch,
  isSamePullRequest,
} from "@/lib/chat/pull-request-links"
import { useAgentReviews } from "@/lib/pull-requests/agent-reviews"
import { pickChat } from "@/lib/pull-requests/chats"
import type { ListedChat } from "@/models/chat"
import type { PullRequestPreview } from "@/models/pull-request"

interface PullRequestChats {
  /** Those about it, the ones that work on its branch first. */
  linked: ListedChat[]
  /** The rest of the chats, which can be linked. */
  others: ListedChat[]
}

/** The chats of a pull request, and those that could be. */
export function usePullRequestChats(pr: PullRequestPreview): PullRequestChats {
  const { active } = useChatList()
  return useMemo(() => {
    const chats = [
      ...active.chats,
      ...active.settled,
      ...active.snoozed,
      ...active.projects.flatMap(({ recentChats }) => recentChats),
    ].filter(({ isUnsent }) => !isUnsent)
    const linked = chats.filter((chat) => isAbout(chat, pr))
    return {
      linked: linked.toSorted(
        (a, b) => Number(isOnBranch(b, pr)) - Number(isOnBranch(a, pr))
      ),
      others: chats
        .filter((chat) => !linked.includes(chat))
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
    }
  }, [active, pr])
}

/** The chat that everything asked about it goes to. */
export function usePullRequestChat(
  pr: PullRequestPreview
): ListedChat | undefined {
  const { linked } = usePullRequestChats(pr)
  const reviews = useAgentReviews(({ reviews }) => reviews)
  return pickChat(
    linked,
    pr,
    reviews.flatMap(({ url, chatId, isShared }) =>
      !isShared && isSamePullRequest(url, pr.url) ? [chatId] : []
    )
  )
}
