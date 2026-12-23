import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartPrompt } from "@/hooks/chat/use-start-prompt"
import { findFolder, reviewPrompt } from "@/hooks/pull-requests/use-ask-agent"
import { linkPullRequest } from "@/lib/chat/organize"
import { openTab } from "@/lib/chat/tabs"
import {
  keepAgentReview,
  useAgentReviews,
} from "@/lib/pull-requests/agent-reviews"
import type { ListedChat } from "@/models/chat"
import type { PullRequestDetail } from "@/models/pull-request"

interface AgentReview {
  /** The chat of the last review, while it exists. */
  chat: ListedChat | undefined
  /** Starts a review in a tab of its own, without showing it. `notes` go along with the prompt. */
  start: (notes: string) => void
  state: ReturnType<typeof useStartPrompt>["state"]
}

/** The chat of a pull request's last AI review, while it exists. */
export function useAgentReviewChat(url: string): ListedChat | undefined {
  const { active } = useChatList()
  const chatId = useAgentReviews(
    ({ reviews }) => reviews.find((review) => review.url === url)?.chatId
  )
  if (!chatId) return undefined
  return [
    ...active.chats,
    ...active.projects.flatMap(({ recentChats }) => recentChats),
  ].find(({ id }) => id === chatId)
}

/** The AI review of a pull request: how to start one, and how it's going. */
export function useAgentReview(pr: PullRequestDetail): AgentReview {
  const { active } = useChatList()
  const { start, state } = useStartPrompt()

  return {
    chat: useAgentReviewChat(pr.url),
    start: (notes) => {
      const started = start({
        text: reviewPrompt(pr, notes),
        folder: findFolder(pr, active.projects),
      })
      if (!started) return
      keepAgentReview(pr.url, started)
      linkPullRequest(started, pr.url)
      openTab(started)
    },
    state,
  }
}
