import { cn } from "@repo/ui/lib/utils"
import { UserRound } from "lucide-react"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { UnreadDot } from "@/components/sidebar/chat-status"
import { useChatShare } from "@/hooks/guests/use-guest-shares"
import { useMinute } from "@/hooks/use-minute"
import { formatWait, isLimited } from "@/lib/chat/limits"
import { formatSnooze, isSnoozed } from "@/lib/chat/snooze"
import { formatRelativeTime } from "@/lib/utils"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
  isActive: boolean
}

/** The color of the time, for what is going on or news. */
function toneOf({ activity, status, isUnread, limit }: ListedChat): string {
  if (activity === "running") return "text-working"
  if (activity === "waiting") return "text-question"
  if (activity === "watching") return "text-watching"
  if (isLimited(limit)) return "text-warning"
  if (!isUnread) return "text-sidebar-foreground/65"
  if (!status) return "text-usage"
  return status === "completed" ? "text-success" : "text-destructive"
}

/**
 * How a chat stands and when it was last used, at the end of its row. A snoozed
 * one counts down to when it comes back, one stopped by a plan limit to its
 * reset, and one with unsent text says so. A result that was seen steps back.
 */
export function ChatMoment({ chat, isActive }: Props) {
  const isReduced = useReducedMotion()
  const now = useMinute()
  const { activity, status, limit, isUnread } = chat
  const resetsAt = isLimited(limit) ? limit.resetsAt : undefined
  const wakesAt = isSnoozed(chat) ? chat.snoozedUntil : undefined
  const kind = wakesAt
    ? "snooze"
    : resetsAt
      ? "limit"
      : chat.hasDraft && !isActive && !activity && !isUnread
        ? "draft"
        : "time"
  const isSeen = !activity && !limit && !isUnread && status === "completed"
  const waiting = useChatShare(chat.id)?.messages.length ?? 0

  return (
    <span className="flex items-center gap-1.5">
      {waiting > 0 && (
        <UserRound
          aria-label={
            waiting === 1
              ? "A guest’s message waits for you"
              : `${waiting} guest messages wait for you`
          }
          className="size-3.5 shrink-0 text-question"
          role="img"
        />
      )}
      {/* The color of a result already says it's new. */}
      {isUnread &&
        (activity || limit || !status ? (
          <UnreadDot />
        ) : (
          <span className="sr-only">Unread</span>
        ))}
      {(activity || limit || status) && (
        <span
          className={cn(
            "transition-opacity duration-250 motion-reduce:transition-none",
            isSeen && "opacity-45"
          )}
        >
          <ChatActivity chat={chat} />
        </span>
      )}
      {/* Both share one cell while they trade places, so neither moves. */}
      <span className="grid items-center justify-items-end">
        <AnimatePresence initial={false}>
          <motion.span
            animate={{ opacity: 1, y: 0 }}
            className={cn(
              "col-start-1 row-start-1 text-xs transition-colors duration-250 motion-reduce:transition-none",
              kind !== "draft" && "font-mono tabular-nums",
              toneOf(chat)
            )}
            exit={{ opacity: 0, y: -4 }}
            initial={{ opacity: 0, y: 4 }}
            key={kind}
            transition={{
              duration: isReduced ? 0 : 0.25,
              ease: [0.32, 0.72, 0, 1],
            }}
          >
            {kind === "draft" && "Draft"}
            {kind === "snooze" && wakesAt && (
              <time
                dateTime={wakesAt.toISOString()}
                title={`Comes back ${formatSnooze(wakesAt, now)}`}
              >
                <span className="sr-only">Comes back in </span>
                {formatWait(wakesAt.getTime(), now.getTime())}
              </time>
            )}
            {kind === "limit" && resetsAt && (
              <time dateTime={new Date(resetsAt).toISOString()}>
                <span className="sr-only">Usage limit resets in </span>
                {formatWait(resetsAt, now.getTime())}
              </time>
            )}
            {kind === "time" && (
              <time dateTime={chat.updatedAt.toISOString()}>
                {formatRelativeTime(chat.updatedAt, now)}
              </time>
            )}
          </motion.span>
        </AnimatePresence>
      </span>
    </span>
  )
}
