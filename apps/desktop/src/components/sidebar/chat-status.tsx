import { useEffect, useState } from "react"

import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { usePullRequest } from "@/hooks/chat/use-pull-request"
import { formatRelativeTime } from "@/lib/utils"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
  isActive: boolean
}

/**
 * What came out of a chat: its pull request, and a dot for a reply nobody has
 * seen. Without either it says when it was last used, or that it has a draft.
 */
export function ChatStatus({ chat, isActive }: Props) {
  const pullRequest = usePullRequest(chat)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  if (pullRequest || chat.isUnread) {
    return (
      <span className="flex shrink-0 items-center gap-2">
        {pullRequest && <PullRequestIcon state={pullRequest.state} />}
        {chat.isUnread && <UnreadDot />}
      </span>
    )
  }
  if (chat.hasDraft && !isActive) {
    return (
      <span className="shrink-0 text-xs text-sidebar-foreground/65">Draft</span>
    )
  }
  return (
    <time
      dateTime={chat.updatedAt.toISOString()}
      className="shrink-0 font-mono text-xs text-sidebar-foreground/65 tabular-nums"
    >
      {formatRelativeTime(chat.updatedAt, now)}
    </time>
  )
}

export function UnreadDot() {
  return (
    <span
      aria-label="Unread"
      className="size-2 shrink-0 rounded-full bg-usage"
      role="img"
    />
  )
}
