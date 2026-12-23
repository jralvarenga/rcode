import { cn } from "@repo/ui/lib/utils"
import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from "lucide-react"

import { useChatPullRequests } from "@/hooks/chat/use-pull-request"
import type { PullRequestState } from "@/lib/chat/pull-requests"
import type { ListedChat } from "@/models/chat"

const styles = {
  open: { icon: GitPullRequest, className: "text-success" },
  draft: { icon: GitPullRequestDraft, className: "text-muted-foreground" },
  merged: { icon: GitMerge, className: "text-nav-prs" },
  closed: { icon: GitPullRequestClosed, className: "text-destructive" },
} satisfies Record<PullRequestState, unknown>

interface Props {
  state: PullRequestState
  className?: string
}

export function PullRequestIcon({ state, className }: Props) {
  const { icon: Icon, className: color } = styles[state]
  return (
    <Icon
      aria-label={`Pull request ${state}`}
      className={cn("size-3.5 shrink-0", color, className)}
      role="img"
    />
  )
}

/** How the pull request that stands for a chat is, when it has one. */
export function ChatPullRequestIcon({ chat }: { chat: ListedChat }) {
  const { main } = useChatPullRequests(chat)
  return main ? <PullRequestIcon state={main.state} /> : null
}
