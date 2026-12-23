import { useChatList } from "@/hooks/chat/use-chat-list"
import { useStartPrompt } from "@/hooks/chat/use-start-prompt"
import { findFolder, reviewPrompt } from "@/hooks/pull-requests/use-ask-agent"
import { usePullRequestChats } from "@/hooks/pull-requests/use-pull-request-chats"
import { linkPullRequest } from "@/lib/chat/organize"
import { useChatStore } from "@/lib/chat/store"
import { openTab } from "@/lib/chat/tabs"
import {
  type FoundReview,
  findReview,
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

/**
 * The chat of a pull request's last AI review, while it exists, with how the
 * review is going. It can be one of its own or any linked chat asked for one.
 */
export function useAgentReviewChat(
  pr: PullRequestDetail
): ListedChat | undefined {
  const { linked, others } = usePullRequestChats(pr)
  const keptId = useAgentReviews(
    ({ reviews }) => reviews.find(({ url }) => url === pr.url)?.chatId
  )
  // As text, so a reply that streams doesn't draw the page again.
  const found = useChatStore(({ chats }) =>
    JSON.stringify(
      findReview(
        linked.flatMap(({ id }) => chats[id] ?? []),
        pr.url
      )
    )
  )
  const isOpen = useChatStore(({ chats }) => Boolean(keptId && chats[keptId]))

  const review: FoundReview | undefined = found && JSON.parse(found)
  const kept = [...linked, ...others].find(({ id }) => id === keptId)
  const chat = linked.find(({ id }) => id === review?.chatId)
  if (!chat || !review) return kept
  // Chats that weren't opened since a restart only say when they were used.
  const isOlder = kept && !isOpen && kept.updatedAt.getTime() > review.startedAt
  if (isOlder) return kept
  return { ...chat, activity: review.activity, status: review.status }
}

/** The AI review of a pull request: how to start one, and how it's going. */
export function useAgentReview(pr: PullRequestDetail): AgentReview {
  const { active } = useChatList()
  const { start, state } = useStartPrompt()

  return {
    chat: useAgentReviewChat(pr),
    start: (notes) => {
      const started = start({
        text: reviewPrompt(pr, notes),
        folder: findFolder(pr, active.projects),
      })
      if (!started) return
      keepAgentReview(pr.url, started)
      linkPullRequest(started, pr.url)
      openTab(started, pr.url)
    },
    state,
  }
}
