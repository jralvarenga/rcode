import { Badge } from "@repo/ui/components/badge"
import { cn } from "@repo/ui/lib/utils"
import {
  GitMerge,
  GitMergeConflict,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from "lucide-react"

import { useChatPullRequests } from "@/hooks/chat/use-pull-request"
import type { PullRequestState } from "@/lib/chat/pull-requests"
import { hasConflicts } from "@/lib/pull-requests/conflicts"
import type { ListedChat } from "@/models/chat"

const styles = {
  open: { icon: GitPullRequest, className: "text-success" },
  draft: { icon: GitPullRequestDraft, className: "text-muted-foreground" },
  merged: { icon: GitMerge, className: "text-nav-prs" },
  closed: { icon: GitPullRequestClosed, className: "text-destructive" },
} satisfies Record<PullRequestState, unknown>

interface Props {
  state: PullRequestState
  /** Shows merge conflicts in place of the state, while it's open. */
  mergeable?: string | null
  className?: string
}

export function PullRequestIcon({ state, mergeable, className }: Props) {
  const isConflicting = hasConflicts({ state, mergeable })
  const { icon: Icon, className: color } = isConflicting
    ? { icon: GitMergeConflict, className: "text-warning" }
    : styles[state]
  return (
    <Icon
      aria-label={`Pull request ${state}${isConflicting ? ", merge conflicts" : ""}`}
      className={cn("size-3.5 shrink-0", color, className)}
      role="img"
    />
  )
}

/** Says it in words, where there is room for them. */
export function ConflictsBadge({ state, mergeable, className }: Props) {
  if (!hasConflicts({ state, mergeable })) return null
  return (
    <Badge className={cn("bg-warning/10 text-warning", className)}>
      Merge conflicts
    </Badge>
  )
}

/** How the pull request that stands for a chat is, when it has one. */
export function ChatPullRequestIcon({ chat }: { chat: ListedChat }) {
  const { main } = useChatPullRequests(chat)
  return main ? (
    <PullRequestIcon mergeable={main.mergeable} state={main.state} />
  ) : null
}
