import { AnimatePresence, motion, useReducedMotion } from "motion/react"

import { StackPopover } from "@/components/pull-requests/stack-popover"
import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useChatPullRequests } from "@/hooks/chat/use-pull-request"
import { usePullRequestStack } from "@/hooks/pull-requests/use-pull-request-inbox"
import { hasConflicts } from "@/lib/pull-requests/conflicts"
import type { ListedChat } from "@/models/chat"

interface Props {
  chat: ListedChat
}

/**
 * How the pull request of a chat is, and its stack when it's in one. Never
 * inside a link, which can't hold the stack's button.
 */
export function ChatPullRequest({ chat }: Props) {
  const { main, isLoading } = useChatPullRequests(chat)
  const isReduced = useReducedMotion()
  const stack = usePullRequestStack(
    main?.state === "open" || main?.state === "draft" ? main.url : undefined
  )
  return (
    <AnimatePresence initial={false} key={Number(isLoading)} mode="popLayout">
      {main && (
        <motion.span
          animate={{ opacity: 1, scale: 1 }}
          className="flex shrink-0 items-center gap-0.5"
          exit={{ opacity: 0, scale: 0.6 }}
          initial={{ opacity: 0, scale: 0.6 }}
          key={`${main.state}-${hasConflicts(main)}`}
          transition={{
            duration: isReduced ? 0 : 0.25,
            ease: [0.32, 0.72, 0, 1],
          }}
        >
          <PullRequestIcon mergeable={main.mergeable} state={main.state} />
          {stack && <StackPopover compact stack={stack} url={main.url} />}
        </motion.span>
      )}
    </AnimatePresence>
  )
}
