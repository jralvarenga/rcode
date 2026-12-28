import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { useEffect, useState } from "react"

import { StackPopover } from "@/components/pull-requests/stack-popover"
import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useChatPullRequests } from "@/hooks/chat/use-pull-request"
import { usePullRequestStack } from "@/hooks/pull-requests/use-pull-request-inbox"
import { formatWait, isLimited } from "@/lib/chat/limits"
import { formatSnooze, isSnoozed } from "@/lib/chat/snooze"
import { hasConflicts } from "@/lib/pull-requests/conflicts"
import { formatRelativeTime } from "@/lib/utils"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
  isActive: boolean
  /** Adds the button that opens its stack. Never inside a link. */
  showsStack?: boolean
}

/**
 * What came out of a chat: its pull request, and a dot for a reply nobody has
 * seen. One stopped by a plan limit counts down to its reset, and a snoozed one
 * to when it comes back. Without any of
 * them it says when it was last used, or that it has a draft.
 */
export function ChatStatus({ chat, isActive, showsStack = false }: Props) {
  const { main: pullRequest, isLoading } = useChatPullRequests(chat)
  const stack = usePullRequestStack(
    showsStack &&
      (pullRequest?.state === "open" || pullRequest?.state === "draft")
      ? pullRequest.url
      : undefined
  )
  const isReduced = useReducedMotion()
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const isDraft = chat.hasDraft && !isActive
  const resetsAt = isLimited(chat.limit) ? chat.limit.resetsAt : undefined
  const wakesAt = isSnoozed(chat) ? chat.snoozedUntil : undefined
  const kind = wakesAt
    ? "snooze"
    : resetsAt && !pullRequest
      ? "limit"
      : pullRequest || chat.isUnread
        ? `${pullRequest?.state ?? "none"}-${pullRequest ? hasConflicts(pullRequest) : false}-${chat.isUnread ?? false}`
        : isDraft
          ? "draft"
          : "time"

  return (
    // Both share one cell while they trade places, so neither moves.
    <span className="grid shrink-0 items-center justify-items-end">
      <AnimatePresence initial={false} key={Number(isLoading)}>
        <motion.span
          key={kind}
          animate={{ opacity: 1, scale: 1 }}
          className="col-start-1 row-start-1 flex origin-right items-center gap-2"
          exit={{ opacity: 0, scale: 0.8 }}
          initial={{ opacity: 0, scale: 0.8 }}
          transition={{
            duration: isReduced ? 0 : 0.25,
            ease: [0.32, 0.72, 0, 1],
          }}
        >
          {kind === "snooze" && wakesAt && (
            <time
              className="font-mono text-xs text-sidebar-foreground/65 tabular-nums"
              dateTime={wakesAt.toISOString()}
              title={`Comes back ${formatSnooze(wakesAt, now)}`}
            >
              <span className="sr-only">Comes back in </span>
              {formatWait(wakesAt.getTime(), now.getTime())}
            </time>
          )}
          {pullRequest && kind !== "snooze" && (
            <PullRequestIcon
              mergeable={pullRequest.mergeable}
              state={pullRequest.state}
              // The stack's list shows it too, and the title needs the room.
              className={
                stack &&
                "group-focus-within/chat-row:hidden group-hover/chat-row:hidden group-data-menu-open/chat-row:hidden"
              }
            />
          )}
          {kind === "limit" && resetsAt && (
            <time
              className="font-mono text-xs text-warning tabular-nums"
              dateTime={new Date(resetsAt).toISOString()}
            >
              <span className="sr-only">Usage limit resets in </span>
              {formatWait(resetsAt, now.getTime())}
            </time>
          )}
          {stack && pullRequest && kind !== "snooze" && (
            <span data-slot="chat-pr-stack">
              <StackPopover compact stack={stack} url={pullRequest.url} />
            </span>
          )}
          {chat.isUnread && kind !== "limit" && <UnreadDot />}
          {kind === "draft" && (
            <span className="text-xs text-sidebar-foreground/65">Draft</span>
          )}
          {kind === "time" && (
            <time
              dateTime={chat.updatedAt.toISOString()}
              className="font-mono text-xs text-sidebar-foreground/65 tabular-nums"
            >
              {formatRelativeTime(chat.updatedAt, now)}
            </time>
          )}
        </motion.span>
      </AnimatePresence>
    </span>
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
