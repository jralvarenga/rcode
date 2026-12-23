import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { Link } from "@tanstack/react-router"
import { Bot, RotateCw } from "lucide-react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { useAgentReview } from "@/hooks/pull-requests/use-agent-review"
import type { ListedChat } from "@/models/chat"
import type { PullRequestDetail } from "@/models/pull-request"

interface Props {
  pr: PullRequestDetail
  notes: string
}

/**
 * Starts an AI review without leaving the pull request. Once there is one,
 * the same button says how it's going and opens its chat.
 */
export function AgentReviewButton({ pr, notes }: Props) {
  const { chat, start, state } = useAgentReview(pr)

  if (!chat) {
    return (
      <Button
        className="w-full"
        disabled={state !== "ready"}
        onClick={() => start(notes)}
        type="button"
        variant="outline"
      >
        {state === "loading" ? <Spinner /> : <Bot aria-hidden="true" />}
        {state === "noModel"
          ? "Connect an agent to review with AI"
          : "Review with AI"}
      </Button>
    )
  }
  const isWorking = chat.activity === "running" || chat.activity === "waiting"
  return (
    <div className="flex gap-2">
      <Button
        className="min-w-0 flex-1"
        render={<Link params={{ chatId: chat.id }} to="/chats/$chatId" />}
        variant="outline"
      >
        <ChatActivity chat={chat} />
        {describe(chat)}
      </Button>
      <Button
        aria-label="Review with AI again"
        disabled={isWorking || state !== "ready"}
        onClick={() => start(notes)}
        size="icon"
        title="Review with AI again"
        type="button"
        variant="outline"
      >
        <RotateCw aria-hidden="true" />
      </Button>
    </div>
  )
}

function describe({ activity, status }: ListedChat): string {
  if (activity === "waiting") return "AI review needs your answer"
  if (activity === "running") return "AI is reviewing, open the chat"
  if (status === "failed") return "AI review failed, open the chat"
  if (status === "interrupted") return "AI review stopped, open the chat"
  return "Open the AI review"
}
